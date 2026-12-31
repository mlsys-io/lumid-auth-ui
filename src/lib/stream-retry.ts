// The runs stream (/me/runs/stream) reconnects with backoff; the timing is here so it can be tested in node.

/** How long to wait before reconnecting the runs stream after `failures` failed tries in a row: 2 s, 4 s, 8 s …
 *  up to a minute, with up to a fifth more at random so many tabs don't knock at once. A dropped network
 *  (ERR_NETWORK_CHANGED, 12 in one onboarding pass) reconnects in seconds; a stream that keeps failing backs off
 *  instead of retrying every 5 s forever. */
export function streamRetryDelayMs(failures: number, rand = Math.random()): number {
  const base = Math.min(60_000, 2000 * 2 ** Math.max(0, Math.min(failures, 10)));
  return Math.round(base * (1 + 0.2 * Math.max(0, Math.min(1, rand))));
}
/** A stream that stayed open this long counted as healthy: the next drop starts the backoff over. */
export const STREAM_HEALTHY_MS = 30_000;
