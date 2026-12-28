"""Perspective 3D CCTV scene renderer using exact pinhole projection.

Renders road geometry, lane markings, crosswalks, roadside fixtures, depth-sorted
3D multi-layer vehicles, and foreground 3D occluders. Also computes exact 2D
bounding boxes (native and 480-wide analysis raster), ground-contact pixel
projections, and per-vehicle occlusion fractions for the separate truth manifest.
"""

from __future__ import annotations

from dataclasses import dataclass
import math
import random
from typing import Iterable, Sequence

import numpy as np
from PIL import Image, ImageDraw

from camera import CameraModel, ShakeSample
from degradations import (
    DegradationConfig,
    apply_image_degradations,
    sample_camera_shake_series,
    sample_dropped_frames,
)
from scenarios import (
    ForegroundOccluder3D,
    RoadGeometry,
    ScenarioSpec,
    VehicleAppearance,
    VehicleState,
)


@dataclass
class RenderedClipData:
    """In-memory rendered frames and separated truth payload prior to encoding."""

    width: int
    height: int
    fps: int
    frames_rgb: list[bytes]
    all_timestamps_s: list[float]
    dropped_frame_indices: list[int]
    encoded_frame_indices: list[int]
    encoded_timestamps_s: list[float]
    truth_frames: list[dict]
    nominal_camera: CameraModel


def _clip_box_to_image(
    pts_2d: Sequence[tuple[float, float]],
    width: int,
    height: int,
) -> tuple[float, float, float, float] | None:
    if not pts_2d:
        return None
    xs = [p[0] for p in pts_2d]
    ys = [p[1] for p in pts_2d]
    x0 = max(0.0, min(xs))
    y0 = max(0.0, min(ys))
    x1 = min(float(width), max(xs))
    y1 = min(float(height), max(ys))
    if x1 - x0 < 1.0 or y1 - y0 < 1.0:
        return None
    return (x0, y0, x1, y1)


def _draw_poly_3d(
    draw: ImageDraw.ImageDraw,
    cam: CameraModel,
    pts_xyz: Sequence[tuple[float, float, float]],
    fill: tuple[int, int, int] | str,
    outline: tuple[int, int, int] | str | None = None,
) -> bool:
    proj = cam.project_points(pts_xyz)
    if any(p is None for p in proj):
        return False
    poly_2d = [(float(p[0]), float(p[1])) for p in proj if p is not None]
    # Skip polygons completely outside a generous margin to avoid PIL overflow.
    if all(p[0] < -cam.width for p in poly_2d) or all(p[0] > 2 * cam.width for p in poly_2d):
        return False
    if all(p[1] < -cam.height for p in poly_2d) or all(p[1] > 2 * cam.height for p in poly_2d):
        return False
    draw.polygon(poly_2d, fill=fill, outline=outline)
    return True


def _draw_ground_rect(
    draw: ImageDraw.ImageDraw,
    cam: CameraModel,
    x0: float,
    y0: float,
    x1: float,
    y1: float,
    fill: tuple[int, int, int] | str,
    z: float = 0.0,
) -> None:
    # Subdivide long strips so polygons never cross behind the camera near plane.
    steps_x = max(1, int(math.ceil(abs(x1 - x0) / 8.0)))
    steps_y = max(1, int(math.ceil(abs(y1 - y0) / 8.0)))
    dx = (x1 - x0) / steps_x
    dy = (y1 - y0) / steps_y
    for ix in range(steps_x):
        ax = x0 + ix * dx
        bx = ax + dx
        for iy in range(steps_y):
            ay = y0 + iy * dy
            by = ay + dy
            _draw_poly_3d(
                draw,
                cam,
                [(ax, ay, z), (bx, ay, z), (bx, by, z), (ax, by, z)],
                fill=fill,
            )


def _draw_background_tree(
    draw: ImageDraw.ImageDraw,
    cam: CameraModel,
    x_m: float,
    y_m: float,
    rng: random.Random,
    canopy_z_m: float = 2.6,
    radius_m: float = 2.1,
) -> None:
    base = cam.project_point(x_m, y_m, 0.0)
    top = cam.project_point(x_m, y_m, canopy_z_m)
    if base is None or top is None:
        return
    depth = top[2]
    px_scale = cam.K[0, 0] / max(depth, 1.0)
    trunk_w = max(2, int(round(0.28 * px_scale)))
    draw.line([(base[0], base[1]), (top[0], top[1])], fill=(74, 58, 44), width=trunk_w)
    canopy_r_px = max(6.0, radius_m * px_scale)
    blob_r = max(3.0, canopy_r_px * 0.22)
    for _ in range(95):
        ang = rng.random() * math.tau
        rad = math.sqrt(rng.random()) * canopy_r_px
        u = top[0] + rad * math.cos(ang)
        v = top[1] + rad * math.sin(ang) * 0.72
        shade = rng.randrange(28, 66) + int((top[1] - v) * 0.35)
        shade = max(18, min(115, shade))
        draw.ellipse(
            (u - blob_r, v - blob_r, u + blob_r, v + blob_r),
            fill=(shade + 14, shade + 40, shade),
        )


