"""Perspective 3D pinhole CCTV camera model with exact ground-plane homography.

Coordinate conventions:
- World frame: right-handed metric frame (X, Y, Z) in meters, Z = 0 is the flat road surface, +Z is up.
- Camera frame: right-handed OpenCV-style frame (x_c right, y_c down, z_c forward along optical axis) in meters.
- Image frame: top-left origin (u right, v down) in pixels for (width, height), with optional 480-wide analysis raster.
"""

from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Iterable, Sequence

import numpy as np


@dataclass(frozen=True)
class PinholeCameraSpec:
    """Explicit pinhole camera parameters in meters and pixels."""

    position_m: tuple[float, float, float]
    look_at_m: tuple[float, float, float]
    fov_horizontal_deg: float
    width: int = 960
    height: int = 540
    near_z_m: float = 0.5
    world_up: tuple[float, float, float] = (0.0, 0.0, 1.0)

    def scaled_to_resolution(self, width: int, height: int) -> "PinholeCameraSpec":
        """Return an equivalent camera spec for a new output resolution."""
        return PinholeCameraSpec(
            position_m=self.position_m,
            look_at_m=self.look_at_m,
            fov_horizontal_deg=self.fov_horizontal_deg,
            width=int(width),
            height=int(height),
            near_z_m=self.near_z_m,
            world_up=self.world_up,
        )


@dataclass(frozen=True)
class ShakeSample:
    """Per-frame rotational and sub-pixel camera shake perturbation."""

    yaw_deg: float = 0.0
    pitch_deg: float = 0.0
    roll_deg: float = 0.0
    shift_x_px: float = 0.0
    shift_y_px: float = 0.0


def _rotation_xyz_deg(pitch_deg: float, yaw_deg: float, roll_deg: float) -> np.ndarray:
    """Small-angle camera-frame rotation matrix (Rx(pitch) @ Ry(yaw) @ Rz(roll))."""
    rx = math.radians(pitch_deg)
    ry = math.radians(yaw_deg)
    rz = math.radians(roll_deg)

    cx, sx = math.cos(rx), math.sin(rx)
    cy, sy = math.cos(ry), math.sin(ry)
    cz, sz = math.cos(rz), math.sin(rz)

    Rx = np.array([[1.0, 0.0, 0.0], [0.0, cx, -sx], [0.0, sx, cx]], dtype=np.float64)
    Ry = np.array([[cy, 0.0, sy], [0.0, 1.0, 0.0], [-sy, 0.0, cy]], dtype=np.float64)
    Rz = np.array([[cz, -sz, 0.0], [sz, cz, 0.0], [0.0, 0.0, 1.0]], dtype=np.float64)
    return Rx @ Ry @ Rz


