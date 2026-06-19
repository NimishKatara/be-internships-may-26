# Scaling to 10k RPS

## Current Implementation
- **Idempotency**: UNIQUE constraint on `idempotency_key`, atomic upsert pattern with retry on collision
- **Rate Limiting**: In-memory sliding window per userId, 5 req/min (configurable)
- **DB**: SQL.js with indexes on (user_id, created_at)
- **Retry**: Exponential backoff with jitter for transient failures

## For 10k RPS

### Database
- Add explicit index: `CREATE INDEX idx_idempotency ON signals(idempotency_key)`
- Partition by user_id across instances (shard key)
- Use connection pooling (PgBouncer for PostgreSQL)
- Separate idempotency store with TTL for cleanup

### Rate Limiting (Multi-Instance)
- **Redis option** (recommended): INCR + EXPIRE per userId, atomic
- **DB option**: Leaky bucket via rate_limit_events table with DELETE old + INSERT new
- Alternative: Local cache + sync to DB periodically

### Idempotency (Multi-Instance)
- UNIQUE constraint guarantees only one write wins
- First request INSERTs, concurrent requests get UNIQUE violation, retry SELECT
- Returns same resource for same Idempotency-Key across all instances

### Concurrency Safety
- Retry logic with backoff/jitter prevents thundering herd
- UNIQUE constraint ensures no duplicates under any load
- DB as single source of truth survives instance restarts
- **Pros**: Efficient, works under load
- **Cons**: Complex, potential over-counting in edge cases

**Recommended for this service**: Option A (Redis) or Option B (if keeping SQLite).

---

## Observability (Logs/Metrics/Alerts)

### Key Metrics (Prometheus-style)
```
- signals_received_total{user_id, endpoint}           # Counter
- signals_latency_ms{percentile="p99,p95,p50"}        # Histogram
- rate_limit_exceeded_total{user_id}                   # Counter
- db_errors_total{operation, error_type}              # Counter
- idempotency_cache_hit_rate                           # Gauge
- retry_attempts{operation}                            # Histogram
```

### Logging Strategy
- **INFO**: Request received (userId, idem_key, endpoint)
- **WARN**: Rate limit exceeded, retry attempt
- **ERROR**: DB failure, unrecoverable error with context

### Alerting Rules
- P99 latency > 100ms → Investigate
- Rate limit errors > 10% of traffic → Check attack or burst pattern
- DB error rate > 1% → Page on-call
- Retry exhaustion → Log and alert

---

## Failure Modes & Handling

### Transient DB Failures (Simulated via DB_FAIL_RATE)

**Current Implementation**: Exponential backoff with jitter
```javascript
delay = (100 * 2^i) + random(0, 50)  // i = attempt number
// Attempt 0: 100-150ms
// Attempt 1: 200-250ms
// Attempt 2: 400-450ms
```

**Retry Logic**:
- Max 3 retries on INSERT/SELECT
- Idempotency check on UNIQUE violation (safe to retry)
- Log errors but don't duplicate on retry (use same timestamp)

### DB Connection Pool Exhaustion
- Use connection pooling (if scaling DB)
- Keep-alive connections (SQLite does this by default)
- Circuit breaker: Reject requests if connection wait > 500ms

### Partial Outages
- Return 503 if DB unavailable
- Client should retry with exponential backoff
- Idempotency key ensures no duplicates on retry

---

## 10k RPS Design Sketch

### Architecture Overview
```
┌─────────────┐
│ CDN/LB      │ (nginx or cloud LB)
│ (geo-dist)  │
└──────┬──────┘
       │
   ┌───┴────┬───┬───┬───┐
   │        │   │   │   │
┌──▼──┐ ┌──▼──┐ ... (N instances, auto-scale)
│ App │ │ App │
└──┬──┘ └──┬──┘
   │       │
   └───┬───┘
       │
   ┌───▼────────────┐
   │ Database Tier  │
   │ (PostgreSQL    │
   │  or SQLite     │
   │  + replication)│
   └────────────────┘
       ▲
       │
   ┌───┴────────────┐
   │ Redis (opt)    │  Rate limit cache
   │ 16 nodes, 64GB │  (1-2 ms latency)
   └────────────────┘
```

### Load Distribution (10k RPS)
- **Per instance**: ~100 RPS (assuming 100 app servers)
- **DB throughput**: SQLite single-file → ~1k RPS max → **Upgrade to PostgreSQL**
- **Connection pool**: 20 connections per app instance
- **Memory per app**: ~50MB (Node.js heap + in-memory rate limit cache)

### Scaling Path
1. **0-1k RPS** (today): Single SQLite file, in-memory rate limit
2. **1k-5k RPS**: PostgreSQL with master-replica, Redis for rate limit
3. **5k-10k RPS**: Sharded PostgreSQL (by user_id), global Redis, 50-100 app instances
4. **10k+ RPS**: Add Kafka queue for async signal processing, separate analytics pipeline

### Infrastructure Cost Estimate (10k RPS)
```
App servers (50-100 x t3.small):           $2k/mo
PostgreSQL (db.r5.2xlarge):                $3k/mo
Redis cluster (16 nodes):                  $1.5k/mo
CDN/Load balancer:                         $1k/mo
Monitoring (DataDog/Prometheus):           $1k/mo
─────────────────────────────────────────
Total:                                     ~$8.5k/mo
```

---

## Concurrency Safety Summary

| Component | Mechanism | Handles 10k RPS? |
|-----------|-----------|-------------------|
| **Idempotency** | DB UNIQUE + retry | ✅ Yes, fully atomic |
| **Rate Limit** | In-memory only | ❌ No, per-instance only |
| **Retry Logic** | Exponential backoff | ✅ Yes, idempotency safe |
| **DB** | SQLite (current) | ❌ No, bottleneck at ~1k RPS |

**To reach 10k RPS**: Upgrade DB to PostgreSQL + switch rate limit to Redis.

---

## Implementation Checklist

- [x] Atomic idempotency (DB UNIQUE constraint)
- [x] Retry logic with backoff
- [x] Rate limit sliding window (single instance)
- [ ] PostgreSQL support (add driver)
- [ ] Redis rate limit (optional advanced)
- [ ] Distributed tracing (optional)
- [ ] Load testing (autocannon / k6)
- [ ] Horizontal scaling (docker + orchestration)
