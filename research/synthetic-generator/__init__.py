"""ReCrash AI perspective 3D CCTV synthetic data generator and rights toolkit."""

from camera import CameraModel, PinholeCameraSpec, ShakeSample
from degradations import DegradationConfig, DEGRADATION_PROFILES
from scenarios import SCENARIO_IDS, ScenarioSpec, build_scenario_spec
from renderer import render_scenario_frames
from encoder import encode_clip_deterministic, probe_video_metadata
from geometry_fixture import build_geometry_fixture
from verify import verify_clip_and_truth, verify_dataset_split
from rights import validate_rights_registry, create_local_import_manifest

__all__ = [
    "CameraModel",
    "PinholeCameraSpec",
    "ShakeSample",
    "DegradationConfig",
    "DEGRADATION_PROFILES",
    "SCENARIO_IDS",
    "ScenarioSpec",
    "build_scenario_spec",
    "render_scenario_frames",
    "encode_clip_deterministic",
    "probe_video_metadata",
    "build_geometry_fixture",
    "verify_clip_and_truth",
    "verify_dataset_split",
    "validate_rights_registry",
    "create_local_import_manifest",
]
