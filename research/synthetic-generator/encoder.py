"""Deterministic FFmpeg H.264 video encoding and FFprobe metadata extraction.

Preserves exact presentation timestamps (PTS) even when frames are dropped via
FFmpeg's `select` filter with `-fps_mode vfr` and `-video_track_timescale 20000`.
Computes SHA-256 hashes of both the raw RGB frame stream (strictly platform-invariant)
and the encoded MP4 container (deterministic on identical FFmpeg/libx264 builds).
"""

from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
import subprocess
from typing import Sequence


@dataclass(frozen=True)
class EncodedClipInfo:
    """Hash and codec provenance produced during deterministic encoding."""

    mp4_path: str
    raw_rgb_sha256: str
    mp4_sha256: str
    mp4_bytes: int
    ffmpeg_version: str
    width: int
    height: int
    fps: int
    encoded_frame_count: int
    dropped_frame_indices: list[int]


def get_ffmpeg_version() -> str:
    """Return the first line of `ffmpeg -version` for codec provenance."""
    out = subprocess.check_output(["ffmpeg", "-version"], text=True)
    return out.splitlines()[0].strip() if out else "unknown"


def encode_clip_deterministic(
    frames_rgb: Sequence[bytes],
    width: int,
    height: int,
    fps: int,
    output_mp4: str | Path,
    *,
    crf: int = 20,
    x264_preset: str = "medium",
    dropped_frame_indices: Sequence[int] = (),
) -> EncodedClipInfo:
    """Encode raw RGB24 frames to an H.264 MP4 with deterministic settings and exact PTS."""
    out_path = Path(output_mp4)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    dropped_sorted = sorted(set(int(i) for i in dropped_frame_indices))
    dropped_set = set(dropped_sorted)

    raw_hasher = hashlib.sha256()
    for idx, frame_bytes in enumerate(frames_rgb):
        if idx not in dropped_set:
            raw_hasher.update(frame_bytes)
    raw_rgb_sha256 = raw_hasher.hexdigest()

    cmd = [
        "ffmpeg",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        f"{width}x{height}",
        "-r",
        str(fps),
        "-i",
        "-",
    ]

    if dropped_sorted:
        drop_expr = "+".join(f"eq(n,{idx})" for idx in dropped_sorted)
        cmd.extend(["-vf", f"select='not({drop_expr})'", "-fps_mode", "vfr"])
    else:
        cmd.extend(["-fps_mode", "cfr"])

    cmd.extend(
        [
            "-video_track_timescale",
            "20000",
            "-c:v",
            "libx264",
            "-crf",
            str(crf),
            "-preset",
            x264_preset,
            "-x264-params",
            "threads=1:deterministic=1",
            "-pix_fmt",
            "yuv420p",
            "-flags",
            "+bitexact",
            "-fflags",
            "+bitexact",
            "-map_metadata",
            "-1",
            "-movflags",
            "+faststart",
            str(out_path),
        ]
    )

    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    assert proc.stdin is not None
    for frame_bytes in frames_rgb:
        proc.stdin.write(frame_bytes)
    proc.stdin.close()
    rc = proc.wait()
    if rc != 0:
        raise RuntimeError(f"FFmpeg encoding failed with exit code {rc} for {out_path}")

    mp4_bytes_data = out_path.read_bytes()
    mp4_sha256 = hashlib.sha256(mp4_bytes_data).hexdigest()

    return EncodedClipInfo(
        mp4_path=str(out_path),
        raw_rgb_sha256=raw_rgb_sha256,
        mp4_sha256=mp4_sha256,
        mp4_bytes=len(mp4_bytes_data),
        ffmpeg_version=get_ffmpeg_version(),
        width=width,
        height=height,
        fps=fps,
        encoded_frame_count=len(frames_rgb) - len(dropped_sorted),
        dropped_frame_indices=dropped_sorted,
    )


def probe_video_metadata(mp4_path: str | Path) -> dict:
    """Decode stream, format metadata, and exact per-frame PTS using ffprobe."""
    path_str = str(mp4_path)
    raw = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "format=format_name,duration,size:format_tags:stream=codec_name,width,height,pix_fmt,r_frame_rate,nb_frames:stream_tags:frame=best_effort_timestamp_time,pkt_dts_time",
            "-of",
            "json",
            path_str,
        ],
        text=True,
    )
    data = json.loads(raw)
    stream = data["streams"][0]
    fmt = data.get("format", {})
    frames = data.get("frames", [])
    timestamps_s = [float(f["best_effort_timestamp_time"]) for f in frames]
    return {
        "codec_name": stream.get("codec_name"),
        "width": int(stream["width"]),
        "height": int(stream["height"]),
        "pix_fmt": stream.get("pix_fmt"),
        "frame_count": len(timestamps_s),
        "timestamps_s": timestamps_s,
        "format_tags": fmt.get("tags", {}),
        "stream_tags": stream.get("tags", {}),
    }
