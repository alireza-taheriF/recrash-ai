# Asset Licenses and Rights Registry

Machine-verifiable rights and privacy records are maintained in `research/datasets/rights/registry.json` and audited via `python3 research/generate.py --split none --check-rights`.

## Published Repository Assets (`publication_allowed: true`)

| Asset ID | Location | License | Rights Owner | PII Status | Notes |
|---|---|---|---|---|---|
| `recrash-synth-v2-dev` | `research/datasets/dev/` | ISC | ReCrash AI contributors | `none` | Original perspective 3D synthetic clips (seeds 1000–1005) and separated truth. |
| `recrash-synth-v2-eval` | `research/datasets/eval/` | ISC | ReCrash AI contributors | `none` | Original held-out perspective 3D synthetic clips (seeds 2000–2005) and separated truth. |
| `recrash-geometry-fixture-v1` | `research/datasets/geometry_fixture/` | ISC | ReCrash AI contributors | `none` | Pure analytic geometry-only calibration and kinematic fixture. |
| `recrash-legacy-public-dev-clips` | `public/0.mp4`–`public/5.mp4` | ISC | ReCrash AI contributors | `none` | Legacy affine 6-clip development fixture kept for regression compatibility. |
| `onnxruntime-web` | `public/ort*` | MIT | Microsoft Corporation | `none` | Unmodified copy from locked npm distribution (`public/LICENSE-ORT`). |
| `yolox-nano-onnx` | `public/nano.onnx` | Apache-2.0 | Megvii BaseDetection | `none` | From [official YOLOX 0.1.1rc0 release](https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_nano.onnx) (`public/LICENSE-YOLOX`). No separate weight-specific license file was published upstream; re-verify terms before commercial redistribution. |

## Real Datasets Audited as Local-Import Only (`publication_allowed: false`)

No real traffic video, street imagery, or incident footage is committed or redistributed in this repository. Each audited dataset below requires local user acquisition and local import only:

- **Cityscapes** (`Cityscapes-NonCommercial-Custom`): License section 4.2 prohibits third-party redistribution; contains real street scenes.
- **BDD100K** (`BDD100K-Custom-BSD-Like`): Real dashcam imagery contains identifiable pedestrians and license plates.
- **KITTI Tracking** (`CC-BY-NC-SA-3.0`): Non-commercial share-alike terms and unblurred street imagery.
- **nuScenes** (`CC-BY-NC-SA-4.0-nuScenes-Terms`): Requires direct acceptance of nuScenes terms of use and prohibits third-party mirroring.
- **UA-DETRAC** (`UA-DETRAC-Academic-NonCommercial`): Roadside CCTV footage restricted to academic/non-commercial use without redistribution clearance.
- **CADP / DoTA YouTube crash corpora** (`ThirdParty-YouTube-Copyright`): Copyrighted third-party crash videos with sensitive incident imagery and PII.
- **Ultralytics `bus.jpg`** (`AGPL-3.0-Ultralytics-Asset`): Contains identifiable people under AGPL-3.0 upstream repository terms; never commit screenshots or derived clips.

## Publication Gate

Any new asset or dataset added for publication must pass `validate_rights_registry()` in `research/synthetic-generator/rights.py`, requiring non-empty `license_id`, `rights_owner`, `license_source`, `verified_date`, `redistribution_restricted: false`, and `pii_status` in `{"none", "anonymized_verified"}`.