def _draw_static_scene(
    cam: CameraModel,
    road: RoadGeometry,
    seed: int,
    is_low_light: bool,
) -> Image.Image:
    w, h = cam.width, cam.height
    sky_color = (34, 44, 62) if is_low_light else (164, 188, 208)
    grass_color = (72, 82, 54) if is_low_light else (128, 138, 92)
    im = Image.new("RGB", (w, h), grass_color)
    draw = ImageDraw.Draw(im)

    # Horizon sky band based on camera pitch.
    horizon_pt = cam.project_point(
        cam.spec.position_m[0] + (cam.spec.look_at_m[0] - cam.spec.position_m[0]) * 80.0,
        cam.spec.position_m[1] + (cam.spec.look_at_m[1] - cam.spec.position_m[1]) * 80.0,
        0.0,
    )
    horizon_v = int(max(0, min(h * 0.45, horizon_pt[1]))) if horizon_pt else int(h * 0.12)
    if horizon_v > 0:
        draw.rectangle((0, 0, w, horizon_v), fill=sky_color)

    ext = road.road_extent_m
    layers = [
        (road.sidewalk_outer_m, (112, 114, 108)),
        (road.sidewalk_outer_m - 0.15, (196, 192, 178)),
        (road.road_half_width_m + 0.3, (84, 86, 88)),
        (road.road_half_width_m + 0.18, (218, 214, 202)),
        (road.road_half_width_m, (92, 96, 100)),
    ]
    for half_w, color in layers:
        _draw_ground_rect(draw, cam, -ext, -half_w, ext, half_w, color)
        if road.layout == "four_way_intersection":
            _draw_ground_rect(draw, cam, -half_w, -ext, half_w, ext, color)

    # Lane markings
    for i in range(-int(ext) + 4, int(ext) - 4, 2):
        if road.layout == "four_way_intersection" and abs(i) < road.crosswalk_offset_m + 1.0:
            continue
        # Double yellow centerlines
        for offset in (-0.12, 0.12):
            _draw_ground_rect(draw, cam, i, offset - 0.05, i + 1.8, offset + 0.05, (238, 190, 96), z=0.01)
            if road.layout == "four_way_intersection":
                _draw_ground_rect(draw, cam, offset - 0.05, i, offset + 0.05, i + 1.8, (238, 190, 96), z=0.01)
        # Dashed white lane dividers
        if i % 4 == 0:
            for lane_y in (-road.lane_width_m, road.lane_width_m):
                _draw_ground_rect(draw, cam, i, lane_y - 0.06, i + 1.6, lane_y + 0.06, (226, 226, 218), z=0.01)
                if road.layout == "four_way_intersection":
                    _draw_ground_rect(draw, cam, lane_y - 0.06, i, lane_y + 0.06, i + 1.6, (226, 226, 218), z=0.01)
        # Solid white edge lines
        edge = road.road_half_width_m - 0.35
        for side in (-edge, edge):
            _draw_ground_rect(draw, cam, i, side - 0.06, i + 2.0, side + 0.06, (224, 224, 214), z=0.01)
            if road.layout == "four_way_intersection":
                _draw_ground_rect(draw, cam, side - 0.06, i, side + 0.06, i + 2.0, (224, 224, 214), z=0.01)

    # Crosswalks
    if road.layout == "four_way_intersection":
        cw = road.crosswalk_offset_m
        for side in (-cw - 1.1, cw):
            y_pos = -road.road_half_width_m + 0.7
            while y_pos <= road.road_half_width_m - 0.7:
                _draw_ground_rect(draw, cam, side, y_pos, side + 1.1, y_pos + 0.45, (226, 226, 220), z=0.01)
                _draw_ground_rect(draw, cam, y_pos, side, y_pos + 0.45, side + 1.1, (226, 226, 220), z=0.01)
                y_pos += 0.9

    # Subtle surveyed calibration corner ticks on curb corners (matches road.calibration_ground_points_m)
    for gx, gy in road.calibration_ground_points_m:
        _draw_ground_rect(draw, cam, gx - 0.14, gy - 0.14, gx + 0.14, gy + 0.14, (236, 232, 212), z=0.02)

    # Background trees & traffic poles (behind or away from the active lanes)
    bg_rng = random.Random(seed + 17)
    tree_sites: list[tuple[float, float]] = []
    for sx in (-1, 1):
        for sy in (-1, 1):
            for dist in (11.5, 16.5):
                # Avoid blocking the camera itself
                tx, ty = sx * dist, sy * 11.5
                if math.hypot(tx - cam.spec.position_m[0], ty - cam.spec.position_m[1]) > 7.0:
                    tree_sites.append((tx, ty))
    # Sort far-to-near for painter's order
    tree_sites.sort(
        key=lambda xy: -(
            (xy[0] - cam.spec.position_m[0]) ** 2 + (xy[1] - cam.spec.position_m[1]) ** 2
        )
    )
    for tx, ty in tree_sites:
        _draw_background_tree(draw, cam, tx, ty, bg_rng)

    # Traffic signal poles on intersection corners
    if road.layout == "four_way_intersection":
        pole_corners = [(-7.6, 7.6), (7.6, 7.6), (7.6, -7.6)]
        for px, py in pole_corners:
            base = cam.project_point(px, py, 0.0)
            top = cam.project_point(px, py, 4.4)
            if base is not None and top is not None:
                pw = max(2, int(round(0.14 * cam.K[0, 0] / max(top[2], 1.0))))
                draw.line([(base[0], base[1]), (top[0], top[1])], fill=(54, 58, 62), width=pw)
                hx, hy = top[0], top[1]
                draw.rectangle((hx - 5, hy - 11, hx + 5, hy + 11), fill=(24, 28, 34))
                draw.ellipse((hx - 3, hy - 8, hx + 3, hy - 2), fill=(250, 74, 54))

    return im


