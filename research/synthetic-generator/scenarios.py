"""Six perspective 3D CCTV scenarios with known road geometry, analytic dynamics,
and independent development vs. evaluation seeds.

All positions are in meters on the Z=0 road plane, angles in radians (0 = +X, pi/2 = +Y),
velocities in m/s, accelerations in m/s^2, and timestamps in seconds from media origin.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import math
from typing import Callable

from camera import PinholeCameraSpec
from degradations import DegradationConfig


SCENARIO_IDS: tuple[str, ...] = (
    "01_intersection_tbone",
    "02_rearend_stopped",
    "03_lane_change_sideswipe",
    "04_emergency_braking_near_miss",
    "05_occluded_crosswalk_approach",
    "06_low_light_night_intersection",
)

# Strictly disjoint seed namespaces for development vs. held-out evaluation splits.
SPLIT_BASE_SEEDS: dict[str, int] = {
    "dev": 1000,
    "eval": 2000,
}


@dataclass(frozen=True)
class VehicleAppearance:
    """Visual styling and 3D physical box dimensions (meters) for a vehicle."""

    vehicle_id: int
    label: str
    length_m: float
    width_m: float
    height_m: float
    body_rgb: tuple[int, int, int]
    side_rgb: tuple[int, int, int]
    headlights_on: bool = True


@dataclass(frozen=True)
class VehicleState:
    """Exact analytic ground-truth kinematic state at timestamp t_s."""

    vehicle_id: int
    label: str
    x_m: float
    y_m: float
    z_m: float
    yaw_rad: float
    vx_mps: float
    vy_mps: float
    speed_mps: float
    ax_mps2: float
    ay_mps2: float
    acc_mps2: float
    length_m: float
    width_m: float
    height_m: float


@dataclass(frozen=True)
class ForegroundOccluder3D:
    """3D roadside occluder positioned between camera and roadway (meters)."""

    kind: str  # "tree" or "gantry_pillar"
    x_m: float
    y_m: float
    z_base_m: float
    height_m: float
    radius_m: float


@dataclass(frozen=True)
class RoadGeometry:
    """Explicit metric road geometry for rendering and documentation."""

    layout: str  # "four_way_intersection" or "straight_corridor"
    lane_width_m: float
    lanes_per_direction: int
    road_half_width_m: float
    sidewalk_outer_m: float
    road_extent_m: float
    crosswalk_offset_m: float
    calibration_ground_points_m: tuple[tuple[float, float], ...]
    occluders_3d: tuple[ForegroundOccluder3D, ...] = field(default_factory=tuple)

    def to_dict(self) -> dict:
        return {
            "layout": self.layout,
            "lane_width_m": self.lane_width_m,
            "lanes_per_direction": self.lanes_per_direction,
            "road_half_width_m": self.road_half_width_m,
            "sidewalk_outer_m": self.sidewalk_outer_m,
            "road_extent_m": self.road_extent_m,
            "crosswalk_offset_m": self.crosswalk_offset_m,
            "calibration_ground_points_m": [
                [float(x), float(y)] for x, y in self.calibration_ground_points_m
            ],
            "occluders_3d": [
                {
                    "kind": o.kind,
                    "x_m": o.x_m,
                    "y_m": o.y_m,
                    "z_base_m": o.z_base_m,
                    "height_m": o.height_m,
                    "radius_m": o.radius_m,
                }
                for o in self.occluders_3d
            ],
        }


@dataclass(frozen=True)
class ScenarioSpec:
    """Full specification for one perspective 3D CCTV scenario and split."""

    scenario_id: str
    split: str
    seed: int
    title: str
    description: str
    fps: int
    duration_s: float
    contact_time_s: float | None
    camera: PinholeCameraSpec
    road: RoadGeometry
    vehicles: tuple[VehicleAppearance, ...]
    default_degradation: DegradationConfig
    state_fn: Callable[[float], list[VehicleState]]

    @property
    def num_frames(self) -> int:
        return int(round(self.duration_s * self.fps)) + 1


def _default_vehicles(headlights: bool = True) -> tuple[VehicleAppearance, VehicleAppearance]:
    return (
        VehicleAppearance(
            vehicle_id=1,
            label="blue",
            length_m=4.48,
            width_m=1.88,
            height_m=1.46,
            body_rgb=(25, 122, 255),
            side_rgb=(18, 53, 116),
            headlights_on=headlights,
        ),
        VehicleAppearance(
            vehicle_id=2,
            label="red",
            length_m=4.48,
            width_m=1.88,
            height_m=1.46,
            body_rgb=(252, 57, 48),
            side_rgb=(142, 36, 39),
            headlights_on=headlights,
        ),
    )


def _intersection_road(
    occluders: tuple[ForegroundOccluder3D, ...] = (),
) -> RoadGeometry:
    return RoadGeometry(
        layout="four_way_intersection",
        lane_width_m=3.2,
        lanes_per_direction=2,
        road_half_width_m=6.4,
        sidewalk_outer_m=8.2,
        road_extent_m=48.0,
        crosswalk_offset_m=7.4,
        calibration_ground_points_m=(
            (-8.0, -8.0),
            (8.0, -8.0),
            (8.0, 8.0),
            (-8.0, 8.0),
            (-8.0, 0.0),
            (8.0, 0.0),
            (0.0, -8.0),
            (0.0, 8.0),
        ),
        occluders_3d=occluders,
    )


def _corridor_road(
    occluders: tuple[ForegroundOccluder3D, ...] = (),
) -> RoadGeometry:
    return RoadGeometry(
        layout="straight_corridor",
        lane_width_m=3.2,
        lanes_per_direction=2,
        road_half_width_m=6.4,
        sidewalk_outer_m=8.2,
        road_extent_m=52.0,
        crosswalk_offset_m=12.0,
        calibration_ground_points_m=(
            (-10.0, -6.4),
            (10.0, -6.4),
            (10.0, 6.4),
            (-10.0, 6.4),
            (-10.0, 0.0),
            (10.0, 0.0),
            (0.0, -6.4),
            (0.0, 6.4),
        ),
        occluders_3d=occluders,
    )


def _make_state(
    veh: VehicleAppearance,
    x: float,
    y: float,
    yaw: float,
    vx: float,
    vy: float,
    ax: float,
    ay: float,
) -> VehicleState:
    return VehicleState(
        vehicle_id=veh.vehicle_id,
        label=veh.label,
        x_m=float(x),
        y_m=float(y),
        z_m=0.0,
        yaw_rad=float(yaw),
        vx_mps=float(vx),
        vy_mps=float(vy),
        speed_mps=float(math.hypot(vx, vy)),
        ax_mps2=float(ax),
        ay_mps2=float(ay),
        acc_mps2=float(math.hypot(ax, ay)),
        length_m=veh.length_m,
        width_m=veh.width_m,
        height_m=veh.height_m,
    )


def build_scenario_spec(scenario_id: str, split: str = "dev") -> ScenarioSpec:
    """Build one of the six perspective 3D CCTV scenarios for 'dev' or 'eval'."""
    if scenario_id not in SCENARIO_IDS:
        raise ValueError(f"Unknown scenario_id '{scenario_id}'. Expected one of {SCENARIO_IDS}.")
    if split not in SPLIT_BASE_SEEDS:
        raise ValueError(f"Unknown split '{split}'. Expected 'dev' or 'eval'.")

    idx = SCENARIO_IDS.index(scenario_id)
    seed = SPLIT_BASE_SEEDS[split] + idx
    is_eval = split == "eval"

    # Held-out evaluation split uses distinct pole viewpoints, speeds and timings
    # so evaluation tests generalization rather than memorizing development geometry.
    fps = 20
    duration_s = 6.0
    vehicles = _default_vehicles(headlights=True)
    v1, v2 = vehicles

    if scenario_id == "01_intersection_tbone":
        t_contact = 3.8 if is_eval else 4.0
        v1_speed = 5.4 if is_eval else 5.0
        v2_speed = 4.3 if is_eval else 4.0
        cam = PinholeCameraSpec(
            position_m=(-16.5, -18.0, 10.2) if is_eval else (-15.0, -16.5, 9.5),
            look_at_m=(1.5, 1.5, 0.0),
            fov_horizontal_deg=54.0 if is_eval else 52.0,
        )

        def state_fn(t: float) -> list[VehicleState]:
            if t < t_contact:
                h = t - t_contact
                x1 = 1.6 - 3.18 + h * v1_speed
                y2 = 1.6 - 3.18 + h * v2_speed
                return [
                    _make_state(v1, x1, 1.6, 0.0, v1_speed, 0.0, 0.0, 0.0),
                    _make_state(v2, 1.6, y2, math.pi / 2.0, 0.0, v2_speed, 0.0, 0.0),
                ]
            return [
                _make_state(v1, 1.6 - 3.18, 1.6, 0.0, 0.0, 0.0, 0.0, 0.0),
                _make_state(v2, 1.6, 1.6 - 3.18, math.pi / 2.0, 0.0, 0.0, 0.0, 0.0),
            ]

        return ScenarioSpec(
            scenario_id=scenario_id,
            split=split,
            seed=seed,
            title="Intersection Perpendicular Approach (T-Bone)",
            description="Elevated corner CCTV overlooking a 4-way intersection; eastbound and northbound vehicles converge at a scripted stop.",
            fps=fps,
            duration_s=duration_s,
            contact_time_s=t_contact,
            camera=cam,
            road=_intersection_road(),
            vehicles=vehicles,
            default_degradation=DegradationConfig(profile_name="clean"),
            state_fn=state_fn,
        )

    if scenario_id == "02_rearend_stopped":
        t_contact = 3.7 if is_eval else 4.0
        v1_speed = 4.6 if is_eval else 4.2
        lead_x = 4.2 if is_eval else 3.6
        stop_x = lead_x - v1.length_m  # bumper-to-bumper nominal contact
        cam = PinholeCameraSpec(
            position_m=(-14.5, -17.0, 9.2) if is_eval else (-13.0, -15.5, 8.8),
            look_at_m=(0.5, 1.6, 0.0),
            fov_horizontal_deg=52.0 if is_eval else 50.0,
        )

        def state_fn(t: float) -> list[VehicleState]:
            if t < t_contact:
                h = t - t_contact
                x1 = stop_x + h * v1_speed
                s1 = _make_state(v1, x1, 1.6, 0.0, v1_speed, 0.0, 0.0, 0.0)
            else:
                s1 = _make_state(v1, stop_x, 1.6, 0.0, 0.0, 0.0, 0.0, 0.0)
            s2 = _make_state(v2, lead_x, 1.6, 0.0, 0.0, 0.0, 0.0, 0.0)
            return [s1, s2]

        return ScenarioSpec(
            scenario_id=scenario_id,
            split=split,
            seed=seed,
            title="Rear-End Approach to Stopped Lead Vehicle",
            description="Multi-lane arterial CCTV; following vehicle approaches a stationary lead vehicle in the same lane.",
            fps=fps,
            duration_s=duration_s,
            contact_time_s=t_contact,
            camera=cam,
            road=_corridor_road(),
            vehicles=vehicles,
            default_degradation=DegradationConfig(profile_name="clean"),
            state_fn=state_fn,
        )

    if scenario_id == "03_lane_change_sideswipe":
        t_contact = 4.1 if is_eval else 4.0
        vx1 = 4.5 if is_eval else 4.2
        vx2 = 3.2 if is_eval else 3.0
        vy1_lat = -0.62 if is_eval else -0.55
        cam = PinholeCameraSpec(
            position_m=(-15.0, -17.5, 9.6) if is_eval else (-14.0, -16.0, 9.0),
            look_at_m=(-2.0, 2.2, 0.0),
            fov_horizontal_deg=54.0 if is_eval else 52.0,
        )

        def state_fn(t: float) -> list[VehicleState]:
            if t < t_contact:
                h = t - t_contact
                x1 = 1.0 + h * vx1
                y1 = 3.55 + h * vy1_lat
                yaw1 = math.atan2(vy1_lat, vx1)
                x2 = 1.0 + h * vx2
                y2 = 1.6
                return [
                    _make_state(v1, x1, y1, yaw1, vx1, vy1_lat, 0.0, 0.0),
                    _make_state(v2, x2, y2, 0.0, vx2, 0.0, 0.0, 0.0),
                ]
            return [
                _make_state(v1, 1.0, 3.55, 0.0, 0.0, 0.0, 0.0, 0.0),
                _make_state(v2, 1.0, 1.6, 0.0, 0.0, 0.0, 0.0, 0.0),
            ]

        return ScenarioSpec(
            scenario_id=scenario_id,
            split=split,
            seed=seed,
            title="Oblique Lane-Change Convergence (Sideswipe)",
            description="Corridor CCTV; vehicle 1 drifts laterally across a lane boundary into vehicle 2's adjacent lane.",
            fps=fps,
            duration_s=duration_s,
            contact_time_s=t_contact,
            camera=cam,
            road=_corridor_road(),
            vehicles=vehicles,
            default_degradation=DegradationConfig(profile_name="clean"),
            state_fn=state_fn,
        )

    if scenario_id == "04_emergency_braking_near_miss":
        t_stop = 4.2 if is_eval else 4.0
        decel = 1.9 if is_eval else 1.7  # m/s^2 constant braking deceleration
        x_stop = -2.2 if is_eval else -2.5
        lead_x = 4.2 if is_eval else 3.8
        cam = PinholeCameraSpec(
            position_m=(-15.5, -16.5, 9.4) if is_eval else (-14.5, -15.5, 9.0),
            look_at_m=(-1.0, 1.6, 0.0),
            fov_horizontal_deg=53.0 if is_eval else 51.0,
        )

        def state_fn(t: float) -> list[VehicleState]:
            if t < t_stop:
                h = t - t_stop  # negative
                x1 = x_stop - 0.5 * decel * h * h
                vx1 = -decel * h  # positive, decreases linearly to 0 at t_stop
                ax1 = -decel
                s1 = _make_state(v1, x1, 1.6, 0.0, vx1, 0.0, ax1, 0.0)
            else:
                s1 = _make_state(v1, x_stop, 1.6, 0.0, 0.0, 0.0, 0.0, 0.0)
            s2 = _make_state(v2, lead_x, 1.6, 0.0, 0.0, 0.0, 0.0, 0.0)
            return [s1, s2]

        return ScenarioSpec(
            scenario_id=scenario_id,
            split=split,
            seed=seed,
            title="Constant-Deceleration Emergency Braking (Near-Miss)",
            description="Straight arterial CCTV; vehicle 1 brakes under constant deceleration and stops short of vehicle 2 with no contact.",
            fps=fps,
            duration_s=duration_s,
            contact_time_s=None,
            camera=cam,
            road=_corridor_road(),
            vehicles=vehicles,
            default_degradation=DegradationConfig(profile_name="clean"),
            state_fn=state_fn,
        )

    if scenario_id == "05_occluded_crosswalk_approach":
        t_contact = 3.9 if is_eval else 4.0
        v1_speed = 5.1 if is_eval else 4.8
        v2_speed = 4.1 if is_eval else 3.9
        cam = PinholeCameraSpec(
            position_m=(-15.8, -17.2, 9.6) if is_eval else (-15.0, -16.5, 9.3),
            look_at_m=(0.5, 1.2, 0.0),
            fov_horizontal_deg=53.0 if is_eval else 52.0,
        )
        occluders = (
            ForegroundOccluder3D(
                kind="tree",
                x_m=-8.2 if is_eval else -7.8,
                y_m=-7.2 if is_eval else -7.0,
                z_base_m=0.0,
                height_m=6.4,
                radius_m=2.4,
            ),
            ForegroundOccluder3D(
                kind="gantry_pillar",
                x_m=-2.6,
                y_m=-7.4,
                z_base_m=0.0,
                height_m=5.4,
                radius_m=0.22,
            ),
        )

        def state_fn(t: float) -> list[VehicleState]:
            if t < t_contact:
                h = t - t_contact
                x1 = 1.6 - 3.18 + h * v1_speed
                y2 = 1.6 - 3.18 + h * v2_speed
                return [
                    _make_state(v1, x1, 1.6, 0.0, v1_speed, 0.0, 0.0, 0.0),
                    _make_state(v2, 1.6, y2, math.pi / 2.0, 0.0, v2_speed, 0.0, 0.0),
                ]
            return [
                _make_state(v1, 1.6 - 3.18, 1.6, 0.0, 0.0, 0.0, 0.0, 0.0),
                _make_state(v2, 1.6, 1.6 - 3.18, math.pi / 2.0, 0.0, 0.0, 0.0, 0.0),
            ]

        return ScenarioSpec(
            scenario_id=scenario_id,
            split=split,
            seed=seed,
            title="Occluded Intersection Approach (Roadside Tree & Pillar)",
            description="Elevated CCTV with 3D foreground roadside tree and gantry pillar temporarily occluding the eastbound vehicle.",
            fps=fps,
            duration_s=duration_s,
            contact_time_s=t_contact,
            camera=cam,
            road=_intersection_road(occluders=occluders),
            vehicles=vehicles,
            default_degradation=DegradationConfig(
                profile_name="clean",
                occlusion_enabled=True,
            ),
            state_fn=state_fn,
        )

    # 06_low_light_night_intersection
    t_contact = 3.85 if is_eval else 4.0
    v1_speed = 4.9 if is_eval else 4.6
    v2_speed = 4.2 if is_eval else 3.8
    cam = PinholeCameraSpec(
        position_m=(-16.0, -17.5, 9.8) if is_eval else (-15.0, -16.5, 9.4),
        look_at_m=(1.2, 1.2, 0.0),
        fov_horizontal_deg=54.0 if is_eval else 52.0,
    )

    def state_fn(t: float) -> list[VehicleState]:
        if t < t_contact:
            h = t - t_contact
            x1 = 1.6 - 3.18 + h * v1_speed
            y2 = 1.6 - 3.18 + h * v2_speed
            return [
                _make_state(v1, x1, 1.6, 0.0, v1_speed, 0.0, 0.0, 0.0),
                _make_state(v2, 1.6, y2, math.pi / 2.0, 0.0, v2_speed, 0.0, 0.0),
            ]
        return [
            _make_state(v1, 1.6 - 3.18, 1.6, 0.0, 0.0, 0.0, 0.0, 0.0),
            _make_state(v2, 1.6, 1.6 - 3.18, math.pi / 2.0, 0.0, 0.0, 0.0, 0.0),
        ]

    return ScenarioSpec(
        scenario_id=scenario_id,
        split=split,
        seed=seed,
        title="Low-Light Dusk/Night Intersection",
        description="Reduced-luminance CCTV intersection with headlight beams, elevated sensor noise and oblique perspective.",
        fps=fps,
        duration_s=duration_s,
        contact_time_s=t_contact,
        camera=cam,
        road=_intersection_road(),
        vehicles=vehicles,
        default_degradation=DegradationConfig(
            profile_name="low_light_noisy",
            crf=26,
            x264_preset="fast",
            blur_sigma_px=0.4,
            noise_sigma=6.0,
            brightness_scale=0.46,
            darkness_gamma=1.18,
        ),
        state_fn=state_fn,
    )
