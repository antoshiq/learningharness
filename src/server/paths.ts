import path from "node:path";
import os from "node:os";
import { currentUser, isMultiUser } from "./user-context";

export const ROOT = process.cwd();
/** Learning data: SQLite database. Inside the project folder, ignored by git. */
export const DATA_DIR = process.env.TUTOR_DATA_DIR ?? path.join(ROOT, "data");
/** API keys live outside the project so they can never be committed with it. */
export const SECRETS_FILE = process.env.TUTOR_SECRETS_FILE ?? path.join(os.homedir(), ".tutor", "secrets.json");

/** Dynamic root data directory (respects runtime env overrides in tests). */
export const rootDataDir = () => process.env.TUTOR_DATA_DIR ?? DATA_DIR;
/** Dynamic server-level secrets file (admin + single-user secrets). */
export const rootSecretsFile = () => process.env.TUTOR_SECRETS_FILE ?? SECRETS_FILE;

/** Data directory for a specific user id in multi-user mode. */
export const userDataDirById = (userId: number) => path.join(rootDataDir(), "users", String(userId));

/** Data directory for the current request's user (or rootDataDir() in single-user mode). */
export function userDataDir(): string {
  if (!isMultiUser()) return rootDataDir();
  const u = currentUser();
  if (!u) return rootDataDir();
  return userDataDirById(u.id);
}

/** Secrets file for the current user: admin shares rootSecretsFile(), regular users get their own. */
export function userSecretsFile(): string {
  if (!isMultiUser()) return rootSecretsFile();
  const u = currentUser();
  if (!u || u.role === "admin") return rootSecretsFile();
  return path.join(userDataDirById(u.id), "secrets.json");
}

/** Resolve a local path typed by the user, stripping quotes and expanding leading ~. */
export function expandUserPath(input: string): string {
  const stripped = input.trim().replace(/^(['"])(.*)\1$/, "$2");
  if (stripped === "~") return os.homedir();
  if (stripped.startsWith("~/") || stripped.startsWith("~\\")) return path.join(os.homedir(), stripped.slice(2));
  return path.resolve(stripped);
}
