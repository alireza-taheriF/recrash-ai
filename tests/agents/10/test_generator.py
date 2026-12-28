"""Automated pytest regression suite for Agent 10 (synthetic data and rights)."""

from __future__ import annotations

import json
import math
from pathlib import Path
import sys

import pytest

REPO_ROOT = Path(__file__).resolve().parents[3]
GEN_DIR = REPO_ROOT / "research" / "synthetic-generator"
if str(GEN_DIR) not in sys.path:
    sys.path.insert(0, str(GEN_DIR))

from camera import CameraModel, PinholeCameraSpec, ShakeSample  # noqa: E402
from degradations import DEGRADATION_PROFILES, DegradationConfig  # noqa: E402
from encoder import encode_clip_deterministic  # noqa: E402
from geometry_fixture import build_geometry_fixture  # noqa: E402
from renderer import render_scenario_frames  # noqa: E402
from rights import create_local_import_manifest, validate_rights_registry  # noqa: E402
from scenarios import SCENARIO_IDS, build_scenario_spec  # noqa: E402
from verify import verify_clip_and_truth, verify_dataset_split  # noqa: E402


def test_pinhole_camera_roundtrip_and_homography_accuracy() -> None:
    spec = PinholeCameraSpec(
        position_m=(-15.0, -16.5, 9.5),
        look_at_m=(1.5, 1.5, 0.0),
        fov_horizontal_deg=52.0,
        width=960,
        height=540,
    )
    cam = CameraModel(spec)
    for gx, gy in [(-8.0, -8.0), (8.0, -8.0), (8.0, 8.0), (-8.0, 8.0), (0.0, 0.0), (3.2, -4.1)]:
        uv = cam.ground_to_image(gx, gy)
        assert uv is not None
        rec = cam.image_to_ground(uv[0], uv[1])
        assert rec is not None
        assert math.hypot(rec[0] - gx, rec[1] - gy) < 1e-6

    # Negative case: point behind the camera near plane must return None
    behind = cam.project_point(-25.0, -28.0, 12.0)
    assert behind is None


def test_dev_and_eval_splits_have_disjoint_seeds_and_viewpoints() -> None:
    dev_seeds = set()
    eval_seeds = set()
    for sid in SCENARIO_IDS:
        dev = build_scenario_spec(sid, split="dev")
        ev = build_scenario_spec(sid, split="eval")
        assert dev.seed != ev.seed
        assert dev.camera.position_m != ev.camera.position_m
        dev_seeds.add(dev.seed)
        eval_seeds.add(ev.seed)
    assert dev_seeds.isdisjoint(eval_seeds)
    assert len(dev_seeds) == 6
    assert len(eval_seeds) == 6


def test_all_eight_degradations_and_dropped_frame_pts_reconciliation(tmp_path: Path) -> None:
    spec = build_scenario_spec("05_occluded_crosswalk_approach", split="dev")
    # Shorten duration in a derived spec for fast test execution while testing all 8 axes
    short_spec = type(spec)(
        **{**spec.__dict__, "duration_s": 1.0}  # 21 frames at 20 Hz
    )
    cfg = DegradationConfig(
        profile_name="stress_test",
        crf=32,
        x264_preset="fast",
        blur_sigma_px=1.2,
        noise_sigma=10.0,
        resolution=(480, 270),
        occlusion_enabled=True,
        extra_occluder_box_norm=(0.40, 0.30, 0.48, 0.65),
        brightness_scale=0.55,
        darkness_gamma=1.2,
        drop_frame_indices=(3, 7, 12, 13),
        shake_deg=0.35,
        shake_px=1.5,
    )
    rendered = render_scenario_frames(short_spec, degradation=cfg)
    assert rendered.width == 480 and rendered.height == 270
    assert rendered.dropped_frame_indices == [3, 7, 12, 13]
    assert len(rendered.encoded_timestamps_s) == 21 - 4

    # Verify shake actually perturbed non-zero angles/shifts
    assert any(abs(f["shake"]["yaw_deg"]) > 0.0 for f in rendered.truth_frames)

    mp4_dir = tmp_path / "clips"
    truth_dir = tmp_path / "truth"
    mp4_dir.mkdir()
    truth_dir.mkdir()
    mp4_path = mp4_dir / "stress.mp4"
    truth_path = truth_dir / "stress.truth.json"

    enc1 = encode_clip_deterministic(
        rendered.frames_rgb,
        rendered.width,
        rendered.height,
        rendered.fps,
        mp4_path,
        crf=cfg.crf,
        x264_preset=cfg.x264_preset,
        dropped_frame_indices=rendered.dropped_frame_indices,
    )
    # Re-encode to a second path to prove bit-exact SHA-256 hash reproducibility
    mp4_path_2 = mp4_dir / "stress_repeat.mp4"
    enc2 = encode_clip_deterministic(
        rendered.frames_rgb,
        rendered.width,
        rendered.height,
        rendered.fps,
        mp4_path_2,
        crf=cfg.crf,
        x264_preset=cfg.x264_preset,
        dropped_frame_indices=rendered.dropped_frame_indices,
    )
    assert enc1.raw_rgb_sha256 == enc2.raw_rgb_sha256
    assert enc1.mp4_sha256 == enc2.mp4_sha256

    truth_payload = {
        "scenario_id": short_spec.scenario_id,
        "split": short_spec.split,
        "camera": rendered.nominal_camera.to_metadata_dict(analysis_width=480),
        "encoding": {"mp4_sha256": enc1.mp4_sha256},
        "encoded_frame_timestamps_s": rendered.encoded_timestamps_s,
    }
    truth_path.write_text(json.dumps(truth_payload), encoding="utf-8")

    res = verify_clip_and_truth(mp4_path, truth_path, expected_mp4_sha256=enc1.mp4_sha256)
    assert res.passed, res.errors
    assert res.decoded_frame_count == 17
    assert res.max_timestamp_drift_s <= 0.0001
    assert res.timestamps_monotonic
    assert res.pixel_decode_ok
    assert res.truth_isolated