class CameraModel:
    """Exact pinhole perspective 3D camera with ground-plane homography."""

    def __init__(self, spec: PinholeCameraSpec, shake: ShakeSample | None = None):
        if spec.width <= 0 or spec.height <= 0:
            raise ValueError("Camera resolution must be positive.")
        if not (5.0 < spec.fov_horizontal_deg < 160.0):
            raise ValueError("Horizontal FOV must be between 5 and 160 degrees.")

        self.spec = spec
        self.shake = shake or ShakeSample()
        self.width = int(spec.width)
        self.height = int(spec.height)

        fx = (self.width / 2.0) / math.tan(math.radians(spec.fov_horizontal_deg) / 2.0)
        fy = fx  # Square pixels
        cx = self.width / 2.0 + self.shake.shift_x_px
        cy = self.height / 2.0 + self.shake.shift_y_px

        self.K = np.array(
            [[fx, 0.0, cx], [0.0, fy, cy], [0.0, 0.0, 1.0]],
            dtype=np.float64,
        )
        self.K_inv = np.linalg.inv(self.K)

        C = np.asarray(spec.position_m, dtype=np.float64)
        L = np.asarray(spec.look_at_m, dtype=np.float64)
        up = np.asarray(spec.world_up, dtype=np.float64)

        forward = L - C
        norm_f = float(np.linalg.norm(forward))
        if norm_f < 1e-6:
            raise ValueError("Camera position and look_at point must be distinct.")
        z_axis = forward / norm_f

        x_axis = np.cross(z_axis, up)
        norm_x = float(np.linalg.norm(x_axis))
        if norm_x < 1e-6:
            raise ValueError("Camera optical axis cannot be parallel to world_up.")
        x_axis = x_axis / norm_x
        y_axis = np.cross(z_axis, x_axis)

        R_nom = np.vstack([x_axis, y_axis, z_axis])
        if (
            self.shake.yaw_deg != 0.0
            or self.shake.pitch_deg != 0.0
            or self.shake.roll_deg != 0.0
        ):
            R_delta = _rotation_xyz_deg(
                self.shake.pitch_deg, self.shake.yaw_deg, self.shake.roll_deg
            )
            self.R = R_delta @ R_nom
        else:
            self.R = R_nom

        self.C = C
        self.t = -self.R @ self.C
        self.P = self.K @ np.hstack([self.R, self.t.reshape(3, 1)])

        H_raw = self.K @ np.column_stack([self.R[:, 0], self.R[:, 1], self.t])
        self.H_ground_to_image = H_raw / H_raw[2, 2]
        H_inv_raw = np.linalg.inv(self.H_ground_to_image)
        self.H_image_to_ground = H_inv_raw / H_inv_raw[2, 2]

    def with_shake(self, shake: ShakeSample) -> "CameraModel":
        """Create a perturbed camera instance sharing the same nominal spec."""
        return CameraModel(self.spec, shake=shake)

    def world_to_camera(self, xyz: Sequence[float]) -> np.ndarray:
        """Transform a 3D world point (m) into camera coordinates (m)."""
        p = np.asarray(xyz, dtype=np.float64)
        return self.R @ p + self.t

    def project_point(self, x: float, y: float, z: float = 0.0) -> tuple[float, float, float] | None:
        """Project a 3D world point (X, Y, Z) in meters to (u, v, depth_m).

        Returns None if the point lies behind the camera near plane.
        """
        pc = self.world_to_camera((x, y, z))
        depth = float(pc[2])
        if depth <= self.spec.near_z_m:
            return None
        u = float(self.K[0, 0] * (pc[0] / depth) + self.K[0, 2])
        v = float(self.K[1, 1] * (pc[1] / depth) + self.K[1, 2])
        return (u, v, depth)

    def project_points(self, points_xyz: Iterable[Sequence[float]]) -> list[tuple[float, float] | None]:
        """Project a sequence of 3D world points to 2D image pixels."""
        out: list[tuple[float, float] | None] = []
        for pt in points_xyz:
            res = self.project_point(pt[0], pt[1], pt[2] if len(pt) > 2 else 0.0)
            out.append((res[0], res[1]) if res is not None else None)
        return out

    def ground_to_image(self, x_m: float, y_m: float) -> tuple[float, float] | None:
        """Project a ground-plane point (X, Y, Z=0) using the exact homography."""
        res = self.project_point(x_m, y_m, 0.0)
        return (res[0], res[1]) if res is not None else None

    def image_to_ground(self, u_px: float, v_px: float) -> tuple[float, float] | None:
        """Back-project an image pixel (u, v) onto the Z=0 ground plane in meters."""
        vec = self.H_image_to_ground @ np.array([u_px, v_px, 1.0], dtype=np.float64)
        if abs(float(vec[2])) < 1e-9:
            return None
        X = float(vec[0] / vec[2])
        Y = float(vec[1] / vec[2])
        # Verify the reconstructed ground point is in front of the camera.
        pc = self.world_to_camera((X, Y, 0.0))
        if float(pc[2]) <= self.spec.near_z_m:
            return None
        return (X, Y)

    def analysis_scale(self, analysis_width: int = 480) -> float:
        """Scale factor from native resolution to the 480-wide analysis raster."""
        return float(analysis_width) / float(self.width)

    def calibration_refs(
        self,
        ground_points_m: Sequence[tuple[float, float]],
        analysis_width: int = 480,
    ) -> dict[str, list[list[float]]]:
        """Return exact [u, v, X, Y] calibration pairs at native and 480-wide rasters."""
        scale = self.analysis_scale(analysis_width)
        native_refs: list[list[float]] = []
        analysis_refs: list[list[float]] = []
        for gx, gy in ground_points_m:
            uv = self.ground_to_image(gx, gy)
            if uv is None:
                continue
            u, v = uv
            if 0.0 <= u <= self.width and 0.0 <= v <= self.height:
                native_refs.append([round(u, 6), round(v, 6), float(gx), float(gy)])
                analysis_refs.append(
                    [round(u * scale, 6), round(v * scale, 6), float(gx), float(gy)]
                )
        return {
            "native_px": native_refs,
            "analysis_480w_px": analysis_refs,
        }

    def to_metadata_dict(self, analysis_width: int = 480) -> dict:
        """Serialize complete camera intrinsics, extrinsics and homographies."""
        scale = self.analysis_scale(analysis_width)
        return {
            "coordinate_frame": {
                "world": "right-handed metric ENU-like (X m, Y m, Z m up; Z=0 road plane)",
                "camera": "right-handed OpenCV (x_c right, y_c down, z_c forward, meters)",
                "image": "top-left origin (u right, v down, pixels)",
            },
            "resolution_px": [self.width, self.height],
            "analysis_raster_px": [analysis_width, round(self.height * scale)],
            "fov_horizontal_deg": self.spec.fov_horizontal_deg,
            "position_m": [float(v) for v in self.spec.position_m],
            "look_at_m": [float(v) for v in self.spec.look_at_m],
            "intrinsics_K": [[float(x) for x in row] for row in self.K],
            "extrinsics_R": [[float(x) for x in row] for row in self.R],
            "extrinsics_t_m": [float(x) for x in self.t],
            "homography_ground_to_image": [
                [float(x) for x in row] for row in self.H_ground_to_image
            ],
            "homography_image_to_ground": [
                [float(x) for x in row] for row in self.H_image_to_ground
            ],
        }
