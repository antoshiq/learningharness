// Multi-user authentication, invite codes, and admin management.
// Active only when TUTOR_MULTIUSER=1; single-user local mode never opens auth.db.
import Database from "better-sqlite3";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { closeDbForUser } from "./db";
import { rootDataDir } from "./paths";
import { AuthError, type AuthUser, type UserRole } from "./user-context";

const SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{1,31}$/;
const INVITE_RE = /^[A-Z0-9_-]{4,48}$/;
const TOKEN_RE = /^[a-f0-9]{64}$/;

const g = globalThis as unknown as {
  __tutorAuthDbs?: Map<string, Database.Database>;
  __tutorAuthLimits?: Map<string, number[]>;
};
const authDbs = (g.__tutorAuthDbs ??= new Map());
const rateBuckets = (g.__tutorAuthLimits ??= new Map());

export function authDbPath(): string {
  return path.join(rootDataDir(), "auth.db");
}

function getAuthDb(): Database.Database {
  const file = authDbPath();
  let db = authDbs.get(file);
  if (db) return db;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      can_use_shared_model INTEGER NOT NULL DEFAULT 1,
      shared_daily_token_limit INTEGER,
      shared_daily_usd_limit REAL,
      disabled INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      last_login_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS auth_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id);
    CREATE TABLE IF NOT EXISTS invites (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      label TEXT NOT NULL DEFAULT '',
      max_uses INTEGER NOT NULL DEFAULT 1,
      used_count INTEGER NOT NULL DEFAULT 0,
      revoked INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER
    );
  `);
  // Non-destructive column upgrades for existing auth.db instances.
  const cols = new Set((db.prepare("PRAGMA table_info(users)").all() as { name: string }[]).map((c) => c.name));
  if (!cols.has("shared_daily_token_limit")) db.exec("ALTER TABLE users ADD COLUMN shared_daily_token_limit INTEGER");
  if (!cols.has("shared_daily_usd_limit")) db.exec("ALTER TABLE users ADD COLUMN shared_daily_usd_limit REAL");
  authDbs.set(file, db);
  return db;
}

/** Close open auth.db handles (used by tests). */
export function closeAuthDbs() {
  for (const db of authDbs.values()) db.close();
  authDbs.clear();
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hashHex] = parts;
  const expected = Buffer.from(hashHex, "hex");
  const actual = scryptSync(password, salt, expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

function generateReadablePassword(length = 16): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) out += chars[bytes[i] % chars.length];
  return out;
}

export function generateInviteCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(8);
  let a = "";
  let b = "";
  for (let i = 0; i < 4; i++) a += chars[bytes[i] % chars.length];
  for (let i = 4; i < 8; i++) b += chars[bytes[i] % chars.length];
  return `TUTOR-${a}-${b}`;
}

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function validateUsername(raw: string): string {
  const u = normalizeUsername(raw);
  if (!USERNAME_RE.test(u)) {
    throw new Error("Логин: от 2 до 32 символов (латинские буквы, цифры, точка, дефис или подчёркивание).");
  }
  return u;
}

export function validatePassword(raw: string): string {
  if (typeof raw !== "string" || raw.length < 6) {
    throw new Error("Пароль должен быть не короче 6 символов.");
  }
  if (raw.length > 200) throw new Error("Слишком длинный пароль.");
  return raw;
}

/** Extract client IP for per-IP rate limiting (supports Caddy / reverse proxy headers). */
export function clientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const real = req.headers.get("x-real-ip")?.trim();
  if (real) return real.slice(0, 64);
  return "local";
}

export function checkRateLimit(bucket: string, maxPerMinute = 10): void {
  const now = Date.now();
  // Prune stale IP buckets periodically so bot scans never grow memory unbounded.
  if (rateBuckets.size > 500) {
    for (const [k, times] of rateBuckets) {
      if (!times.length || now - times[times.length - 1] > 60_000) rateBuckets.delete(k);
    }
  }
  const list = rateBuckets.get(bucket) ?? [];
  while (list.length && now - list[0] > 60_000) list.shift();
  if (list.length >= maxPerMinute) {
    rateBuckets.set(bucket, list);
    throw new AuthError("Слишком много попыток. Подожди минуту.", 429);
  }
  list.push(now);
  rateBuckets.set(bucket, list);
}

interface UserRow {
  id: number;
  username: string;
  password_hash: string;
  role: string;
  can_use_shared_model: number;
  shared_daily_token_limit: number | null;
  shared_daily_usd_limit: number | null;
  disabled: number;
  created_at: number;
  last_login_at: number | null;
}

function toAuthUser(row: UserRow): AuthUser {
  return {
    id: row.id,
    username: row.username,
    role: (row.role === "admin" ? "admin" : "user") as UserRole,
    canUseSharedModel: row.can_use_shared_model !== 0,
    sharedDailyTokenLimit: row.shared_daily_token_limit ?? null,
    sharedDailyUsdLimit: row.shared_daily_usd_limit ?? null,
    disabled: row.disabled !== 0,
  };
}

/**
 * Copy legacy single-user database/books/backups into the newly created admin user folder
 * so existing learning progress is preserved seamlessly on first multi-user boot.
 */
function migrateLegacyDataToAdmin(adminId: number) {
  const root = rootDataDir();
  const legacyDb = path.join(root, "tutor.db");
  const targetDir = path.join(root, "users", String(adminId));
  const targetDb = path.join(targetDir, "tutor.db");
  if (!fs.existsSync(legacyDb) || fs.existsSync(targetDb)) return;

  fs.mkdirSync(targetDir, { recursive: true });
  for (const suffix of ["", "-wal", "-shm"]) {
    const src = legacyDb + suffix;
    if (fs.existsSync(src)) fs.copyFileSync(src, targetDb + suffix);
  }
  for (const sub of ["books", "backups"]) {
    const srcDir = path.join(root, sub);
    const dstDir = path.join(targetDir, sub);
    if (fs.existsSync(srcDir) && !fs.existsSync(dstDir)) {
      fs.cpSync(srcDir, dstDir, { recursive: true });
    }
  }
}

/**
 * Ensure an admin account exists in auth.db. On first creation, generates a password
 * (unless TUTOR_ADMIN_PASSWORD is set), writes data/admin.txt, and preserves any legacy data/tutor.db.
 */
export function ensureAdminAccount(): { id: number; username: string; created: boolean; adminFile?: string } {
  const db = getAuthDb();
  const existing = db.prepare("SELECT id, username FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1").get() as
    | { id: number; username: string }
    | undefined;
  if (existing) return { id: existing.id, username: existing.username, created: false };

  const rawUser = (process.env.TUTOR_ADMIN_USER || "admin").trim().toLowerCase();
  const username = USERNAME_RE.test(rawUser) ? rawUser : "admin";
  const envPass = (process.env.TUTOR_ADMIN_PASSWORD || "").trim();
  const password = envPass.length >= 6 ? envPass : generateReadablePassword(16);
  const now = Date.now();

  const res = db
    .prepare(
      "INSERT INTO users (username, password_hash, role, can_use_shared_model, disabled, created_at) VALUES (?, ?, 'admin', 1, 0, ?)",
    )
    .run(username, hashPassword(password), now);
  const adminId = Number(res.lastInsertRowid);

  migrateLegacyDataToAdmin(adminId);

  const adminFile = path.join(rootDataDir(), "admin.txt");
  const content = [
    "Репетитор — данные администратора",
    `Создано: ${new Date(now).toISOString()}`,
    `Логин: ${username}`,
    `Пароль: ${password}`,
    "",
    "Войди на сайте под этим аккаунтом. В «Настройках» → «Аккаунт» можно сменить пароль,",
    "а в разделе «Админ-панель» — создавать инвайт-коды для друзей и управлять доступом.",
    "После сохранения пароля этот файл можно удалить.",
    "",
  ].join("\n");
  fs.writeFileSync(adminFile, content, { mode: 0o600 });

  return { id: adminId, username, created: true, adminFile };
}

export function getAdminUserId(): number {
  return ensureAdminAccount().id;
}

export function createSession(userId: number): { token: string; expiresAt: number } {
  const db = getAuthDb();
  const token = randomBytes(32).toString("hex");
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  db.prepare("DELETE FROM auth_sessions WHERE expires_at <= ?").run(now);
  db.prepare("INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)").run(
    tokenHash(token),
    userId,
    now,
    expiresAt,
  );
  return { token, expiresAt };
}

export function deleteSession(token: string | undefined): void {
  if (!token || !TOKEN_RE.test(token)) return;
  const db = getAuthDb();
  db.prepare("DELETE FROM auth_sessions WHERE token_hash = ?").run(tokenHash(token));
}

export function getUserBySessionToken(token: string | undefined): AuthUser | null {
  if (!token || !TOKEN_RE.test(token)) return null;
  ensureAdminAccount();
  const db = getAuthDb();
  const now = Date.now();
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.password_hash, u.role, u.can_use_shared_model, u.shared_daily_token_limit, u.shared_daily_usd_limit, u.disabled, u.created_at, u.last_login_at
       FROM auth_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .get(tokenHash(token), now) as UserRow | undefined;
  if (!row || row.disabled !== 0) return null;
  return toAuthUser(row);
}

export function authenticateUser(rawUsername: string, password: string): AuthUser {
  ensureAdminAccount();
  const username = normalizeUsername(rawUsername);
  if (!username || !password) throw new AuthError("Введи логин и пароль", 401);
  const db = getAuthDb();
  const row = db.prepare("SELECT * FROM users WHERE username = ?").get(username) as UserRow | undefined;
  if (!row || !verifyPassword(password, row.password_hash)) {
    throw new AuthError("Неверный логин или пароль", 401);
  }
  if (row.disabled !== 0) {
    throw new AuthError("Аккаунт заблокирован администратором", 403);
  }
  db.prepare("UPDATE users SET last_login_at = ? WHERE id = ?").run(Date.now(), row.id);
  return toAuthUser(row);
}

export function registerUser(input: { username: string; password: string; inviteCode: string }): AuthUser {
  ensureAdminAccount();
  const username = validateUsername(input.username);
  const password = validatePassword(input.password);
  const code = String(input.inviteCode ?? "")
    .trim()
    .toUpperCase();
  if (!code) throw new Error("Введи код-приглашение");

  const db = getAuthDb();
  const now = Date.now();
  const passwordHash = hashPassword(password);

  const tx = db.transaction(() => {
    const invite = db.prepare("SELECT * FROM invites WHERE code = ?").get(code) as
      | {
          id: number;
          code: string;
          max_uses: number;
          used_count: number;
          revoked: number;
          expires_at: number | null;
        }
      | undefined;
    if (!invite || invite.revoked !== 0) {
      throw new Error("Код-приглашение недействителен или отозван.");
    }
    if (invite.expires_at !== null && invite.expires_at <= now) {
      throw new Error("Срок действия кода-приглашения истёк.");
    }
    if (invite.max_uses > 0 && invite.used_count >= invite.max_uses) {
      throw new Error("Этот код-приглашение уже использован максимальное число раз.");
    }

    const exists = db.prepare("SELECT id FROM users WHERE username = ?").get(username);
    if (exists) throw new Error("Этот логин уже занят. Выбери другой.");

    const res = db
      .prepare(
        "INSERT INTO users (username, password_hash, role, can_use_shared_model, disabled, created_at, last_login_at) VALUES (?, ?, 'user', 1, 0, ?, ?)",
      )
      .run(username, passwordHash, now, now);
    db.prepare("UPDATE invites SET used_count = used_count + 1 WHERE id = ?").run(invite.id);
    const id = Number(res.lastInsertRowid);
    return {
      id,
      username,
      role: "user" as UserRole,
      canUseSharedModel: true,
      sharedDailyTokenLimit: null,
      sharedDailyUsdLimit: null,
      disabled: false,
    };
  });

  return tx();
}

export function changeOwnPassword(userId: number, currentPassword: string, newPassword: string): void {
  const db = getAuthDb();
  const row = db.prepare("SELECT password_hash FROM users WHERE id = ?").get(userId) as { password_hash: string } | undefined;
  if (!row || !verifyPassword(currentPassword, row.password_hash)) {
    throw new Error("Текущий пароль указан неверно.");
  }
  const validated = validatePassword(newPassword);
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hashPassword(validated), userId);
}

// ---------------------------------------------------------------------------
// Admin: invite codes
// ---------------------------------------------------------------------------

export interface InviteView {
  id: number;
  code: string;
  label: string;
  maxUses: number;
  usedCount: number;
  revoked: boolean;
  createdAt: number;
  expiresAt: number | null;
}

export function listInvites(): InviteView[] {
  ensureAdminAccount();
  const db = getAuthDb();
  const rows = db.prepare("SELECT * FROM invites ORDER BY id DESC").all() as {
    id: number;
    code: string;
    label: string;
    max_uses: number;
    used_count: number;
    revoked: number;
    created_at: number;
    expires_at: number | null;
  }[];
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    label: r.label,
    maxUses: r.max_uses,
    usedCount: r.used_count,
    revoked: r.revoked !== 0,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
  }));
}

export function createInvite(input: {
  code?: string;
  label?: string;
  maxUses?: number;
  expiresInDays?: number | null;
  createdBy: number;
}): InviteView {
  ensureAdminAccount();
  const db = getAuthDb();
  const custom = (input.code ?? "").trim().toUpperCase();
  const code = custom || generateInviteCode();
  if (!INVITE_RE.test(code)) {
    throw new Error("Код: от 4 до 48 символов (латинские буквы, цифры, дефис или подчёркивание).");
  }
  const label = String(input.label ?? "").trim().slice(0, 120);
  const maxUsesRaw = input.maxUses === undefined ? 1 : Math.round(Number(input.maxUses));
  if (!Number.isFinite(maxUsesRaw) || maxUsesRaw < 0 || maxUsesRaw > 10_000) {
    throw new Error("Лимит использований: 0 (без лимита) или от 1 до 10 000.");
  }
  let expiresAt: number | null = null;
  if (input.expiresInDays !== undefined && input.expiresInDays !== null && Number(input.expiresInDays) > 0) {
    const days = Math.min(3650, Number(input.expiresInDays));
    expiresAt = Date.now() + Math.round(days * 86_400_000);
  }
  const now = Date.now();
  try {
    const res = db
      .prepare(
        "INSERT INTO invites (code, label, max_uses, used_count, revoked, created_by, created_at, expires_at) VALUES (?, ?, ?, 0, 0, ?, ?, ?)",
      )
      .run(code, label, maxUsesRaw, input.createdBy, now, expiresAt);
    return {
      id: Number(res.lastInsertRowid),
      code,
      label,
      maxUses: maxUsesRaw,
      usedCount: 0,
      revoked: false,
      createdAt: now,
      expiresAt,
    };
  } catch (e) {
    if (e instanceof Error && /UNIQUE/i.test(e.message)) {
      throw new Error("Такой код уже существует. Придумай другой или оставь поле пустым.");
    }
    throw e;
  }
}

export function revokeInvite(id: number): void {
  const db = getAuthDb();
  const res = db.prepare("UPDATE invites SET revoked = 1 WHERE id = ?").run(id);
  if (res.changes === 0) throw new Error("Код не найден");
}

// ---------------------------------------------------------------------------
// Admin: user management + usage summary
// ---------------------------------------------------------------------------

export interface AdminUserView {
  id: number;
  username: string;
  role: UserRole;
  canUseSharedModel: boolean;
  sharedDailyTokenLimit: number | null;
  sharedDailyUsdLimit: number | null;
  disabled: boolean;
  createdAt: number;
  lastLoginAt: number | null;
  stats: {
    topics: number;
    sessions: number;
    tokens: number;
    tokensToday: number;
    cost: number;
    spentToday: number;
    diskBytes: number;
  };
}

function startOfLocalDay(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function dirSizeBytes(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) total += dirSizeBytes(full);
      else if (e.isFile()) {
        try {
          total += fs.statSync(full).size;
        } catch {}
      }
    }
  } catch {}
  return total;
}

function readUserUsageSummary(userId: number): AdminUserView["stats"] {
  const userDir = path.join(rootDataDir(), "users", String(userId));
  const diskBytes = dirSizeBytes(userDir);
  const file = path.join(userDir, "tutor.db");
  if (!fs.existsSync(file)) return { topics: 0, sessions: 0, tokens: 0, tokensToday: 0, cost: 0, spentToday: 0, diskBytes };
  let udb: Database.Database | null = null;
  try {
    udb = new Database(file, { readonly: true, fileMustExist: true });
    const topics = (udb.prepare("SELECT count(*) AS n FROM topics").get() as { n: number } | undefined)?.n ?? 0;
    const sessions = (udb.prepare("SELECT count(*) AS n FROM sessions").get() as { n: number } | undefined)?.n ?? 0;
    const usage = udb
      .prepare(
        "SELECT coalesce(sum(input_tokens + output_tokens + cache_read_tokens + cache_write_tokens), 0) AS tokens, coalesce(sum(cost), 0) AS cost FROM usage",
      )
      .get() as { tokens: number; cost: number } | undefined;
    const todayStart = startOfLocalDay();
    const today = udb
      .prepare(
        "SELECT coalesce(sum(input_tokens + output_tokens + cache_read_tokens + cache_write_tokens), 0) AS tokens, coalesce(sum(cost), 0) AS cost FROM usage WHERE created_at >= ?",
      )
      .get(todayStart) as { tokens: number; cost: number } | undefined;
    return {
      topics,
      sessions,
      tokens: usage?.tokens ?? 0,
      tokensToday: today?.tokens ?? 0,
      cost: usage?.cost ?? 0,
      spentToday: today?.cost ?? 0,
      diskBytes,
    };
  } catch {
    return { topics: 0, sessions: 0, tokens: 0, tokensToday: 0, cost: 0, spentToday: 0, diskBytes };
  } finally {
    udb?.close();
  }
}

function toAdminUserView(r: UserRow): AdminUserView {
  return {
    id: r.id,
    username: r.username,
    role: (r.role === "admin" ? "admin" : "user") as UserRole,
    canUseSharedModel: r.can_use_shared_model !== 0,
    sharedDailyTokenLimit: r.shared_daily_token_limit ?? null,
    sharedDailyUsdLimit: r.shared_daily_usd_limit ?? null,
    disabled: r.disabled !== 0,
    createdAt: r.created_at,
    lastLoginAt: r.last_login_at,
    stats: readUserUsageSummary(r.id),
  };
}

export function listUsersWithStats(): AdminUserView[] {
  ensureAdminAccount();
  const db = getAuthDb();
  const rows = db.prepare("SELECT * FROM users ORDER BY id ASC").all() as UserRow[];
  return rows.map(toAdminUserView);
}

export function updateUserAdmin(
  targetUserId: number,
  patch: {
    canUseSharedModel?: boolean;
    sharedDailyTokenLimit?: number | null;
    sharedDailyUsdLimit?: number | null;
    disabled?: boolean;
    newPassword?: string;
  },
  actorId: number,
): AdminUserView {
  const db = getAuthDb();
  const row = db.prepare("SELECT * FROM users WHERE id = ?").get(targetUserId) as UserRow | undefined;
  if (!row) throw new Error("Пользователь не найден");

  if (patch.disabled !== undefined) {
    if (targetUserId === actorId && patch.disabled) {
      throw new Error("Нельзя заблокировать самого себя.");
    }
    db.prepare("UPDATE users SET disabled = ? WHERE id = ?").run(patch.disabled ? 1 : 0, targetUserId);
    if (patch.disabled) {
      db.prepare("DELETE FROM auth_sessions WHERE user_id = ?").run(targetUserId);
    }
  }

  if (patch.canUseSharedModel !== undefined) {
    db.prepare("UPDATE users SET can_use_shared_model = ? WHERE id = ?").run(patch.canUseSharedModel ? 1 : 0, targetUserId);
  }

  if (patch.sharedDailyTokenLimit !== undefined) {
    const v = patch.sharedDailyTokenLimit;
    if (v !== null) {
      const n = Math.round(Number(v));
      if (!Number.isFinite(n) || n < 1000 || n > 100_000_000) {
        throw new Error("Дневной лимит токенов: от 1 000 до 100 000 000 (или пусто — без лимита).");
      }
      db.prepare("UPDATE users SET shared_daily_token_limit = ? WHERE id = ?").run(n, targetUserId);
    } else {
      db.prepare("UPDATE users SET shared_daily_token_limit = NULL WHERE id = ?").run(targetUserId);
    }
  }

  if (patch.sharedDailyUsdLimit !== undefined) {
    const v = patch.sharedDailyUsdLimit;
    if (v !== null) {
      const n = Math.round(Number(v) * 100) / 100;
      if (!Number.isFinite(n) || n <= 0 || n > 10_000) {
        throw new Error("Дневной лимит в долларах: положительное число до 10 000 (или пусто — без лимита).");
      }
      db.prepare("UPDATE users SET shared_daily_usd_limit = ? WHERE id = ?").run(n, targetUserId);
    } else {
      db.prepare("UPDATE users SET shared_daily_usd_limit = NULL WHERE id = ?").run(targetUserId);
    }
  }

  if (patch.newPassword !== undefined && patch.newPassword !== "") {
    const validated = validatePassword(patch.newPassword);
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hashPassword(validated), targetUserId);
    if (targetUserId !== actorId) {
      db.prepare("DELETE FROM auth_sessions WHERE user_id = ?").run(targetUserId);
    }
  }

  const updated = db.prepare("SELECT * FROM users WHERE id = ?").get(targetUserId) as UserRow;
  return toAdminUserView(updated);
}

/** Permanently delete a non-admin user account along with their sessions and data folder. */
export function deleteUserAdmin(targetUserId: number, actorId: number): void {
  const db = getAuthDb();
  const row = db.prepare("SELECT * FROM users WHERE id = ?").get(targetUserId) as UserRow | undefined;
  if (!row) throw new Error("Пользователь не найден");
  if (targetUserId === actorId || row.role === "admin") {
    throw new Error("Нельзя удалить аккаунт администратора.");
  }
  closeDbForUser(targetUserId);
  db.prepare("DELETE FROM users WHERE id = ?").run(targetUserId);
  const userDir = path.join(rootDataDir(), "users", String(targetUserId));
  fs.rmSync(userDir, { recursive: true, force: true });
}
