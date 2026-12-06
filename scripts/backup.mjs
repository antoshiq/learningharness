// Automatic copy of learning databases, made by the launcher before the server
// starts (or via `node scripts/backup.mjs` from cron/systemd timer).
// Single-user: data/backups/auto-<date>.db
// Multi-user:  data/backups/auth-auto-<date>.db + data/users/<id>/backups/auto-<date>.db
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const KEEP = 5;

const stamp = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}_${String(d.getHours()).padStart(2, "0")}-${String(d.getMinutes()).padStart(2, "0")}-${String(d.getSeconds()).padStart(2, "0")}`;

async function backupOne(Database, srcFile, outDir, prefix, ts) {
  if (!fs.existsSync(srcFile)) return null;
  fs.mkdirSync(outDir, { recursive: true });
  const src = new Database(srcFile, { fileMustExist: true });
  const file = path.join(outDir, `${prefix}-${ts}.db`);
  try {
    await src.backup(file);
  } finally {
    src.close();
  }
  const re = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-.*\\.db$`);
  const old = fs
    .readdirSync(outDir)
    .filter((n) => re.test(n))
    .sort()
    .reverse()
    .slice(KEEP);
  for (const n of old) fs.rmSync(path.join(outDir, n), { force: true });
  return file;
}

/** Never throws: a failed backup must not keep the app from starting. */
export async function autoBackup(dataDir) {
  const ts = stamp();
  const saved = [];
  try {
    const { default: Database } = await import("better-sqlite3");

    // 1. Single-user root database (if present)
    const rootDb = path.join(dataDir, "tutor.db");
    const rootOut = await backupOne(Database, rootDb, path.join(dataDir, "backups"), "auto", ts);
    if (rootOut) saved.push(rootOut);

    // 2. Multi-user auth database (if present)
    const authDb = path.join(dataDir, "auth.db");
    const authOut = await backupOne(Database, authDb, path.join(dataDir, "backups"), "auth-auto", ts);
    if (authOut) saved.push(authOut);

    // 3. Per-user databases in data/users/<id>/tutor.db
    const usersDir = path.join(dataDir, "users");
    if (fs.existsSync(usersDir)) {
      for (const entry of fs.readdirSync(usersDir, { withFileTypes: true })) {
        if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) continue;
        const uDir = path.join(usersDir, entry.name);
        const uOut = await backupOne(Database, path.join(uDir, "tutor.db"), path.join(uDir, "backups"), "auto", ts);
        if (uOut) saved.push(uOut);
      }
    }

    if (!saved.length) return null;
    return saved.length === 1 ? saved[0] : `${saved.length} баз (${path.join(dataDir, "backups")})`;
  } catch (e) {
    console.warn(`Не удалось сделать резервную копию базы: ${e instanceof Error ? e.message : e}`);
    return null;
  }
}

// Allow standalone execution: `node scripts/backup.mjs` (e.g. from systemd timer / cron)
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const dataDir = process.env.TUTOR_DATA_DIR ?? path.join(root, "data");
  const res = await autoBackup(dataDir);
  if (res) console.log(`Резервная копия создана: ${res}`);
  else console.log("Баз для резервного копирования пока нет.");
}
