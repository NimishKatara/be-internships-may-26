const RATE = Number(process.env.RATE_LIMIT_PER_MIN || 5);
const WINDOW_MS = 60_000;
const buckets = new Map();

export function checkAndConsume(userId, nowMs = Date.now()) {
  const wStart = nowMs - WINDOW_MS;
  let ent = buckets.get(userId);

  if (!ent || ent.windowStart < wStart) {
    ent = {
      windowStart: nowMs,
      count: 0,
      timestamps: []
    };
  }

  ent.timestamps = ent.timestamps.filter(ts => ts > wStart);
  const canConsume = ent.timestamps.length < RATE;
  if (canConsume) {
    ent.timestamps.push(nowMs);
    ent.count = ent.timestamps.length;
  }

  buckets.set(userId, ent);

  const ok = canConsume;
  const resetMs = ent.windowStart + WINDOW_MS;
  const remaining = Math.max(RATE - ent.count, 0);

  return { ok, remaining, resetMs };
}
