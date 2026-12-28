import { expect, it } from "vitest";
import { createCameraScreen } from "../../../src/core/camera/screen";
import { calibrateCamera } from "../../../src/core/camera";
import { refs } from "../../../src/core/math";
import type { DecodedFrame } from "../../../src/core/video/types";

function texture(offset: number) {
  const data = new Uint8ClampedArray(480 * 270 * 4);
  let seed = 3849;
  for (let i = 0; i < 480 * 270; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    for (let j = 0; j < 3; j++) data[(i + offset) * 4 + j] = seed >>> 24;
  }
  return { widthPx: 480, heightPx: 270, data } as DecodedFrame;
}
it("screens actual pixel patches, suppresses jitter and resets on native retry", () => {
  const screen = createCameraScreen();
  const allowed = () =>
    calibrateCamera(
      { mode: "surveyed_plane", points: refs },
      screen.summary().result,
    ).metricEnabled;
  expect(allowed()).toBe(false);
  screen.capture(texture(0), 0, 3)?.([]);
  screen.capture(texture(0), 1, 3)?.([{ x: 45, y: 52, w: 56, h: 65 }]);
  expect(screen.summary().result.maskedForegroundMatches).toBeGreaterThan(0);
  expect(allowed()).toBe(true);
  screen.capture(texture(5), 2, 3)?.([]);
  expect(allowed()).toBe(false);
  screen.capture(texture(0), 0, 2)?.([]);
  expect(screen.summary().pairs).toBe(0);
  screen.capture(texture(0), 1, 2)?.([]);
  expect(allowed()).toBe(true);
});
it("withholds metric support for flat or completely masked frames", () => {
  for (const flat of [false, true]) {
    const screen = createCameraScreen();
    const f = texture(0);
    if (flat) f.data.fill(42);
    screen.capture(f, 0, 2)?.(flat ? [] : [{ x: 0, y: 0, w: 480, h: 270 }]);
    screen.capture(f, 1, 2)?.([]);
    expect(screen.summary().result.metricAllowed).toBe(false);
  }
});