def _vehicle_world_point(
    state: VehicleState,
    local_x: float,
    local_y: float,
    local_z: float,
) -> tuple[float, float, float]:
    c = math.cos(state.yaw_rad)
    s = math.sin(state.yaw_rad)
    return (
        state.x_m + local_x * c - local_y * s,
        state.y_m + local_x * s + local_y * c,
        state.z_m + local_z,
    )


def _vehicle_box_corners_3d(state: VehicleState) -> list[tuple[float, float, float]]:
    hl = state.length_m / 2.0
    hw = state.width_m / 2.0
    h = state.height_m
    corners: list[tuple[float, float, float]] = []
    for sx in (-hl, hl):
        for sy in (-hw, hw):
            for sz in (0.0, h):
                corners.append(_vehicle_world_point(state, sx, sy, sz))
    return corners


def _draw_vehicle_3d(
    draw: ImageDraw.ImageDraw,
    cam: CameraModel,
    state: VehicleState,
    appearance: VehicleAppearance,
    is_low_light: bool,
) -> tuple[float, float, float, float] | None:
    hl = state.length_m / 2.0
    hw = state.width_m / 2.0
    z_low = 0.20
    z_belt = 0.88
    z_roof = state.height_m

    def layer(lx: float, wy: float, z: float, x_off: float = 0.0) -> list[tuple[float, float, float]]:
        return [
            _vehicle_world_point(state, x_off + sx * lx, sy * wy, z)
            for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))
        ]

    # Ground shadow
    _draw_poly_3d(draw, cam, layer(hl * 1.07, hw * 1.12, 0.01, 0.12), fill=(46, 50, 54))

    # Optional headlight ground cones in low-light scenes
    if is_low_light and appearance.headlights_on:
        cone = [
            _vehicle_world_point(state, hl, -hw * 0.7, 0.02),
            _vehicle_world_point(state, hl + 5.5, -hw * 1.5, 0.02),
            _vehicle_world_point(state, hl + 5.5, hw * 1.5, 0.02),
            _vehicle_world_point(state, hl, hw * 0.7, 0.02),
        ]
        _draw_poly_3d(draw, cam, cone, fill=(148, 146, 118))

    # Lower body sides sorted back-to-front by face centroid depth
    lower = layer(hl, hw, z_low)
    upper = layer(hl, hw, z_belt)
    side_faces: list[tuple[float, list[tuple[float, float, float]], tuple[int, int, int]]] = []
    for j in range(4):
        quad = [lower[j - 1], lower[j], upper[j], upper[j - 1]]
        centroid = (
            sum(p[0] for p in quad) / 4.0,
            sum(p[1] for p in quad) / 4.0,
            sum(p[2] for p in quad) / 4.0,
        )
        pc = cam.world_to_camera(centroid)
        shade_factor = 0.85 if j in (0, 2) else 1.0
        col = tuple(int(c * shade_factor) for c in appearance.side_rgb)
        side_faces.append((float(pc[2]), quad, col))
    side_faces.sort(key=lambda item: -item[0])
    for _, quad, col in side_faces:
        _draw_poly_3d(draw, cam, quad, fill=col)

    # Hood/deck top surface
    _draw_poly_3d(draw, cam, upper, fill=appearance.body_rgb)

    # Cabin glass + roof
    cabin_base = layer(hl * 0.66, hw * 0.88, z_belt + 0.02, -0.15)
    cabin_top = layer(hl * 0.44, hw * 0.76, z_roof, -0.22)
    cabin_faces: list[tuple[float, list[tuple[float, float, float]]]] = []
    for j in range(4):
        quad = [cabin_base[j - 1], cabin_base[j], cabin_top[j], cabin_top[j - 1]]
        centroid = (
            sum(p[0] for p in quad) / 4.0,
            sum(p[1] for p in quad) / 4.0,
            sum(p[2] for p in quad) / 4.0,
        )
        cabin_faces.append((float(cam.world_to_camera(centroid)[2]), quad))
    cabin_faces.sort(key=lambda item: -item[0])
    for _, quad in cabin_faces:
        _draw_poly_3d(draw, cam, quad, fill=(24, 38, 52))
    _draw_poly_3d(draw, cam, cabin_top, fill=appearance.body_rgb)

    # Headlights & taillights
    for side in (-1, 1):
        hl_quad = [
            _vehicle_world_point(state, hl - 0.12, side * (hw * 0.42), z_belt - 0.14),
            _vehicle_world_point(state, hl + 0.02, side * (hw * 0.42), z_belt - 0.14),
            _vehicle_world_point(state, hl + 0.02, side * (hw * 0.86), z_belt - 0.14),
            _vehicle_world_point(state, hl - 0.12, side * (hw * 0.86), z_belt - 0.14),
        ]
        _draw_poly_3d(draw, cam, hl_quad, fill=(255, 245, 210))

        tl_quad = [
            _vehicle_world_point(state, -hl - 0.02, side * (hw * 0.42), z_belt - 0.14),
            _vehicle_world_point(state, -hl + 0.10, side * (hw * 0.42), z_belt - 0.14),
            _vehicle_world_point(state, -hl + 0.10, side * (hw * 0.86), z_belt - 0.14),
            _vehicle_world_point(state, -hl - 0.02, side * (hw * 0.86), z_belt - 0.14),
        ]
        _draw_poly_3d(draw, cam, tl_quad, fill=(224, 42, 36))

    # Project all 8 3D bounding-box corners to compute the exact 2D axis-aligned box
    projected_corners = [
        (p[0], p[1])
        for p in (cam.project_point(*c) for c in _vehicle_box_corners_3d(state))
        if p is not None
    ]
    return _clip_box_to_image(projected_corners, cam.width, cam.height)


