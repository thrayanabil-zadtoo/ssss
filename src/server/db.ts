import Database from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getCairoNow } from '../shared/money.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'tahweelat.db');
export const db = new Database(DB_PATH);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function ensureColumn(table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      full_name TEXT NOT NULL,
      contact_info TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL,
      is_super_admin INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      must_change_password INTEGER NOT NULL DEFAULT 0,
      account_scope TEXT NOT NULL DEFAULT 'shared_main',
      workspace_id INTEGER NOT NULL DEFAULT 1,
      permissions_json TEXT NOT NULL DEFAULT '[]',
      last_login_cairo TEXT,
      created_at_cairo TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at_ms INTEGER NOT NULL,
      created_at_cairo TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wallets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workspace_id INTEGER NOT NULL DEFAULT 1,
      name TEXT NOT NULL,
      wallet_type TEXT NOT NULL,
      bank_or_network TEXT NOT NULL DEFAULT '',
      owner_name TEXT NOT NULL DEFAULT '',
      account_identifier TEXT NOT NULL DEFAULT '',
      opening_balance_piasters INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at_cairo TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS recipients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workspace_id INTEGER NOT NULL DEFAULT 1,
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      preferred_channel TEXT NOT NULL DEFAULT 'instapay',
      notes TEXT NOT NULL DEFAULT '',
      created_at_cairo TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS incoming_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workspace_id INTEGER NOT NULL DEFAULT 1,
      tx_code TEXT NOT NULL UNIQUE,
      idempotency_key TEXT UNIQUE,
      entry_kind TEXT NOT NULL DEFAULT 'normal',
      reversed_tx_id INTEGER REFERENCES incoming_transactions(id),
      reversal_reason TEXT,
      has_reversal INTEGER NOT NULL DEFAULT 0,
      amount_piasters INTEGER NOT NULL,
      tx_date_cairo TEXT NOT NULL,
      channel TEXT NOT NULL,
      sender_name TEXT NOT NULL DEFAULT '',
      sender_phone TEXT NOT NULL DEFAULT '',
      wallet_id INTEGER NOT NULL REFERENCES wallets(id),
      reference_number TEXT NOT NULL DEFAULT '',
      attachment_data TEXT,
      notes TEXT NOT NULL DEFAULT '',
      profit_method TEXT NOT NULL,
      profit_percent_thousandths INTEGER,
      profit_fixed_piasters INTEGER,
      raw_profit_display TEXT,
      profit_formula_text TEXT,
      profit_piasters INTEGER NOT NULL DEFAULT 0,
      no_profit_reason TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      wallet_balance_before_piasters INTEGER,
      wallet_balance_after_piasters INTEGER,
      cumulative_incoming_before_piasters INTEGER,
      cumulative_incoming_after_piasters INTEGER,
      cumulative_profit_before_piasters INTEGER,
      cumulative_profit_after_piasters INTEGER,
      created_by_user_id INTEGER NOT NULL REFERENCES users(id),
      created_by_username TEXT NOT NULL,
      created_at_cairo TEXT NOT NULL,
      approved_by_user_id INTEGER REFERENCES users(id),
      approved_by_username TEXT,
      approved_at_cairo TEXT
    );

    CREATE TABLE IF NOT EXISTS outgoing_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workspace_id INTEGER NOT NULL DEFAULT 1,
      tx_code TEXT NOT NULL UNIQUE,
      idempotency_key TEXT UNIQUE,
      entry_kind TEXT NOT NULL DEFAULT 'normal',
      reversed_tx_id INTEGER REFERENCES outgoing_transactions(id),
      reversal_reason TEXT,
      has_reversal INTEGER NOT NULL DEFAULT 0,
      amount_piasters INTEGER NOT NULL,
      tx_date_cairo TEXT NOT NULL,
      recipient_name TEXT NOT NULL,
      recipient_phone TEXT NOT NULL DEFAULT '',
      channel TEXT NOT NULL,
      wallet_id INTEGER NOT NULL REFERENCES wallets(id),
      reference_number TEXT NOT NULL DEFAULT '',
      attachment_data TEXT,
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      wallet_balance_before_piasters INTEGER,
      wallet_balance_after_piasters INTEGER,
      total_balance_before_piasters INTEGER,
      total_balance_after_piasters INTEGER,
      cumulative_incoming_at_tx_piasters INTEGER,
      created_by_user_id INTEGER NOT NULL REFERENCES users(id),
      created_by_username TEXT NOT NULL,
      created_at_cairo TEXT NOT NULL,
      approved_by_user_id INTEGER REFERENCES users(id),
      approved_by_username TEXT,
      approved_at_cairo TEXT
    );

    CREATE TABLE IF NOT EXISTS profit_collections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workspace_id INTEGER NOT NULL DEFAULT 1,
      collection_code TEXT NOT NULL UNIQUE,
      idempotency_key TEXT UNIQUE,
      amount_piasters INTEGER NOT NULL,
      wallet_id INTEGER NOT NULL REFERENCES wallets(id),
      collection_method TEXT NOT NULL DEFAULT '',
      reference_number TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      collected_at_cairo TEXT NOT NULL,
      created_by_user_id INTEGER NOT NULL REFERENCES users(id),
      created_by_username TEXT NOT NULL,
      created_at_cairo TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reconciliation_adjustments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workspace_id INTEGER NOT NULL DEFAULT 1,
      adjustment_code TEXT NOT NULL UNIQUE,
      wallet_id INTEGER NOT NULL REFERENCES wallets(id),
      book_balance_at_check_piasters INTEGER NOT NULL,
      actual_balance_piasters INTEGER NOT NULL,
      difference_piasters INTEGER NOT NULL,
      adjustment_piasters INTEGER NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_by_user_id INTEGER NOT NULL REFERENCES users(id),
      created_by_username TEXT NOT NULL,
      created_at_cairo TEXT NOT NULL,
      approved_by_user_id INTEGER REFERENCES users(id),
      approved_by_username TEXT,
      approved_at_cairo TEXT
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workspace_id INTEGER NOT NULL DEFAULT 1,
      user_id INTEGER,
      username TEXT NOT NULL,
      action_type TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_ref TEXT NOT NULL,
      before_json TEXT,
      after_json TEXT,
      reason TEXT,
      client_info TEXT NOT NULL DEFAULT '',
      outcome TEXT NOT NULL DEFAULT 'success',
      created_at_cairo TEXT NOT NULL
    );
  `);

  // Safe migrations for existing databases
  ensureColumn('users', 'account_scope', "TEXT NOT NULL DEFAULT 'shared_main'");
  ensureColumn('users', 'workspace_id', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('wallets', 'workspace_id', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('wallets', 'bank_or_network', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('recipients', 'workspace_id', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('incoming_transactions', 'workspace_id', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('outgoing_transactions', 'workspace_id', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('profit_collections', 'workspace_id', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('reconciliation_adjustments', 'workspace_id', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('audit_logs', 'workspace_id', 'INTEGER NOT NULL DEFAULT 1');

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_incoming_ws_status_date ON incoming_transactions(workspace_id, status, tx_date_cairo DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_incoming_wallet ON incoming_transactions(wallet_id);
    CREATE INDEX IF NOT EXISTS idx_outgoing_ws_status_date ON outgoing_transactions(workspace_id, status, tx_date_cairo DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_outgoing_wallet ON outgoing_transactions(wallet_id);
    CREATE INDEX IF NOT EXISTS idx_wallets_ws ON wallets(workspace_id);
    CREATE INDEX IF NOT EXISTS idx_audit_ws_created ON audit_logs(workspace_id, id DESC);
  `);

  const nowCairo = getCairoNow().cairoDisplay;

  const upsertSetting = db.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)`);
  upsertSetting.run('default_profit_percent_thousandths', '2500');
  upsertSetting.run('dual_approval_enabled', '0');

  // Seed default wallets in workspace 1 if none exist
  const walletCount = (db.prepare(`SELECT COUNT(*) as c FROM wallets WHERE workspace_id = 1`).get() as { c: number }).c;
  if (walletCount === 0) {
    const insertWallet = db.prepare(`
      INSERT INTO wallets (workspace_id, name, wallet_type, bank_or_network, owner_name, account_identifier, opening_balance_piasters, is_active, created_at_cairo)
      VALUES (1, ?, ?, ?, ?, ?, 0, 1, ?)
    `);
    insertWallet.run('حساب إنستاباي الرئيسي', 'instapay', 'InstaPay', 'الإدارة المالية', 'instapay@main', nowCairo);
    insertWallet.run('محفظة فودافون كاش الرئيسية', 'vodafone_cash', 'Vodafone Cash', 'الإدارة المالية', '01000000000', nowCairo);
  }

  // If ADMIN_PASSWORD env var is set, synchronize the primary admin account securely
  const envAdminUsername = (process.env.ADMIN_USERNAME || 'zadtoo').trim();
  const envAdminPassword = process.env.ADMIN_PASSWORD || '';
  if (envAdminUsername && envAdminPassword) {
    const existing = db.prepare(`SELECT id FROM users WHERE username = ?`).get(envAdminUsername) as { id: number } | undefined;
    const hashed = hashPassword(envAdminPassword);
    if (existing) {
      db.prepare(`
        UPDATE users
        SET password_hash = ?, is_super_admin = 1, is_active = 1, must_change_password = 0, account_scope = 'shared_main', workspace_id = 1
        WHERE id = ?
      `).run(hashed, existing.id);
    } else {
      db.prepare(`
        INSERT INTO users (username, full_name, contact_info, password_hash, is_super_admin, is_active, must_change_password, account_scope, workspace_id, permissions_json, created_at_cairo)
        VALUES (?, 'المدير الرئيسي', '', ?, 1, 1, 0, 'shared_main', 1, '[]', ?)
      `).run(envAdminUsername, hashed, nowCairo);
    }
  }
}
