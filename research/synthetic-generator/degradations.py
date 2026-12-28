"""Configurable visual and temporal degradations for synthetic CCTV clips.

Covers all eight required degradation axes:
1. compression (H.264 CRF / preset)
2. blur (Gaussian sigma in pixels)
3. noise (additive zero-mean Gaussian sensor noise std dev in [0..255])
4. resolution (width x height in pixels)
5. occlusion (foreground 3D occluder toggle/scale + optional 2D static mask)
6. darkness (brightness scale + gamma)
7. dropped_frames (deterministic drop rate or explicit frame indices with VFR PTS preservation)
8. shake (rotational yaw/pitch/roll jitter in degrees + optional pixel shift)
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Sequence

import numpy as np
from PIL import Image, ImageFilter

from camera import ShakeSample


@dataclass(frozen=True)
class DegradationConfig:
    """Explicit, serializable degradation settings for synthetic clip generation."""

    profile_name: str = "clean"
    crf: int = 23
    x264_preset: str = "fast"
    blur_sigma_px: float = 0.0
    noise_sigma: float = 0.0
    resolution: tuple[int, int] = (960, 540)
    occlusion_enabled: bool = True
    extra_occluder_box_norm: tuple[float, float, float, float] | None = None
    brightness_scale: float = 1.0
    darkness_gamma: float = 1.0
    drop_frame_rate: float = 0.0
    drop_frame_indices: tuple[int, ...] = field(default_factory=tuple)
    shake_deg: float = 0.0
    shake_px: float = 0.0

    def validate(self) -> None:
        if not (0 <= self.crf <= 51):
            raise ValueError(f"CRF must be in [0, 51], got {self.crf}")
        if self.blur_sigma_px < 0.0:
            raise ValueError("blur_sigma_px must be non-negative")
        if self.noise_sigma < 0.0:
            raise ValueError("noise_sigma must be non-negative")
        w, h = self.resolution
        if w < 160 or h < 90 or w % 2 != 0 or h % 2 != 0:
            raise ValueError("resolution must be even dimensions >= 160x90 for yuv420p")
        if not (0.05 <= self.brightness_scale <= 2.0):
            raise ValueError("brightness_scale must be in [0.05, 2.0]")
        if not (0.2 <= self.darkness_gamma <= 4.0):
            raise ValueError("darkness_gamma must be in [0.2, 4.0]")
        if not (0.0 <= self.drop_frame_rate < 0.8):
            raise ValueError("drop_frame_rate must be in [0.0, 0.8)")
        if self.shake_deg < 0.0 or self.shake_px < 0.0:
            raise ValueError("shake amplitudes must be non-negative")

    def to_dict(self) -> dict:
        data = asdict(self)
        data["resolution"] = list(self.resolution)
        data["drop_frame_indices"] = list(self.drop_frame_indices)
        if self.extra_occluder_box_norm is not None:
            data["extra_occluder_box_norm"] = list(self.extra_occluder_box_norm)
        return data


DEGRADATION_PROFILES: dict[str, DegradationConfig] = {
    "clean": DegradationConfig(
        profile_name="clean",
        crf=23,
        x264_preset="fast",
        blur_sigma_px=0.0,
        noise_sigma=0.0,
        resolution=(960, 540),
        occlusion_enabled=True,
        brightness_scale=1.0,
        darkness_gamma=1.0,
        drop_frame_rate=0.0,
        shake_deg=0.0,
        shake_px=0.0,
    ),
    "compressed": DegradationConfig(
        profile_name="compressed",
        crf=36,
        x264_preset="fast",
        blur_sigma_px=0.5,
        noise_sigma=4.0,
        resolution=(640, 360),
    ),
    "low_light_noisy": DegradationConfig(
        profile_name="low_light_noisy",
        crf=25,
        x264_preset="fast",
        blur_sigma_px=0.6,
        noise_sigma=8.0,
        brightness_scale=0.46,
        darkness_gamma=1.2,
    ),
    "shaky_dropped": DegradationConfig(
        profile_name="shaky_dropped",
        crf=24,
        x264_preset="fast",
        blur_sigma_px=0.5,
        noise_sigma=4.0,
        drop_frame_rate=0.12,
        shake_deg=0.35,
        shake_px=1.5,
    ),
    "stress_all": DegradationConfig(
        profile_name="stress_all",
        crf=34,
        x264_preset="fast",
        blur_sigma_px=1.2,
        noise_sigma=10.0,
        resolution=(640, 360),
        occlusion_enabled=True,
        extra_occluder_box_norm=(0.42, 0.35, 0.50, 0.72),
        brightness_scale=0.55,
        darkness_gamma=1.2,
        drop_frame_rate=0.10,
        shake_deg=0.30,
        shake_px=1.2,
    ),
}


def sample_dropped_frames(
    total_frames: int,
    config: DegradationConfig,
    seed: int,
) -> list[int]:
    """Deterministically select dropped frame indices while keeping first and last frames."""
    dropped: set[int] = set()
    for idx in config.drop_frame_indices:
        if 0 < idx < total_frames - 1:
            dropped.add(int(idx))
    if config.drop_frame_rate > 0.0 and total_frames > 2:
        rng = np.random.default_rng(seed + 7919)
        draws = rng.random(total_frames)
        for idx in range(1, total_frames - 1):
            if float(draws[idx]) < config.drop_frame_rate:
                dropped.add(idx)
    return sorted(dropped)


def sample_camera_shake_series(
    total_frames: int,
    config: DegradationConfig,
    seed: int,
) -> list[ShakeSample]:
    """Generate a deterministic, temporally correlated pole-vibration shake series."""
    if config.shake_deg <= 0.0 and config.shake_px <= 0.0:
        return [ShakeSample() for _ in range(total_frames)]

    rng = np.random.default_rng(seed + 104729)
    # AR(1) filtered jitter mimics realistic wind-induced CCTV pole sway.
    alpha = 0.65
    state = np.zeros(5, dtype=np.float64)
    samples: list[ShakeSample] = []
    for _ in range(total_frames):
        innov = rng.normal(0.0, 1.0, size=5)
        state = alpha * state + np.sqrt(1.0 - alpha * alpha) * innov
        samples.append(
            ShakeSample(
                yaw_deg=round(float(state[0] * config.shake_deg), 5),
                pitch_deg=round(float(state[1] * config.shake_deg), 5),
                roll_deg=round(float(state[2] * config.shake_deg * 0.5), 5),
                shift_x_px=round(float(state[3] * config.shake_px), 4),
                shift_y_px=round(float(state[4] * config.shake_px), 4),
            )
        )
    return samples


def apply_image_degradations(
    image: Image.Image,
    config: DegradationConfig,
    frame_rng: np.random.Generator,
) -> Image.Image:
    """Apply blur, darkness/gamma, optional 2D occluder mask, and sensor noise."""
    out = image
    if config.extra_occluder_box_norm is not None:
        w, h = out.size
        x0, y0, x1, y1 = config.extra_occluder_box_norm
        arr = np.asarray(out, dtype=np.uint8).copy()
        arr[
            max(0, int(round(y0 * h))) : min(h, int(round(y1 * h))),
            max(0, int(round(x0 * w))) : min(w, int(round(x1 * w))),
        ] = (34, 38, 42)
        out = Image.fromarray(arr, mode="RGB")

    if config.blur_sigma_px > 0.0:
        out = out.filter(ImageFilter.GaussianBlur(radius=config.blur_sigma_px))

    if (
        config.brightness_scale == 1.0
        and config.darkness_gamma == 1.0
        and config.noise_sigma == 0.0
    ):
        return out

    arr_f = np.asarray(out, dtype=np.float32)

    if config.brightness_scale != 1.0 or config.darkness_gamma != 1.0:
        norm = np.clip((arr_f / 255.0) * config.brightness_scale, 0.0, 1.0)
        if config.darkness_gamma != 1.0:
            norm = np.power(norm, config.darkness_gamma)
        arr_f = norm * 255.0

    if config.noise_sigma > 0.0:
        noise = frame_rng.normal(0.0, config.noise_sigma, size=arr_f.shape).astype(
            np.float32
        )
        arr_f = arr_f + noise

    arr_u8 = np.clip(np.rint(arr_f), 0.0, 255.0).astype(np.uint8)
    return Image.fromarray(arr_u8, mode="RGB")


def override_config(
    base: DegradationConfig,
    *,
    crf: int | None = None,
    blur_sigma_px: float | None = None,
    noise_sigma: float | None = None,
    resolution: Sequence[int] | None = None,
    occlusion_enabled: bool | None = None,
    extra_occluder_box_norm: Sequence[float] | None = None,
    brightness_scale: float | None = None,
    darkness_gamma: float | None = None,
    drop_frame_rate: float | None = None,
    drop_frame_indices: Sequence[int] | None = None,
    shake_deg: float | None = None,
    shake_px: float | None = None,
) -> DegradationConfig:
    """Return a validated copy of DegradationConfig with explicit CLI overrides."""
    cfg = DegradationConfig(
        profile_name=base.profile_name,
        crf=base.crf if crf is None else int(crf),
        x264_preset=base.x264_preset,
        blur_sigma_px=(
            base.blur_sigma_px if blur_sigma_px is None else float(blur_sigma_px)
        ),
        noise_sigma=base.noise_sigma if noise_sigma is None else float(noise_sigma),
        resolution=(
            base.resolution
            if resolution is None
            else (int(resolution[0]), int(resolution[1]))
        ),
        occlusion_enabled=(
            base.occlusion_enabled
            if occlusion_enabled is None
            else bool(occlusion_enabled)
        ),
        extra_occluder_box_norm=(
            base.extra_occluder_box_norm
            if extra_occluder_box_norm is None
            else tuple(float(v) for v in extra_occluder_box_norm)
        ),
        brightness_scale=(
            base.brightness_scale
            if brightness_scale is None
            else float(brightness_scale)
        ),
        darkness_gamma=(
            base.darkness_gamma if darkness_gamma is None else float(darkness_gamma)
        ),
        drop_frame_rate=(
            base.drop_frame_rate if drop_frame_rate is None else float(drop_frame_rate)
        ),
        drop_frame_indices=(
            base.drop_frame_indices
            if drop_frame_indices is None
            else tuple(int(v) for v in drop_frame_indices)
        ),
        shake_deg=base.shake_deg if shake_deg is None else float(shake_deg),
        shake_px=base.shake_px if shake_px is None else float(shake_px),
    )
    cfg.validate()
    return cfg