def _draw_foreground_occluder(
    draw: ImageDraw.ImageDraw,
    cam: CameraModel,
    occluder: ForegroundOccluder3D,
    seed: int,
) -> tuple[float, float, float, float] | None:
    """Draw a 3D foreground occluder and return its 2D image-space bounding box."""
    base = cam.project_point(occluder.x_m, occluder.y_m, occluder.z_base_m)
    top = cam.project_point(occluder.x_m, occluder.y_m, occluder.z_base_m + occluder.height_m)
    if base is None or top is None:
        return None
    px_scale = cam.K[0, 0] / max(top[2], 1.0)
    if occluder.kind == "gantry_pillar":
        half_w = max(4.0, occluder.radius_m * px_scale)
        x0 = min(base[0], top[0]) - half_w
        x1 = max(base[0], top[0]) + half_w
        y0 = min(base[1], top[1])
        y1 = max(base[1], top[1])
        draw.rectangle((x0, y0, x1, y1), fill=(68, 72, 78))
        return _clip_box_to_image([(x0, y0), (x1, y1)], cam.width, cam.height)

    # 3D roadside tree canopy occluder
    rng = random.Random(seed + 503)
    trunk_w = max(4, int(round(0.38 * px_scale)))
    canopy_center = cam.project_point(
        occluder.x_m, occluder.y_m, occluder.z_base_m + occluder.height_m * 0.62
    )
    if canopy_center is None:
        return None
    draw.line(
        [(base[0], base[1]), (canopy_center[0], canopy_center[1])],
        fill=(68, 52, 38),
        width=trunk_w,
    )
    canopy_r = max(12.0, occluder.radius_m * px_scale)
    blob_r = max(4.0, canopy_r * 0.24)
    for _ in range(180):
        ang = rng.random() * math.tau
        rad = math.sqrt(rng.random()) * canopy_r
        u = canopy_center[0] + rad * math.cos(ang)
        v = canopy_center[1] + rad * math.sin(ang) * 0.78
        shade = rng.randrange(24, 60) + int((canopy_center[1] - v) * 0.35)
        shade = max(16, min(110, shade))
        draw.ellipse(
            (u - blob_r, v - blob_r, u + blob_r, v + blob_r),
            fill=(shade + 12, shade + 36, shade),
        )
    return _clip_box_to_image(
        [
            (canopy_center[0] - canopy_r, canopy_center[1] - canopy_r * 0.8),
            (canopy_center[0] + canopy_r, canopy_center[1] + canopy_r * 0.8),
            (base[0] - trunk_w / 2.0, base[1]),
            (base[0] + trunk_w / 2.0, base[1]),
        ],
        cam.width,
        cam.height,
    )


