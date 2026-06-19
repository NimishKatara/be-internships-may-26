import { insertSignal, getByIdemKey, listSignals } from './db.js';
import { checkAndConsume } from './rateLimit.js';

async function retry(fn, retries = 3) {
  let lastErr;

  for (let i = 0; i < retries; i++) {
    try {
      return fn();
    } catch (err) {
      lastErr = err;

      if (i === retries - 1) {
        throw err;
      }

      const delay =
        (100 * Math.pow(2, i)) +
        Math.floor(Math.random() * 50);

      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }

  throw lastErr;
}

function nowMs(){ return Date.now(); }

export async function postSignal(req, reply) {
  const idem = req.headers['idempotency-key'] || null;
  const { userId, type, payload } = req.body || {};
  if (!userId || !type || typeof payload === 'undefined') {
    return reply.code(400).send({ error: 'invalid_body' });
  }

  const { ok, remaining, resetMs } = checkAndConsume(userId, nowMs());
  if (!ok) return reply.code(429).send({ error: 'rate_limited', remaining, resetMs });

  if (idem) {
    try {
      const existing = await retry(() => getByIdemKey(idem));

      if (existing) {
        return reply.code(200).send(existing);
      }
    } catch (e) {
      req.log.error({ err: e, ctx: 'getByIdemKey' });
    }
  }

  try {
    const t = nowMs();

    try {
      const info = await retry(() =>
        insertSignal(userId, type, payload, idem, t)
      );

      return reply.code(201).send({
        id: info.lastInsertRowid,
        userId,
        type,
        payload: String(payload),
        idempotencyKey: idem,
        createdAt: t
      });
    } catch (err) {
      if (
        idem &&
        (
          err.code === 'SQLITE_CONSTRAINT_UNIQUE' ||
          String(err.message).includes('UNIQUE')
        )
      ) {
        const existing = await retry(() => getByIdemKey(idem));

        if (existing) {
          return reply.code(200).send(existing);
        }
      }

      throw err;
    }
  } catch (err) {
    req.log.error({ err, ctx: 'postSignal' });
    return reply.code(503).send({ error: 'internal_error' });
  }
}

export async function getSignals(req, reply) {
  const { userId, limit = 20 } = req.query || {};
  if (!userId) return reply.code(400).send({ error: 'missing_userId' });
  const lim = Math.min(Number(limit) || 20, 100);
  try {
    const rows = listSignals(userId, lim);
    return { items: rows };
  } catch (e) {
    req.log.error({ err: e, ctx: 'listSignals' });
    return reply.code(503).send({ error: 'db_unavailable' });
  }
}
