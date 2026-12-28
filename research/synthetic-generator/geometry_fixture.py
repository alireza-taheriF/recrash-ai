"""Geometry-only synthetic fixture builder with strict input vs. truth separation.

Produces exact pinhole perspective projections without pixel/detector/codec noise:
- calibration.json: camera intrinsics/extrinsics, 4-pt and 8-pt calibration refs,
  plus a negative collinear/duplicate set for calibration rejection tests.
- observations.json: exact 480-wide Box[] observations (inputs only, ZERO truth)
  covering constant velocity, constant braking deceleration, stationary vehicle,
  and an explicit observation gap (missing frames) to verify gap handling.
- truth.json: strictly separate analytic ground truth (X, Y, vx, vy, speed, ax, ay, acc, yaw).
"""

from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path

from camera import CameraModel, PinholeCameraSpec


def build_geometry_fixture(output_dir: str | Path) -> dict:
    """Generate and write the geometry-only fixture files into output_dir."""
    out = Path(output_dir)
    out.mkdir(parents=True, exist_ok=True)

    cam_spec = PinholeCameraSpec(
        position_m=(-14.0, -16.0, 9.2),
        look_at_m=(0.0, 1.5, 0.0),
        fov_horizontal_deg=52.0,
        width=960,
        height=540,
    )
    cam = CameraModel(cam_spec)
    scale_480 = cam.analysis_scale(480)

    ground_landmarks_8 = [
        (-8.0, -8.0),
        (8.0, -8.0),
        (8.0, 8.0),
        (-8.0, 8.0),
        (-8.0, 0.0),
        (8.0, 0.0),
        (0.0, -8.0),
        (0.0, 8.0),
    ]
    refs_8 = cam.calibration_refs(ground_landmarks_8, analysis_width=480)
    refs_4 = {
        "native_px": refs_8["native_px"][:4],
        "analysis_480w_px": refs_8["analysis_480w_px"][:4],
    }

    # Negative calibration fixture: 4 collinear ground points (must be rejected by calibrate())
    collinear_ground = [(-6.0, 0.0), (-2.0, 0.0), (2.0, 0.0), (6.0, 0.0)]
    refs_collinear = cam.calibration_refs(collinear_ground, analysis_width=480)

    fps = 10
    duration_s = 3.0
    num_steps = int(round(duration_s * fps)) + 1  # 0.0, 0.1, ..., 3.0 (31 steps)
    # Explicit observation gap for track 1 at t = 1.4, 1.5, 1.6 s (0.4 s jump)
    gap_steps_track1 = {14, 15, 16}

    observations: list[dict] = []
    truth_tracks: dict[str, list[dict]] = {"1": [], "2": [], "3": []}

    for step in range(num_steps):
        t = round(step / float(fps), 6)

        # Track 1: Constant velocity along +X (vx = 6.0 m/s, vy = 0.0, acc = 0.0), with explicit gap
        x1 = -9.0 + 6.0 * t
        y1 = 1.6
        vx1, vy1, ax1, ay1 = 6.0, 0.0, 0.0, 0.0

        # Track 2: Constant braking deceleration along +X (a = -2.0 m/s^2, v0 = 8.0 m/s)
        x2 = -8.0 + 8.0 * t - 1.0 * t * t
        y2 = -1.6
        vx2, vy2, ax2, ay2 = 8.0 - 2.0 * t, 0.0, -2.0, 0.0

        # Track 3: Stationary reference vehicle at (4.5, 4.5)
        x3, y3 = 4.5, 4.5
        vx3, vy3, ax3, ay3 = 0.0, 0.0, 0.0, 0.0

        track_states = [
            (1, "car", x1, y1, vx1, vy1, ax1, ay1, step not in gap_steps_track1),
            (2, "car", x2, y2, vx2, vy2, ax2, ay2, True),
            (3, "car", x3, y3, vx3, vy3, ax3, ay3, True),
        ]

        for tid, label, gx, gy, vx, vy, ax, ay, observed in track_states:
            uv = cam.ground_to_image(gx, gy)
            assert uv is not None, f"Geometry fixture point ({gx}, {gy}) out of view"
            u480 = uv[0] * scale_480
            v480 = uv[1] * scale_480

            # In src/core/math.ts, for non-painted labels (e.g. "car"), ground contact is
            # (x + w/2, y + h * 1.0). Construct exact Box whose bottom-center equals (u480, v480).
            box_w = 24.0
            box_h = 16.0
            if observed:
                observations.append(
                    {
                        "id": tid,
                        "t": t,
                        "x": round(u480 - box_w / 2.0, 6),
                        "y": round(v480 - box_h, 6),
                        "w": box_w,
                        "h": box_h,
                        "label": label,
                    }
                )

            truth_tracks[str(tid)].append(
                {
                    "t_s": t,
                    "observed": observed,
                    "x_m": round(gx, 6),
                    "y_m": round(gy, 6),
                    "vx_mps": round(vx, 6),
                    "vy_mps": round(vy, 6),
                    "speed_mps": round(math.hypot(vx, vy), 6),
                    "ax_mps2": round(ax, 6),
                    "ay_mps2": round(ay, 6),
                    "acc_mps2": round(math.hypot(ax, ay), 6),
                    "yaw_rad": round(math.atan2(vy, vx), 6) if math.hypot(vx, vy) > 1e-9 else 0.0,
                    "ground_uv_480w_px": [round(u480, 6), round(v480, 6)],
                }
            )

    calibration_payload = {
        "schema_version": "1.0",
        "fixture_id": "recrash-geometry-fixture-v1",
        "description": "Pixel-independent perspective 3D pinhole geometry fixture for calibration and kinematic derivative isolation.",
        "camera": cam.to_metadata_dict(analysis_width=480),
        "calibration_refs_4pt": refs_4,
        "calibration_refs_8pt": refs_8,
        "negative_collinear_refs_4pt": refs_collinear,
    }

    observations_payload = {
        "schema_version": "1.0",
        "fixture_id": "recrash-geometry-fixture-v1",
        "analysis_raster_px": [480, 270],
        "fps": fps,
        "time_unit": "seconds",
        "ground_proxy_rule": "bottom-center (x + w/2, y + h) for label='car'",
        "boxes": observations,
    }

    truth_payload = {
        "schema_version": "1.0",
        "fixture_id": "recrash-geometry-fixture-v1",
        "provenance": "analytic_geometry_only_reference_truth",
        "units": {
            "time": "s",
            "position": "m",
            "velocity": "m/s",
            "acceleration": "m/s^2",
            "angle": "rad",
        },
        "explicit_gaps": {
            "track_1_missing_timestamps_s": [round(s / float(fps), 6) for s in sorted(gap_steps_track1)]
        },
        "tracks": truth_tracks,
    }

    cal_path = out / "calibration.json"
    obs_path = out / "observations.json"
    truth_path = out / "truth.json"

    for path, payload in (
        (cal_path, calibration_payload),
        (obs_path, observations_payload),
        (truth_path, truth_payload),
    ):
        path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")

    return {
        "calibration_path": str(cal_path),
        "observations_path": str(obs_path),
        "truth_path": str(truth_path),
        "sha256": {
            "calibration.json": hashlib.sha256(cal_path.read_bytes()).hexdigest(),
            "observations.json": hashlib.sha256(obs_path.read_bytes()).hexdigest(),
            "truth.json": hashlib.sha256(truth_path.read_bytes()).hexdigest(),
        },
    }
