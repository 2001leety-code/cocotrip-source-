/**
 * Which part of film A a phone shows, by film time (operator's film, 15 s, not re-edited).
 * `x` reads like `object-position`: 0 = left edge of the film, 1 = right edge.
 * The moon (8–12 s) sits far left, the other scenes work best near the middle.
 */
const STOPS: readonly (readonly [second: number, x: number])[] = [
  [0, 0.45], [7.4, 0.62], [10.8, 0.2], [12, 0.2], [15, 0.42],
];

export function phoneCropAt(second: number): number {
  const next = STOPS.findIndex(([at]) => at > second);
  if (next < 1) return STOPS[STOPS.length - 1][1]; // past the last stop
  const [t0, x0] = STOPS[next - 1];
  const [t1, x1] = STOPS[next];
  const k = (second - t0) / (t1 - t0);
  return x0 + (x1 - x0) * k * k * (3 - 2 * k); // ease in and out
}
