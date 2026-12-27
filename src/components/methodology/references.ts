export interface VerifiedReference {
  readonly id: string;
  readonly authors: string;
  readonly year: number;
  readonly title: string;
  readonly venue: string;
  readonly identifier: string;
  readonly url: string;
  readonly relevance: string;
}

export interface AuthorProfile {
  readonly name: string;
  readonly role: string;
  readonly institution: string;
  readonly summary: string;
}

export const AUTHOR_AFFILIATION: AuthorProfile = {
  name: "Alireza Taheri",
  role: "M.Sc. Student in Artificial Intelligence",
  institution: "Shahrood University of Technology",
  summary:
    "Alireza Taheri · M.Sc. Student in Artificial Intelligence, Shahrood University of Technology. With a background in psychology, machine learning and applied AI, Alireza studies computer vision, spatial reconstruction, simulation, uncertainty and human factors in transportation safety.",
};

export const VERIFIED_REFERENCES: readonly VerifiedReference[] = [
  {
    id: "hartley-1997",
    authors: "R. I. Hartley",
    year: 1997,
    title: "In Defense of the Eight-Point Algorithm",
    venue: "IEEE Transactions on Pattern Analysis and Machine Intelligence, 19(6), 580–593",
    identifier: "DOI: 10.1109/34.601246",
    url: "https://doi.org/10.1109/34.601246",
    relevance:
      "Isotropic coordinate translation and scaling to mean radius √2 prior to linear projective estimation.",
  },
  {
    id: "hartley-zisserman-2004",
    authors: "R. Hartley and A. Zisserman",
    year: 2004,
    title: "Multiple View Geometry in Computer Vision (2nd ed.)",
    venue: "Cambridge University Press",
    identifier: "DOI: 10.1017/CBO9780511811685",
    url: "https://doi.org/10.1017/CBO9780511811685",
    relevance:
      "Normalized Direct Linear Transform (DLT) planar homography estimation via singular value decomposition and reprojection residuals.",
  },
  {
    id: "ge-2021-yolox",
    authors: "Z. Ge, S. Liu, F. Wang, Z. Li, and J. Sun",
    year: 2021,
    title: "YOLOX: Exceeding YOLO Series in 2021",
    venue: "arXiv preprint arXiv:2107.08430",
    identifier: "arXiv:2107.08430",
    url: "https://arxiv.org/abs/2107.08430",
    relevance:
      "Anchor-free object detector architecture bundled as YOLOX-Nano 0.1.1rc0 in WASM CPU inference.",
  },
  {
    id: "kuhn-1955",
    authors: "H. W. Kuhn",
    year: 1955,
    title: "The Hungarian Method for the Assignment Problem",
    venue: "Naval Research Logistics Quarterly, 2(1–2), 83–97",
    identifier: "DOI: 10.1002/nav.3800020109",
    url: "https://doi.org/10.1002/nav.3800020109",
    relevance:
      "Optimal linear assignment used to associate incoming detections with active vehicle tracks.",
  },
  {
    id: "bewley-2016-sort",
    authors: "A. Bewley, Z. Ge, L. Ott, F. Ramos, and B. Upcroft",
    year: 2016,
    title: "Simple Online and Realtime Tracking",
    venue: "IEEE International Conference on Image Processing (ICIP), 3464–3468",
    identifier: "DOI: 10.1109/ICIP.2016.7533003",
    url: "https://doi.org/10.1109/ICIP.2016.7533003",
    relevance:
      "Baseline paradigm combining motion prediction, bounding-box IoU gating, and Hungarian matching.",
  },
  {
    id: "jcgm-101-2008",
    authors: "Joint Committee for Guides in Metrology (JCGM)",
    year: 2008,
    title:
      "Evaluation of measurement data — Supplement 1 to the Guide to the expression of uncertainty in measurement — Propagation of distributions using a Monte Carlo method",
    venue: "BIPM, JCGM 101:2008",
    identifier: "DOI: 10.59161/JCGM101-2008",
    url: "https://doi.org/10.59161/JCGM101-2008",
    relevance:
      "Metrological basis for propagating input coordinate distributions via Monte Carlo draws and distinguishing random spread from unmodeled systematic bias.",
  },
] as const;
