"""Decode, timestamp-reconciliation, hash verification, and truth-isolation checks.

Verifies every generated MP4 clip against its strictly separated truth manifest:
1. Decodes frames with ffprobe & ffmpeg (pixel-level decode integrity).
2. Reconciles decoded PTS timestamps against truth encoded_frame_timestamps_s.
3. Checks MP4 SHA-256 against recorded manifest hash (and documents codec variance).
4. Audits MP4 metadata tags and input manifests to ensure zero ground-truth leakage.
"""

from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
import subprocess

from encoder import probe_video_metadata


@dataclass(frozen=True)
class ClipVerificationResult:
    scenario_id: str
    split: str
    passed: bool
    decoded_frame_count: int
    expected_frame_count: int
    max_timestamp_drift_s: float
    timestamps_monotonic: bool
    mp4_sha256_matches_manifest: bool
    pixel_decode_ok: bool
    truth_isolated: bool
    errors: list[str]

    def to_dict(self) -> dict:
        return {
            "scenario_id": self.scenario_id,
            "split": self.split,
            "passed": self.passed,
            "decoded_frame_count": self.decoded_frame_count,
            "expected_frame_count": self.expected_frame_count,
            "max_timestamp_drift_s": self.max_timestamp_drift_s,
            "timestamps_monotonic": self.timestamps_monotonic,
            "mp4_sha256_matches_manifest": self.mp4_sha256_matches_manifest,
            "pixel_decode_ok": self.pixel_decode_ok,
            "truth_isolated": self.truth_isolated,
            "errors": self.errors,
        }


def _verify_ffmpeg_full_pixel_decode(mp4_path: Path, width: int, height: int, expected_frames: int) -> bool:
    """Actually decode every frame to raw RGB24 via ffmpeg and verify exact byte count."""
    cmd = [
        "ffmpeg",
        "-v",
        "error",
        "-i",
        str(mp4_path),
        "-fps_mode",
        "passthrough",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-",
    ]
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
    if proc.returncode != 0 or proc.stderr:
        return False
    expected_bytes = width * height * 3 * expected_frames
    return len(proc.stdout) == expected_bytes


def verify_clip_and_truth(
    mp4_path: str | Path,
    truth_path: str | Path,
    *,
    expected_mp4_sha256: str | None = None,
    max_allowed_drift_s: float = 0.001,
) -> ClipVerificationResult:
    """Decode one clip and reconcile timestamps, hashes, and truth isolation."""
    mp4 = Path(mp4_path)
    truth_file = Path(truth_path)
    errors: list[str] = []

    truth = json.loads(truth_file.read_text(encoding="utf-8"))
    scenario_id = str(truth.get("scenario_id", mp4.stem))
    split = str(truth.get("split", "unknown"))

    meta = probe_video_metadata(mp4)
    decoded_ts = meta["timestamps_s"]
    expected_ts = [float(t) for t in truth["encoded_frame_timestamps_s"]]

    expected_w, expected_h = truth["camera"]["resolution_px"]
    if meta["width"] != expected_w or meta["height"] != expected_h:
        errors.append(
            f"Resolution mismatch: decoded {meta['width']}x{meta['height']} != expected {expected_w}x{expected_h}"
        )

    if len(decoded_ts) != len(expected_ts):
        errors.append(
            f"Frame count mismatch: decoded {len(decoded_ts)} != expected {len(expected_ts)}"
        )

    monotonic = all(decoded_ts[i] < decoded_ts[i + 1] for i in range(len(decoded_ts) - 1))
    if not monotonic:
        errors.append("Decoded frame timestamps are not strictly monotonic.")

    max_drift = 0.0
    for dt, et in zip(decoded_ts, expected_ts):
        drift = abs(dt - et)
        if drift > max_drift:
            max_drift = drift
    if max_drift > max_allowed_drift_s:
        errors.append(
            f"Timestamp drift {max_drift:.6f}s exceeds tolerance {max_allowed_drift_s:.6f}s"
        )

    # Verify pixel-level decode integrity
    pixel_ok = _verify_ffmpeg_full_pixel_decode(mp4, meta["width"], meta["height"], len(decoded_ts))
    if not pixel_ok:
        errors.append("FFmpeg full pixel decode byte count did not match expected RGB24 size.")

    # Verify MP4 SHA-256 hash
    actual_sha = hashlib.sha256(mp4.read_bytes()).hexdigest()
    target_sha = expected_mp4_sha256 or truth.get("encoding", {}).get("mp4_sha256")
    hash_match = (actual_sha == target_sha) if target_sha else True
    if not hash_match:
        errors.append(f"MP4 SHA-256 mismatch: actual {actual_sha} != expected {target_sha}")

    # Verify truth isolation: MP4 metadata must not carry any truth payload or 'truth' tag
    all_tags = {**meta.get("format_tags", {}), **meta.get("stream_tags", {})}
    tags_blob = json.dumps(all_tags).lower()
    truth_isolated = "truth" not in tags_blob and "ground_truth" not in tags_blob
    if not truth_isolated:
        errors.append(f"Truth leakage detected in MP4 container metadata tags: {all_tags}")

    # Verify truth file is stored in a separate directory from the MP4 clip
    if mp4.resolve().parent == truth_file.resolve().parent:
        truth_isolated = False
        errors.append("Truth manifest must be stored in a separate directory from the MP4 clip.")

    return ClipVerificationResult(
        scenario_id=scenario_id,
        split=split,
        passed=len(errors) == 0,
        decoded_frame_count=len(decoded_ts),
        expected_frame_count=len(expected_ts),
        max_timestamp_drift_s=round(max_drift, 9),
        timestamps_monotonic=monotonic,
        mp4_sha256_matches_manifest=hash_match,
        pixel_decode_ok=pixel_ok,
        truth_isolated=truth_isolated,
        errors=errors,
    )


def verify_dataset_split(datasets_root: str | Path, split: str) -> list[ClipVerificationResult]:
    """Verify every clip in a dataset split ('dev' or 'eval') against its separate truth."""
    root = Path(datasets_root)
    manifest_path = root / split / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))

    # Audit input manifest for truth leakage
    manifest_text = manifest_path.read_text(encoding="utf-8").lower()
    if '"vehicles"' in manifest_text or '"frames"' in manifest_text:
        raise AssertionError(f"Input manifest {manifest_path} appears to contain ground-truth tracks.")

    results: list[ClipVerificationResult] = []
    for clip in manifest["clips"]:
        mp4_path = root / split / clip["file"]
        truth_path = root / "truth" / split / f"{clip['scenario_id']}.truth.json"
        res = verify_clip_and_truth(
            mp4_path,
            truth_path,
            expected_mp4_sha256=clip["mp4_sha256"],
        )
        results.append(res)
    return results