def _box_occlusion_fraction(
    veh_box: tuple[float, float, float, float] | None,
    occluder_boxes: Sequence[tuple[float, float, float, float]],
) -> float:
    if veh_box is None or not occluder_boxes:
        return 0.0
    vx0, vy0, vx1, vy1 = veh_box
    v_area = max(1e-6, (vx1 - vx0) * (vy1 - vy0))
    covered = 0.0
    for ox0, oy0, ox1, oy1 in occluder_boxes:
        ix0 = max(vx0, ox0)
        iy0 = max(vy0, oy0)
        ix1 = min(vx1, ox1)
        iy1 = min(vy1, oy1)
        if ix1 > ix0 and iy1 > iy0:
            covered += (ix1 - ix0) * (iy1 - iy0)
    return round(min(1.0, covered / v_area), 4)


def render_scenario_frames(
    spec: ScenarioSpec,
    degradation: DegradationConfig | None = None,
) -> RenderedClipData:
    """Render all frames for a perspective 3D scenario and build separated truth data."""
    cfg = degradation if degradation is not None else spec.default_degradation
    cfg.validate()

    width, height = cfg.resolution
    scaled_cam_spec = spec.camera.scaled_to_resolution(width, height)
    nominal_cam = CameraModel(scaled_cam_spec)
    analysis_scale = nominal_cam.analysis_scale(480)

    total_frames = spec.num_frames
    all_timestamps = [round(n / float(spec.fps), 6) for n in range(total_frames)]
    dropped_indices = sample_dropped_frames(total_frames, cfg, spec.seed)
    dropped_set = set(dropped_indices)
    encoded_indices = [n for n in range(total_frames) if n not in dropped_set]
    encoded_timestamps = [all_timestamps[n] for n in encoded_indices]
    shake_series = sample_camera_shake_series(total_frames, cfg, spec.seed)

    is_low_light = cfg.brightness_scale < 0.7 or spec.scenario_id.endswith("low_light_night_intersection")
    has_shake = cfg.shake_deg > 0.0 or cfg.shake_px > 0.0
    static_bg = None if has_shake else _draw_static_scene(nominal_cam, spec.road, spec.seed, is_low_light)

    appearance_by_id = {v.vehicle_id: v for v in spec.vehicles}
    frames_rgb: list[bytes] = []
    truth_frames: list[dict] = []

    for frame_idx in range(total_frames):
        t_s = all_timestamps[frame_idx]
        shake = shake_series[frame_idx]
        cam = nominal_cam.with_shake(shake) if has_shake else nominal_cam
        states = spec.state_fn(t_s)

        # Render frame (always render full timeline so RNG/degradations are index-deterministic)
        im = (
            _draw_static_scene(cam, spec.road, spec.seed, is_low_light)
            if static_bg is None
            else static_bg.copy()
        )
        draw = ImageDraw.Draw(im)

        # Depth-sort vehicles far-to-near relative to the 3D perspective camera
        depth_sorted = sorted(
            states,
            key=lambda st: -float(cam.world_to_camera((st.x_m, st.y_m, st.height_m * 0.5))[2]),
        )
        veh_boxes_native: dict[int, tuple[float, float, float, float] | None] = {}
        for st in depth_sorted:
            veh_boxes_native[st.vehicle_id] = _draw_vehicle_3d(
                draw, cam, st, appearance_by_id[st.vehicle_id], is_low_light
            )

        # Draw 3D foreground occluders that lie closer to the camera than the road
        occ_boxes: list[tuple[float, float, float, float]] = []
        if cfg.occlusion_enabled and spec.road.occluders_3d:
            for occ_i, occ in enumerate(spec.road.occluders_3d):
                obox = _draw_foreground_occluder(draw, cam, occ, spec.seed + occ_i * 31)
                if obox is not None:
                    occ_boxes.append(obox)
        if cfg.extra_occluder_box_norm is not None:
            ex0, ey0, ex1, ey1 = cfg.extra_occluder_box_norm
            occ_boxes.append((ex0 * width, ey0 * height, ex1 * width, ey1 * height))

        frame_rng = np.random.default_rng(spec.seed * 10000 + frame_idx)
        degraded = apply_image_degradations(im, cfg, frame_rng)
        frames_rgb.append(degraded.tobytes())

        # Record exact ground truth for this frame (strictly separated from video/model inputs)
        vehicles_truth: list[dict] = []
        for st in states:
            ground_uv = cam.ground_to_image(st.x_m, st.y_m)
            box_n = veh_boxes_native.get(st.vehicle_id)
            occ_frac = _box_occlusion_fraction(box_n, occ_boxes)
            vehicles_truth.append(
                {
                    "id": st.vehicle_id,
                    "label": st.label,
                    "x_m": round(st.x_m, 6),
                    "y_m": round(st.y_m, 6),
                    "z_m": round(st.z_m, 6),
                    "yaw_rad": round(st.yaw_rad, 6),
                    "vx_mps": round(st.vx_mps, 6),
                    "vy_mps": round(st.vy_mps, 6),
                    "speed_mps": round(st.speed_mps, 6),
                    "ax_mps2": round(st.ax_mps2, 6),
                    "ay_mps2": round(st.ay_mps2, 6),
                    "acc_mps2": round(st.acc_mps2, 6),
                    "size_m": [st.length_m, st.width_m, st.height_m],
                    "ground_uv_native_px": (
                        [round(ground_uv[0], 4), round(ground_uv[1], 4)]
                        if ground_uv is not None
                        else None
                    ),
                    "ground_uv_480w_px": (
                        [
                            round(ground_uv[0] * analysis_scale, 4),
                            round(ground_uv[1] * analysis_scale, 4),
                        ]
                        if ground_uv is not None
                        else None
                    ),
                    "bbox_native_xywh_px": (
                        [
                            round(box_n[0], 4),
                            round(box_n[1], 4),
                            round(box_n[2] - box_n[0], 4),
                            round(box_n[3] - box_n[1], 4),
                        ]
                        if box_n is not None
                        else None
                    ),
                    "bbox_480w_xywh_px": (
                        [
                            round(box_n[0] * analysis_scale, 4),
                            round(box_n[1] * analysis_scale, 4),
                            round((box_n[2] - box_n[0]) * analysis_scale, 4),
                            round((box_n[3] - box_n[1]) * analysis_scale, 4),
                        ]
                        if box_n is not None
                        else None
                    ),
                    "occluded_fraction": float(occ_frac),
                    "visible": bool(box_n is not None and occ_frac < 0.95),
                }
            )

        truth_frames.append(
            {
                "frame_index": frame_idx,
                "t_s": t_s,
                "encoded": frame_idx not in dropped_set,
                "shake": {
                    "yaw_deg": shake.yaw_deg,
                    "pitch_deg": shake.pitch_deg,
                    "roll_deg": shake.roll_deg,
                    "shift_x_px": shake.shift_x_px,
                    "shift_y_px": shake.shift_y_px,
                },
                "vehicles": vehicles_truth,
            }
        )

    return RenderedClipData(
        width=width,
        height=height,
        fps=spec.fps,
        frames_rgb=frames_rgb,
        all_timestamps_s=all_timestamps,
        dropped_frame_indices=dropped_indices,
        encoded_frame_indices=encoded_indices,
        encoded_timestamps_s=encoded_timestamps,
        truth_frames=truth_frames,
        nominal_camera=nominal_cam,
    )