def test_committed_dev_and_eval_datasets_verify_cleanly() -> None:
    datasets_root = REPO_ROOT / "research" / "datasets"
    for split in ("dev", "eval"):
        results = verify_dataset_split(datasets_root, split)
        assert len(results) == 6
        for r in results:
            assert r.passed, f"{split}/{r.scenario_id} failed: {r.errors}"
            assert r.max_timestamp_drift_s <= 0.001
            assert r.mp4_sha256_matches_manifest
            assert r.truth_isolated


def test_geometry_fixture_reproducible_and_separated(tmp_path: Path) -> None:
    info1 = build_geometry_fixture(tmp_path / "run1")
    info2 = build_geometry_fixture(tmp_path / "run2")
    assert info1["sha256"] == info2["sha256"]

    obs_text = (tmp_path / "run1" / "observations.json").read_text(encoding="utf-8").lower()
    assert "vx_mps" not in obs_text
    assert "ax_mps2" not in obs_text
    assert "reference_truth" not in obs_text


def test_rights_registry_gate_and_negative_rejection(tmp_path: Path) -> None:
    reg_path = REPO_ROOT / "research" / "datasets" / "rights" / "registry.json"
    audit = validate_rights_registry(reg_path)
    assert audit.passed, audit.errors
    assert "recrash-synth-v2-dev" in audit.publishable_ids
    assert "recrash-synth-v2-eval" in audit.publishable_ids
    assert "cityscapes" in audit.local_import_only_ids

    # Negative case: publishable dataset with unapproved PII status must fail
    bad_reg = tmp_path / "bad_registry.json"
    bad_reg.write_text(
        json.dumps(
            {
                "entries": [
                    {
                        "id": "unverified-dashcam",
                        "category": "real_traffic_dataset",
                        "publication_allowed": True,
                        "license_id": "Unknown",
                        "rights_owner": "Unknown",
                        "license_source": "",
                        "pii_status": "contains_faces_and_plates",
                        "verified_date": "2026-12-27",
                    }
                ]
            }
        ),
        encoding="utf-8",
    )
    bad_audit = validate_rights_registry(bad_reg)
    assert not bad_audit.passed
    assert any("pii_status" in e for e in bad_audit.errors)


def test_local_import_manifest_marks_non_publishable(tmp_path: Path) -> None:
    sample_clip = REPO_ROOT / "research" / "datasets" / "dev" / "01_intersection_tbone.mp4"
    out_manifest = tmp_path / "local_import.json"
    manifest = create_local_import_manifest(
        sample_clip,
        source_dataset="local_test_footage",
        license_note="Private local clip; do not publish.",
        output_manifest_path=out_manifest,
    )
    assert out_manifest.is_file()
    assert manifest["local_import_only"] is True
    assert manifest["publication_allowed"] is False
    assert manifest["truth_attached"] is False
    assert manifest["media"]["frame_count"] == 121
    assert len(manifest["media"]["sha256"]) == 64
