#!/usr/bin/env python3
"""Unified CLI for ReCrash AI perspective 3D synthetic data generation,
geometry-only fixtures, timestamp/hash verification, and rights auditing.

By default, writes generated perspective 3D CCTV clips and strictly separated
truth manifests under `research/datasets/` without modifying `public/`.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent
GEN_DIR = ROOT / "synthetic-generator"
if str(GEN_DIR) not in sys.path:
    sys.path.insert(0, str(GEN_DIR))

from degradations import DEGRADATION_PROFILES, override_config  # noqa: E402
from encoder import encode_clip_deterministic  # noqa: E402
from geometry_fixture import build_geometry_fixture  # noqa: E402
from renderer import render_scenario_frames  # noqa: E402
from rights import create_local_import_manifest, validate_rights_registry  # noqa: E402
from scenarios import SCENARIO_IDS, build_scenario_spec  # noqa: E402
from verify import verify_dataset_split  # noqa: E402


def _parse_resolution(val: str) -> tuple[int, int]:
    parts = val.lower().split("x")
    if len(parts) != 2:
        raise argparse.ArgumentTypeError("Resolution must be WIDTHxHEIGHT (e.g. 960x540)")
    return (int(parts[0]), int(parts[1]))


def _parse_int_list(val: str) -> list[int]:
    if not val.strip():
        return []
    return [int(x.strip()) for x in val.split(",") if x.strip()]


def _parse_float_quad(val: str) -> tuple[float, float, float, float]:
    parts = [float(x.strip()) for x in val.split(",")]
    if len(parts) != 4:
        raise argparse.ArgumentTypeError("Extra occluder box must be x0,y0,x1,y1 in [0,1]")
    return (parts[0], parts[1], parts[2], parts[3])


def generate_split(
    datasets_root: Path,
    split: str,
    scenario_ids: list[str],
    args: argparse.Namespace,
) -> dict:
    """Generate clips and separated truth manifests for one split ('dev' or 'eval')."""
    split_dir = datasets_root / split
    truth_dir = datasets_root / "truth" / split
    split_dir.mkdir(parents=True, exist_ok=True)
    truth_dir.mkdir(parents=True, exist_ok=True)

    input_clips_manifest: list[dict] = []

    for sid in scenario_ids:
        spec = build_scenario_spec(sid, split=split)
        base_deg = (
            DEGRADATION_PROFILES[args.profile]
            if args.profile is not None
            else spec.default_degradation
        )
        deg = override_config(
            base_deg,
            crf=args.crf,
            blur_sigma_px=args.blur,
            noise_sigma=args.noise,
            resolution=args.resolution,
            occlusion_enabled=False if args.no_occlusion else None,
            extra_occluder_box_norm=args.extra_occluder,
            brightness_scale=args.brightness,
            darkness_gamma=args.gamma,
            drop_frame_rate=args.drop_rate,
            drop_frame_indices=args.drop_indices,
            shake_deg=args.shake_deg,
            shake_px=args.shake_px,
        )

        rendered = render_scenario_frames(spec, degradation=deg)
        mp4_filename = f"{sid}.mp4"
        mp4_path = split_dir / mp4_filename
        encoded = encode_clip_deterministic(
            rendered.frames_rgb,
            rendered.width,
            rendered.height,
            rendered.fps,
            mp4_path,
            crf=deg.crf,
            x264_preset=deg.x264_preset,
            dropped_frame_indices=rendered.dropped_frame_indices,
        )

        cal_refs = rendered.nominal_camera.calibration_refs(
            spec.road.calibration_ground_points_m, analysis_width=480
        )

        # Input-side manifest entry: camera geometry, surveyed calibration landmarks,
        # encoding metadata and hashes ONLY. Never includes ground-truth tracks!
        input_clips_manifest.append(
            {
                "scenario_id": spec.scenario_id,
                "split": spec.split,
                "seed": spec.seed,
                "title": spec.title,
                "description": spec.description,
                "file": mp4_filename,
                "fps": spec.fps,
                "nominal_duration_s": spec.duration_s,
                "encoded_frame_count": encoded.encoded_frame_count,
                "dropped_frame_count": len(encoded.dropped_frame_indices),
                "resolution_px": [encoded.width, encoded.height],
                "analysis_raster_px": [480, round(encoded.height * (480.0 / encoded.width))],
                "degradation": deg.to_dict(),
                "calibration_refs": cal_refs,
                "road_geometry": spec.road.to_dict(),
                "raw_rgb_sha256": encoded.raw_rgb_sha256,
                "mp4_sha256": encoded.mp4_sha256,
                "mp4_bytes": encoded.mp4_bytes,
                "ffmpeg_version": encoded.ffmpeg_version,
                "codec_determinism_note": (
                    "raw_rgb_sha256 is bit-exact across platforms; mp4_sha256 is bit-exact "
                    "on identical FFmpeg/libx264 builds with threads=1:deterministic=1 and +bitexact."
                ),
            }
        )

        # Strictly separated truth manifest stored under research/datasets/truth/<split>/
        truth_payload = {
            "schema_version": "2.0",
            "provenance": "synthetic_perspective_3d_reference_truth",
            "scenario_id": spec.scenario_id,
            "split": spec.split,
            "seed": spec.seed,
            "fps": spec.fps,
            "duration_s": spec.duration_s,
            "contact_time_s": spec.contact_time_s,
            "units": {
                "time": "s",
                "position": "m",
                "velocity": "m/s",
                "acceleration": "m/s^2",
                "angle": "rad",
                "image": "px",
            },
            "camera": rendered.nominal_camera.to_metadata_dict(analysis_width=480),
            "calibration_refs": cal_refs,
            "road_geometry": spec.road.to_dict(),
            "degradation": deg.to_dict(),
            "encoding": {
                "mp4_file": f"{split}/{mp4_filename}",
                "raw_rgb_sha256": encoded.raw_rgb_sha256,
                "mp4_sha256": encoded.mp4_sha256,
                "mp4_bytes": encoded.mp4_bytes,
                "ffmpeg_version": encoded.ffmpeg_version,
                "encoded_frame_count": encoded.encoded_frame_count,
                "dropped_frame_indices": encoded.dropped_frame_indices,
            },
            "encoded_frame_indices": rendered.encoded_frame_indices,
            "encoded_frame_timestamps_s": rendered.encoded_timestamps_s,
            "frames": rendered.truth_frames,
        }
        truth_path = truth_dir / f"{sid}.truth.json"
        truth_path.write_text(json.dumps(truth_payload, indent=2) + "\n", encoding="utf-8")

    manifest = {
        "schema_version": "2.0",
        "dataset_id": f"recrash-synth-v2-{split}",
        "split": split,
        "rights_registry": "../rights/registry.json",
        "truth_root_note": "Ground-truth manifests are stored separately under ../truth/<split>/ and must never be read by inference, calibration or tracking.",
        "clips": input_clips_manifest,
    }
    manifest_path = split_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="ReCrash AI perspective 3D CCTV synthetic dataset generator & rights CLI."
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=ROOT / "datasets",
        help="Root datasets directory (default: research/datasets)",
    )
    parser.add_argument(
        "--split",
        choices=("dev", "eval", "both", "none"),
        default="both",
        help="Which split(s) to generate (default: both)",
    )
    parser.add_argument(
        "--scenarios",
        nargs="+",
        choices=SCENARIO_IDS,
        default=list(SCENARIO_IDS),
        help="Subset of scenarios to generate (default: all 6)",
    )
    parser.add_argument(
        "--profile",
        choices=tuple(DEGRADATION_PROFILES.keys()),
        default=None,
        help="Override scenario default degradation profile",
    )
    parser.add_argument("--crf", type=int, default=None, help="H.264 CRF compression (0-51)")
    parser.add_argument("--blur", type=float, default=None, help="Gaussian blur sigma in pixels")
    parser.add_argument("--noise", type=float, default=None, help="Gaussian noise sigma [0-255]")
    parser.add_argument(
        "--resolution",
        type=_parse_resolution,
        default=None,
        help="Output resolution WIDTHxHEIGHT (e.g. 640x360)",
    )
    parser.add_argument(
        "--no-occlusion",
        action="store_true",
        help="Disable 3D foreground occluders",
    )
    parser.add_argument(
        "--extra-occluder",
        type=_parse_float_quad,
        default=None,
        help="Optional 2D normalized occluder box x0,y0,x1,y1",
    )
    parser.add_argument("--brightness", type=float, default=None, help="Brightness scale [0.05-2.0]")
    parser.add_argument("--gamma", type=float, default=None, help="Darkness gamma [0.2-4.0]")
    parser.add_argument("--drop-rate", type=float, default=None, help="Deterministic frame drop rate")
    parser.add_argument(
        "--drop-indices",
        type=_parse_int_list,
        default=None,
        help="Comma-separated exact frame indices to drop",
    )
    parser.add_argument("--shake-deg", type=float, default=None, help="Angular camera shake std (deg)")
    parser.add_argument("--shake-px", type=float, default=None, help="Sensor pixel shake std (px)")
    parser.add_argument(
        "--geometry-fixture",
        action="store_true",
        help="Also generate the geometry-only fixture in <output-dir>/geometry_fixture",
    )
    parser.add_argument(
        "--verify",
        action="store_true",
        help="Decode all generated clips and reconcile timestamps, hashes, and truth isolation",
    )
    parser.add_argument(
        "--check-rights",
        action="store_true",
        help="Validate <output-dir>/rights/registry.json publication rules",
    )
    parser.add_argument(
        "--local-import",
        type=Path,
        default=None,
        help="Create a local-only import manifest for a locally licensed video file",
    )
    parser.add_argument("--source-dataset", type=str, default="local_user_footage")
    parser.add_argument("--license-note", type=str, default="Local user-licensed footage; do not redistribute.")
    parser.add_argument("--local-import-out", type=Path, default=None)
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    out_dir: Path = args.output_dir

    if args.local_import is not None:
        manifest = create_local_import_manifest(
            args.local_import,
            source_dataset=args.source_dataset,
            license_note=args.license_note,
            output_manifest_path=args.local_import_out,
        )
        print(json.dumps(manifest, indent=2))
        return 0

    splits_to_run = (
        ["dev", "eval"]
        if args.split == "both"
        else ([] if args.split == "none" else [args.split])
    )
    for sp in splits_to_run:
        m = generate_split(out_dir, sp, args.scenarios, args)
        print(f"Generated split '{sp}': {len(m['clips'])} clips -> {out_dir / sp}")

    if args.geometry_fixture:
        info = build_geometry_fixture(out_dir / "geometry_fixture")
        print(f"Generated geometry-only fixture -> {out_dir / 'geometry_fixture'}")
        print(json.dumps(info["sha256"], indent=2))

    if args.verify:
        verify_splits = splits_to_run if splits_to_run else ["dev", "eval"]
        all_ok = True
        for sp in verify_splits:
            if not (out_dir / sp / "manifest.json").is_file():
                continue
            results = verify_dataset_split(out_dir, sp)
            for r in results:
                status = "PASS" if r.passed else "FAIL"
                print(
                    f"[VERIFY {status}] {r.split}/{r.scenario_id}: "
                    f"frames={r.decoded_frame_count}/{r.expected_frame_count}, "
                    f"max_drift={r.max_timestamp_drift_s:.6f}s, "
                    f"hash_ok={r.mp4_sha256_matches_manifest}, "
                    f"truth_isolated={r.truth_isolated}"
                )
                if not r.passed:
                    all_ok = False
                    for err in r.errors:
                        print(f"  ERROR: {err}", file=sys.stderr)
        if not all_ok:
            return 1

    if args.check_rights:
        registry_path = out_dir / "rights" / "registry.json"
        audit = validate_rights_registry(registry_path)
        print(json.dumps(audit.to_dict(), indent=2))
        if not audit.passed:
            return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
