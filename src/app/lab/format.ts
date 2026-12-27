export const fmt = (n: number) => (Number.isFinite(n) ? n.toFixed(2) : "—");

export const DEMO_STAGES = [
  "Source footage",
  "Track identities",
  "Road grid",
  "Spatial reconstruction",
  "Closest approach",
  "Orbit the scene",
  "Speed uncertainty",
  "Reaction delay",
  "Compare simulation",
  "Synthetic error",
  "Limitations",
  "Import footage",
] as const;
