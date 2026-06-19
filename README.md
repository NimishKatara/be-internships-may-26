# Signals Service

A production-ready Node.js + Fastify service for handling signals with rate limiting and idempotency.

## Features
- **Rate Limiting**: Per-userId sliding window (5 req/min configurable)
- **Idempotency**: DB-level UNIQUE constraint prevents duplicates
- **Resilience**: Exponential backoff with jitter for transient failures
- **Indexes**: Optimized queries on user_id and created_at

## API
- `POST /v1/signals` - Create signal
  - Body: `{ userId, type, payload }`
  - Headers: `X-API-Key`, `Idempotency-Key` (optional)
- `GET /v1/signals?userId=...&limit=...` - List signals
- `GET /healthz` - Health check

## Setup
```bash
npm install
API_KEY=your-key npm run dev
npm test
```

## Config
- `API_KEY`: Auth token (required)
- `PORT`: Server port (default 8080)
- `RATE_LIMIT_PER_MIN`: Rate limit (default 5)
- `DB_FAIL_RATE`: Simulate DB failures for testing (0-1)
- `DATABASE_URL`: DB file path (default ./data/signals.db)

## Architecture
See [SCALE.md](./SCALE.md) for 10k RPS scaling strategies.
