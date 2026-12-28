export type BrandRouteKey =
  | ""
  | "examples"
  | "validation"
  | "methodology"
  | "research"
  | "about"
  | "workspace"
  | "demo"
  | "documentation"
  | "privacy";

export interface BrandNavItem {
  label: string;
  route: BrandRouteKey;
  href: string;
}

export const BRAND_NAV_ITEMS: readonly BrandNavItem[] = [
  { label: "Overview", route: "", href: "/" },
  { label: "Examples", route: "examples", href: "/examples" },
  { label: "Validation", route: "validation", href: "/validation" },
  { label: "Methodology", route: "methodology", href: "/methodology" },
  { label: "Research", route: "research", href: "/research" },
  { label: "About", route: "about", href: "/about" },
] as const;

export const RESEARCHER_PROFILE = {
  name: "Alireza Taheri",
  role: "M.Sc. Student in Artificial Intelligence",
  institution: "Shahrood University of Technology",
  summary:
    "Alireza Taheri · M.Sc. Student in Artificial Intelligence, Shahrood University of Technology. With a background in psychology, machine learning and applied AI, Alireza studies computer vision, spatial reconstruction, simulation, uncertainty and human factors in transportation safety.",
  tagline: "Reconstruct the moment. Understand the impact.",
} as const;
