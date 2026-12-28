import { z } from "zod";

const n = z.number().finite();
const pair = z.tuple([n, n]);
const line = z.object({ p1: pair, p2: pair });
const lines = z.tuple([line, line]);
const refs = z.array(z.tuple([n, n, n, n])).max(24);
const intrinsics = z.object({
  fx: n,
  fy: n,
  cx: n,
  cy: n,
  width: n,
  height: n,
});
const lens = {
  intrinsics: intrinsics.optional(),
  distortion: z
    .object({ k1: n, k2: n, p1: n, p2: n, k3: n.optional() })
    .optional(),
};
const checkPoints = refs.optional();
export const cameraConfigSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("pixel") }),
  z.object({
    mode: z.literal("surveyed_plane"),
    points: refs,
    checkPoints,
    options: z.object({
      ...lens,
      robust: z.boolean(),
      inlierThresholdPx: n.positive(),
      imageSize: pair,
    }),
  }),
  z.object({
    mode: z.literal("assisted_line"),
    ...lens,
    checkPoints,
    imageSize: pair,
    longitudinalPair: lines,
    transversePair: lines,
    widthM: n.positive(),
    lengthM: n.positive(),
  }),
  z.object({
    mode: z.literal("known_camera"),
    ...lens,
    intrinsics,
    checkPoints,
    mounting: z.object({
      heightM: n,
      pitchDeg: n,
      yawDeg: n,
      rollDeg: n.optional(),
      positionXY: pair.optional(),
    }),
  }),
]);
