// Durable Objects that hold the gate's state. Every check-and-count runs as
// one synchronous SQL block with no `await`, so two concurrent requests can't
// both read the same value and both pass (docs/app-gate.md, review finding 2).
import { DurableObject } from 'cloudflare:workers';

export type Reservation =
  | { ok: true; slot: number; left: number }
  | { ok: false; reason: 'replay' }
  | { ok: false; reason: 'limit'; retryAt: number };

/** One per App Attest key: its public key, assertion counter, and recent parses. */
export class DeviceGate extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS device (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          public_key BLOB NOT NULL,
          receipt BLOB NOT NULL,
          counter INTEGER NOT NULL,
          registered_at INTEGER NOT NULL,
          risk_metric INTEGER
        );
        CREATE TABLE IF NOT EXISTS parses (at INTEGER NOT NULL);
      `);
      // Keys registered before the fraud check have no risk_metric column.
      const columns = this.ctx.storage.sql.exec<{ name: string }>('PRAGMA table_info(device)').toArray();
      if (!columns.some((c) => c.name === 'risk_metric')) {
        this.ctx.storage.sql.exec('ALTER TABLE device ADD COLUMN risk_metric INTEGER');
      }
    });
  }

  /**
   * Store the attested key. False when this key already registered. The
   * receipt is the latest from Apple (exchanged when the fraud check ran),
   * kept for a later re-check; `riskMetric` is null when the check couldn't run.
   */
  register(publicKey: Uint8Array, receipt: Uint8Array, riskMetric: number | null, now: number): boolean {
    const sql = this.ctx.storage.sql;
    if (sql.exec('SELECT 1 FROM device').toArray().length) return false;
    sql.exec(
      'INSERT INTO device (id, public_key, receipt, counter, registered_at, risk_metric) VALUES (1, ?, ?, 0, ?, ?)',
      publicKey,
      receipt,
      now,
      riskMetric,
    );
    return true;
  }

  isRegistered(): boolean {
    return this.ctx.storage.sql.exec('SELECT 1 FROM device').toArray().length > 0;
  }

  publicKey(): Uint8Array | null {
    const row = this.ctx.storage.sql.exec<{ public_key: ArrayBuffer }>('SELECT public_key FROM device').toArray()[0];
    return row ? new Uint8Array(row.public_key) : null;
  }

  /**
   * Accept a verified assertion's counter and take a parse slot. The counter
   * must rise (else replay); it is stored even when the cap refuses, so the
   * same assertion can't be retried later.
   */
  reserve(counter: number, now: number, windowMs: number, limit: number): Reservation {
    const sql = this.ctx.storage.sql;
    const row = sql.exec<{ counter: number }>('SELECT counter FROM device').toArray()[0];
    if (!row || counter <= row.counter) return { ok: false, reason: 'replay' };
    sql.exec('UPDATE device SET counter = ?', counter);
    sql.exec('DELETE FROM parses WHERE at <= ?', now - windowMs);
    const recent = sql.exec<{ at: number }>('SELECT at FROM parses ORDER BY at').toArray();
    if (recent.length >= limit) return { ok: false, reason: 'limit', retryAt: recent[0]!.at + windowMs };
    sql.exec('INSERT INTO parses (at) VALUES (?)', now);
    return { ok: true, slot: now, left: limit - recent.length - 1 };
  }

  /** Give a slot back when the global cap refused after this one passed. */
  release(slot: number): void {
    this.ctx.storage.sql.exec('DELETE FROM parses WHERE rowid = (SELECT rowid FROM parses WHERE at = ? LIMIT 1)', slot);
  }
}

/** One instance ("global"): daily totals across every device, by UTC date. */
export class GlobalGate extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS parses (
          day TEXT PRIMARY KEY,
          n INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS attests (
          day TEXT NOT NULL,
          key_id TEXT NOT NULL,
          PRIMARY KEY (day, key_id)
        );
      `);
    });
  }

  /**
   * Count one new install for `day` if under `limit`. Counted per key, so many
   * concurrent copies of one attestation take one place, not many.
   */
  reserveAttest(keyId: string, day: string, limit: number): boolean {
    const sql = this.ctx.storage.sql;
    sql.exec('DELETE FROM attests WHERE day < ?', previousDay(day));
    if (sql.exec('SELECT 1 FROM attests WHERE day = ? AND key_id = ?', day, keyId).toArray().length) return true;
    const n = sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM attests WHERE day = ?', day).one().n;
    if (n >= limit) return false;
    sql.exec('INSERT INTO attests (day, key_id) VALUES (?, ?)', day, keyId);
    return true;
  }

  /** Count one parse for `day` if under `limit`. */
  reserveParse(day: string, limit: number): boolean {
    const sql = this.ctx.storage.sql;
    sql.exec('DELETE FROM parses WHERE day < ?', previousDay(day));
    const n = sql.exec<{ n: number }>('SELECT n FROM parses WHERE day = ?', day).toArray()[0]?.n ?? 0;
    if (n >= limit) return false;
    sql.exec('INSERT INTO parses (day, n) VALUES (?, 1) ON CONFLICT (day) DO UPDATE SET n = n + 1', day);
    return true;
  }
}

function previousDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}
