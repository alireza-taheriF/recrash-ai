"""Generate the two-page ReCrash AI independent research proposal PDF."""

from pathlib import Path
from reportlab.lib.pagesizes import letter
from reportlab.lib.utils import simpleSplit
from reportlab.pdfgen.canvas import Canvas

OUTPUT_PATH = Path("docs/Proposal.pdf")

PAGES = [
    {
        "number": "01",
        "title": "What can one camera recover?",
        "sections": [
            (
                "Motivation",
                "A roadside camera can record a near miss without supplying depth, lens parameters, "
                "or survey scale. Researchers need to know when monocular footage supports metric "
                "measurement and when visually plausible motion is only an illustration. This project "
                "studies how reference layout, localization noise, and occlusion affect road-plane "
                "trajectories from a single stationary view.",
            ),
            (
                "Working instrument",
                "ReCrash AI is a local-first browser prototype that decodes video on-device and runs "
                "YOLOX-Nano on CPU via WASM with motion-predicted Hungarian association (0.6 s track "
                "expiry). A separate painted-target detector processes six encoded development scenes. "
                "Four ground correspondences fit a normalized DLT homography via SVD, reporting "
                "condition ratio and bidirectional fit RMSE while rejecting horizon-straddling geometry "
                "back to pixel space. Users can inspect explicit sample gaps, edit boxes, toggle "
                "derivative windows, and run seeded perturbation quantiles.",
            ),
            (
                "Falsifiable hypothesis",
                "For equal image localization noise, observations extrapolated outside a compact "
                "four-point reference hull will exhibit larger median radial error than observations "
                "inside a distributed reference hull. A secondary question is how often empirical "
                "5-95% speed quantiles from independent pixel noise miss true speed under systematic "
                "tracking or calibration bias.",
            ),
            (
                "Scientific scope & non-claims",
                "Displayed 3D shapes are illustrative rigid proxies and minimum proxy separation does "
                "not prove physical contact. Straight-line braking is strictly counterfactual under "
                "assumed delay and friction (g = 9.81 m/s^2). The prototype never reads synthetic truth "
                "during reconstruction and cannot determine impact force, injury, intent, or fault.",
            ),
        ],
    },
    {
        "number": "02",
        "title": "A controlled evaluation plan",
        "sections": [
            (
                "Verified development evidence",
                "Independent post-hoc evaluation joins reconstructed tracks to standalone truth files "
                "at 10 Hz (122 eligible samples per clip, including off-screen targets) while reporting "
                "matched, missing, and excluded counts separately. On the encoded intersection baseline, "
                "118 matched samples (4 missing) yielded 0.377 m radial MAE and 0.610 m RMSE. Under "
                "partial occlusion, 117 matches (5 missing) gave 0.554 m MAE and 0.806 m RMSE; low-light "
                "gave 114 matches (8 missing), 0.476 m MAE, and 0.550 m RMSE. These are development "
                "results under known affine geometry and do not validate YOLOX or field generalization.",
            ),
            (
                "Proposed study",
                "Freeze preprocessing before generating held-out synthetic scenes with new seeds and "
                "camera poses. Vary resolution, occlusion, sampling rate, and compact vs. distributed "
                "reference layouts independently. Compare manually marked contact points with neural "
                "bounding-box proxies, and evaluate on consented stationary-camera captures with "
                "surveyed ground-control check points where available.",
            ),
            (
                "Evaluation and uncertainty",
                "Report missing observations, identity switches, and excluded rows alongside radial "
                "position error and speed error. Compare empirical 5-95% speed quantiles against actual "
                "coverage as a function of distance from the control hull. Estimate variability across "
                "independent scenes rather than treating adjacent frames as independent trials.",
            ),
            (
                "Expected contribution",
                "Release reproducible evaluation scripts, documented failure modes, and a calibration "
                "sensitivity benchmark. Seek methodological feedback on control-survey design, "
                "independent operational ground truth, and conservative separation geometry.",
            ),
        ],
    },
]


def build_proposal(output_path: Path = OUTPUT_PATH) -> Path:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    canvas = Canvas(str(output_path), pagesize=letter)
    width, height = letter

    for page in PAGES:
        def draw_text(x: float, y: float, text: str, size: int = 11, font: str = "Helvetica", color: str = "#26394e"):
            canvas.setFillColor(color)
            canvas.setFont(font, size)
            canvas.drawString(x, y, text)

        draw_text(
            48,
            height - 50,
            "RECRASH AI   /   INDEPENDENT RESEARCH PROPOSAL",
            10,
            "Helvetica-Bold",
            "#007aa6",
        )
        draw_text(width - 66, height - 50, page["number"], 10, "Helvetica-Bold", "#007aa6")
        draw_text(48, height - 102, page["title"], 26, "Helvetica-Bold", "#122135")
        draw_text(
            48,
            height - 128,
            "Alireza Taheri  |  M.Sc. Student in Artificial Intelligence  |  Shahrood University of Technology",
            10.5,
            "Helvetica",
            "#455668",
        )

        # Subtle accent rule below header
        canvas.setStrokeColor("#ccd6e2")
        canvas.setLineWidth(0.8)
        canvas.line(48, height - 140, width - 48, height - 140)

        y = height - 168
        for heading, body in page["sections"]:
            draw_text(48, y, heading, 13.5, "Helvetica-Bold", "#007aa6")
            y -= 20
            for line in simpleSplit(body, "Helvetica", 10.5, width - 96):
                draw_text(48, y, line, 10.5, "Helvetica", "#26394e")
                y -= 15
            y -= 16

        assert y > 52, f"Page {page['number']} overflowed bottom margin: y={y}"
        canvas.setStrokeColor("#ccd6e2")
        canvas.line(48, 48, width - 48, 48)
        draw_text(
            48,
            32,
            "Research prototype (V1.0). Results require independent verification.",
            9.5,
            "Helvetica",
            "#455668",
        )
        canvas.showPage()

    canvas.save()
    return output_path


if __name__ == "__main__":
    build_proposal()
