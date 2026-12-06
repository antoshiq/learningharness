import { AsyncLocalStorage } from "node:async_hooks";

export type UserRole = "admin" | "user";

export interface AuthUser {
  id: number;
  username: string;
  role: UserRole;
  canUseSharedModel: boolean;
  sharedDailyTokenLimit: number | null;
  sharedDailyUsdLimit: number | null;
  disabled: boolean;
}

export class AuthError extends Error {
  constructor(
    message: string,
    public status = 401,
  ) {
    super(message);
  }
}

export const isMultiUser = () => process.env.TUTOR_MULTIUSER === "1";

const g = globalThis as unknown as { __tutorUserAls?: AsyncLocalStorage<AuthUser | null> };
const als = (g.__tutorUserAls ??= new AsyncLocalStorage<AuthUser | null>());

/** Run `fn` with `user` bound as the active user for DB paths, secrets, and jobs. */
export function runAsUser<T>(user: AuthUser | null, fn: () => T): T {
  return als.run(user, fn);
}

/** The authenticated user for the current async execution context, or null. */
export function currentUser(): AuthUser | null {
  return als.getStore() ?? null;
}

/** Require an admin user in multi-user mode (throws 403 otherwise). */
export function requireAdmin(): AuthUser {
  const u = currentUser();
  if (!u || u.role !== "admin") throw new AuthError("Доступ только для администратора", 403);
  return u;
}

/** Whether the current request is allowed to access local server filesystem paths. */
export function canAccessServerPaths(): boolean {
  if (!isMultiUser()) return true;
  return currentUser()?.role === "admin";
}

/** Prefix an in-memory map key with the current user's id so users never collide. */
export function userScopeKey(key: string): string {
  if (!isMultiUser()) return key;
  const u = currentUser();
  return u ? `u${u.id}:${key}` : key;
}

export function userScopePrefix(): string {
  if (!isMultiUser()) return "";
  const u = currentUser();
  return u ? `u${u.id}:` : "";
}
