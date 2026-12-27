import { expect, it } from "vitest";
import { track } from "../src/core/tracking";
const box = (x: number, t: number, id = 0, label = "car") => ({
  x,
  y: 5,
  t,
  id,
  label,
  w: 20,
  h: 10,
});
it("keeps crossing trajectories with reversed detection order", () => {
  const rows = [box(0, 0, 1), box(30, 0, 2), box(10, 0.1, 1), box(20, 0.1, 2)];
  const batch = [box(10, 0.2), box(20, 0.2)];
  track(rows, batch, 0.2);
  expect(batch.map((b) => b.id)).toEqual([2, 1]);
});
it("solves the whole frame when a greedy choice would starve a track", () => {
  const batch = [box(9, 0.1), box(-5, 0.1)];
  track([box(0, 0, 1), box(20, 0, 2)], batch, 0.1);
  expect(batch.map((b) => b.id)).toEqual([2, 1]);
});
it("recovers after a missed sample without inserting predictions", () => {
  const rows = [box(0, 0, 4), box(6, 0.12, 4)];
  const before = structuredClone(rows);
  track(rows, [], 0.2);
  const batch = [box(27, 0.54)];
  track(rows, batch, 0.54);
  expect(batch[0].id).toBe(4);
  expect(rows).toEqual(before);
});
it("expires stale IDs and gates class and distance", () => {
  const rows = [box(0, 0, 3), box(60, 0.7, 5), box(110, 0.7, 6)];
  const batch = [box(0, 0.8), box(60, 0.8, 0, "bus"), box(170, 0.8)];
  track(rows, batch, 0.8);
  expect(batch.map((b) => b.id)).toEqual([7, 8, 9]);
});
it("allocates each existing ID at most once", () => {
  const batch = [box(8, 0.1), box(9, 0.1), box(10, 0.1)];
  track([box(10, 0, 4)], batch, 0.1);
  expect(batch.map((b) => b.id)).toEqual([5, 6, 4]);
});
