import initSqlJs from 'sql.js';
import fs from 'fs';
import path from 'path';

const dbPath = process.env.DATABASE_URL || './data/signals.db';
const dbDir = path.dirname(dbPath);
fs.mkdirSync(dbDir, { recursive: true });

let db = null;
let SQL = null;

let initPromise = initSqlJs().then(sql => {
  SQL = sql;
  if (fs.existsSync(dbPath)) {
    const buffer = fs.readFileSync(dbPath);
    db = new SQL.Database(buffer);
  } else {
    db = new SQL.Database();
  }

  db.run(`
    CREATE TABLE IF NOT EXISTS signals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      type TEXT NOT NULL,
      payload TEXT NOT NULL,
      idempotency_key TEXT UNIQUE,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_user_created ON signals(user_id, created_at);
  `);

  saveDatabase();
});

function saveDatabase() {
  if (db) {
    const data = db.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(dbPath, buffer);
  }
}

function maybeFail() {
  const rate = Number(process.env.DB_FAIL_RATE || 0);
  if (rate > 0 && Math.random() < rate) {
    const err = new Error('simulated_db_failure');
    err.code = 'SQLITE_BUSY';
    throw err;
  }
}

async function ensureReady() {
  await initPromise;
}

export async function insertSignal(userId, type, payload, idemKey, nowMs) {
  await ensureReady();
  maybeFail();

  try {
    db.run(
      'INSERT INTO signals (user_id, type, payload, idempotency_key, created_at) VALUES (?,?,?,?,?)',
      [userId, type, String(payload), idemKey || null, nowMs]
    );
    saveDatabase();

    // Return the inserted row info
    const result = db.exec('SELECT last_insert_rowid() as id');
    const id = result.length > 0 ? result[0].values[0][0] : null;
    return { lastInsertRowid: id };
  } catch (err) {
    if (err.message.includes('UNIQUE')) {
      err.code = 'SQLITE_CONSTRAINT_UNIQUE';
    }
    throw err;
  }
}

export async function getByIdemKey(idemKey) {
  await ensureReady();
  maybeFail();

  const result = db.exec(
    'SELECT id, user_id as userId, type, payload, idempotency_key as idempotencyKey, created_at as createdAt FROM signals WHERE idempotency_key = ?',
    [idemKey]
  );

  if (result.length === 0) return null;

  const columns = result[0].columns;
  const values = result[0].values[0];
  const row = {};
  columns.forEach((col, i) => {
    row[col] = values[i];
  });

  return row;
}

export async function listSignals(userId, limit) {
  await ensureReady();
  maybeFail();

  const result = db.exec(
    'SELECT id, user_id as userId, type, payload, idempotency_key as idempotencyKey, created_at as createdAt FROM signals WHERE user_id = ? ORDER BY created_at DESC LIMIT ?',
    [userId, limit]
  );

  if (result.length === 0) return [];

  const columns = result[0].columns;
  const rows = [];
  result[0].values.forEach(values => {
    const row = {};
    columns.forEach((col, i) => {
      row[col] = values[i];
    });
    rows.push(row);
  });

  return rows;
}
