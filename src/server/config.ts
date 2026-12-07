import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { eq } from "drizzle-orm";
import { getAdminUserId } from "./auth";
import { getDb, getDbForUser, schema, type Db } from "./db";
import { rootSecretsFile, userSecretsFile } from "./paths";
import { spentSince, startOfDay, tokensSince } from "./stats";
import { currentUser, isMultiUser } from "./user-context";
import {
  PRACTICE_INTENSITIES,
  THEORY_DEPTHS,
  type AppConfig,
  type AppearancePref,
  type ModelSource,
  type PracticeIntensity,
  type ProviderId,
  type RoleConfig,
  type TheoryDepth,
} from "@/lib/types";

interface Secrets {
  anthropic?: string;
  openrouter?: string;
  custom?: string;
  /** GitHub sign-in for Copilot (an OAuth token from the device flow). */
  copilot?: string;
}

export const SERVER_CLI_PROVIDERS = new Set<ProviderId>(["claude-code", "codex", "antigravity"]);

function readSecretsAt(file: string): Secrets {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as Secrets;
  } catch {
    return {};
  }
}

export function readSecrets(): Secrets {
  return readSecretsAt(userSecretsFile());
}

export function writeSecrets(patch: Secrets) {
  const file = userSecretsFile();
  const next = { ...readSecretsAt(file) };
  for (const k of ["anthropic", "openrouter", "custom", "copilot"] as const) {
    if (patch[k] === undefined) continue;
    if (patch[k] === "") delete next[k];
    else next[k] = patch[k]!.trim();
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function isRegularMultiUser(): boolean {
  return isMultiUser() && currentUser()?.role === "user";
}

function getSettingFrom<T>(db: Db, key: string, fallback: T): T {
  const row = db.select().from(schema.settings).where(eq(schema.settings.key, key)).get();
  return row ? (row.value as T) : fallback;
}

function getSetting<T>(key: string, fallback: T): T {
  return getSettingFrom(getDb(), key, fallback);
}

function setSetting(key: string, value: unknown) {
  getDb()
    .insert(schema.settings)
    .values({ key, value })
    .onConflictDoUpdate({ target: schema.settings.key, set: { value } })
    .run();
}

export function getModelSource(): ModelSource {
  if (!isRegularMultiUser()) return "own";
  if (!currentUser()!.canUseSharedModel) return "own";
  const v = getSetting<string>("modelSource", "shared");
  return v === "own" ? "own" : "shared";
}

export function isUsingSharedModel(): boolean {
  return isRegularMultiUser() && !!currentUser()?.canUseSharedModel && getModelSource() === "shared";
}

function rootApiKey(provider: keyof Secrets): string | undefined {
  const saved = readSecretsAt(rootSecretsFile())[provider];
  if (saved) return saved;
  if (provider === "anthropic") return process.env.ANTHROPIC_API_KEY || undefined;
  if (provider === "openrouter") return process.env.OPENROUTER_API_KEY || undefined;
  return undefined;
}

/** The current user's own API key (never falls back to server env keys for non-admin users). */
export function ownApiKey(provider: keyof Secrets): string | undefined {
  if (isRegularMultiUser()) return readSecretsAt(userSecretsFile())[provider] || undefined;
  return rootApiKey(provider);
}

/** Effective API key for the current model call (shared server key or user's own key). */
export function apiKey(provider: keyof Secrets): string | undefined {
  if (isUsingSharedModel()) return rootApiKey(provider);
  return ownApiKey(provider);
}

export const mockEnabled = () => process.env.TUTOR_MOCK === "1";

const DEFAULT_ROLES: AppConfig["roles"] = {
  strong: { provider: "anthropic", model: "claude-opus-5-5" },
  cheap: { provider: "anthropic", model: "claude-haiku-5-5" },
};

function readRolesFrom(db: Db): AppConfig["roles"] {
  if (mockEnabled()) {
    const mock: RoleConfig = { provider: "mock", model: "mock" };
    return { strong: mock, cheap: mock };
  }
  const roles = { ...DEFAULT_ROLES, ...getSettingFrom<Partial<AppConfig["roles"]>>(db, "roles", {}) };
  // Gemini CLI stopped working and was replaced by Antigravity (same Google sign-in, other model names).
  for (const r of ["strong", "cheap"] as const) {
    if ((roles[r].provider as string) === "gemini-cli") roles[r] = { provider: "antigravity", model: "default" };
  }
  return roles;
}

export function getOwnRoles(): AppConfig["roles"] {
  return readRolesFrom(getDb());
}

export function getSharedRoles(): AppConfig["roles"] {
  return readRolesFrom(getDbForUser(getAdminUserId()));
}

export function getRoles(): AppConfig["roles"] {
  if (isUsingSharedModel()) return getSharedRoles();
  return getOwnRoles();
}

export const getOwnCustomBaseUrl = () => getSetting<string>("customBaseUrl", "");

function getSharedCustomBaseUrl(): string {
  return getSettingFrom<string>(getDbForUser(getAdminUserId()), "customBaseUrl", "");
}

export function getCustomBaseUrl(): string {
  if (isUsingSharedModel()) return getSharedCustomBaseUrl();
  return getOwnCustomBaseUrl();
}

/** Daily spending cap in USD; null means no cap. */
export const getDailyLimit = () => getSetting<number | null>("dailyLimit", null);

/** Answers per day the learner aims for (lessons and practice together). */
export const DEFAULT_GOAL = 10;
export const getDailyGoal = () => getSetting<number>("dailyGoal", DEFAULT_GOAL);

/** How much theory a new idea gets in lessons. */
export function getTheoryDepth(): TheoryDepth {
  const v = getSetting<string>("theoryDepth", "balanced");
  return (THEORY_DEPTHS as string[]).includes(v) ? (v as TheoryDepth) : "balanced";
}

/** How much practice and strict mastery verification lessons enforce. */
export function getPracticeIntensity(): PracticeIntensity {
  const v = getSetting<string>("practiceIntensity", "high");
  return (PRACTICE_INTENSITIES as string[]).includes(v) ? (v as PracticeIntensity) : "high";
}

function sharedRoleProblem(role: RoleConfig): string | null {
  if (role.provider === "mock") return null;
  if (role.provider === "anthropic" && !rootApiKey("anthropic")) return "На сервере не задан ключ Anthropic";
  if (role.provider === "openrouter" && !rootApiKey("openrouter")) return "На сервере не задан ключ OpenRouter";
  if (role.provider === "custom" && !getSharedCustomBaseUrl()) return "На сервере не задан адрес своего сервера";
  if (role.provider === "copilot" && !rootApiKey("copilot")) return "На сервере не выполнен вход в GitHub Copilot";
  return null;
}

const VALID_STYLES = new Set(["vscode", "obsidian", "paper", "catppuccin", "gruvbox", "linear"]);
const VALID_THEMES = new Set(["system", "light", "dark"]);
const VALID_UI = new Set(["minimal", "classic"]);

export function getAppearance(): AppearancePref | null {
  return getSetting<AppearancePref | null>("appearance", null);
}

export function getConfig(): AppConfig {
  const regular = isRegularMultiUser();
  const u = currentUser();
  const todayStart = startOfDay();
  const base: AppConfig = {
    roles: getRoles(),
    ...(regular ? { ownRoles: getOwnRoles() } : {}),
    customBaseUrl: getOwnCustomBaseUrl(),
    has: {
      anthropic: !!ownApiKey("anthropic"),
      openrouter: !!ownApiKey("openrouter"),
      custom: !!getOwnCustomBaseUrl(),
      customKey: !!ownApiKey("custom"),
      copilot: !!ownApiKey("copilot"),
    },
    mockEnabled: mockEnabled(),
    dailyLimit: getDailyLimit(),
    spentToday: spentSince(todayStart),
    dailyGoal: getDailyGoal(),
    theoryDepth: getTheoryDepth(),
    practiceIntensity: getPracticeIntensity(),
    appearance: getAppearance(),
  };
  if (isMultiUser() && u) {
    const sharedRoles = getSharedRoles();
    base.multiUser = {
      enabled: true,
      user: {
        id: u.id,
        username: u.username,
        role: u.role,
        canUseSharedModel: u.canUseSharedModel,
        sharedDailyTokenLimit: u.sharedDailyTokenLimit,
        sharedDailyUsdLimit: u.sharedDailyUsdLimit,
      },
      modelSource: getModelSource(),
      usingSharedModel: isUsingSharedModel(),
      sharedRoles,
      sharedReady: !sharedRoleProblem(sharedRoles.strong),
      tokensToday: tokensSince(todayStart),
    };
  }
  return base;
}

export const PROVIDERS: ProviderId[] = ["anthropic", "openrouter", "custom", "claude-code", "codex", "antigravity", "copilot"];

function isPrivateOrLocalHost(rawUrl: string): boolean {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return true;
  }
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return true;
  }
  if (net.isIPv4(host)) {
    const [a, b] = host.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224
    );
  }
  if (net.isIPv6(host)) {
    if (host.startsWith("::ffff:")) return isPrivateOrLocalHost(`http://${host.slice(7)}`);
    return host === "::1" || host === "::" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80");
  }
  return false;
}

export function updateConfig(patch: {
  roles?: Partial<AppConfig["roles"]>;
  customBaseUrl?: string;
  keys?: Secrets;
  dailyLimit?: number | null;
  dailyGoal?: number;
  theoryDepth?: TheoryDepth;
  practiceIntensity?: PracticeIntensity;
  modelSource?: ModelSource;
  appearance?: AppearancePref;
}) {
  if (patch.appearance !== undefined) {
    const cur = getAppearance() ?? {};
    const next: AppearancePref = { ...cur };
    if (patch.appearance.style !== undefined) {
      if (!VALID_STYLES.has(patch.appearance.style)) throw new Error("Неизвестный стиль оформления");
      next.style = patch.appearance.style;
    }
    if (patch.appearance.theme !== undefined) {
      if (!VALID_THEMES.has(patch.appearance.theme)) throw new Error("Неизвестная тема оформления");
      next.theme = patch.appearance.theme;
    }
    if (patch.appearance.ui !== undefined) {
      if (!VALID_UI.has(patch.appearance.ui)) throw new Error("Неизвестный вид интерфейса");
      next.ui = patch.appearance.ui;
    }
    setSetting("appearance", next);
  }
  if (patch.modelSource !== undefined) {
    if (patch.modelSource !== "shared" && patch.modelSource !== "own") throw new Error("Некорректный источник модели");
    if (patch.modelSource === "shared" && isRegularMultiUser() && !currentUser()!.canUseSharedModel) {
      throw new Error("Доступ к общей модели сервера отключён администратором.");
    }
    setSetting("modelSource", patch.modelSource);
  }
  if (patch.theoryDepth !== undefined) {
    if (!THEORY_DEPTHS.includes(patch.theoryDepth)) throw new Error("Неизвестная глубина теории");
    setSetting("theoryDepth", patch.theoryDepth);
  }
  if (patch.practiceIntensity !== undefined) {
    if (!PRACTICE_INTENSITIES.includes(patch.practiceIntensity)) throw new Error("Неизвестная интенсивность практики");
    setSetting("practiceIntensity", patch.practiceIntensity);
  }
  if (patch.dailyGoal !== undefined) {
    const g = Math.round(Number(patch.dailyGoal));
    if (!Number.isFinite(g) || g < 1 || g > 500) throw new Error("Цель — от 1 до 500 ответов в день");
    setSetting("dailyGoal", g);
  }
  if (patch.dailyLimit !== undefined) {
    const v = patch.dailyLimit;
    if (v !== null && (typeof v !== "number" || !Number.isFinite(v) || v <= 0 || v > 10_000)) throw new Error("Лимит должен быть положительным числом долларов");
    if (v === null) getDb().delete(schema.settings).where(eq(schema.settings.key, "dailyLimit")).run();
    else setSetting("dailyLimit", Math.round(v * 100) / 100);
  }
  if (patch.roles) {
    const next = { ...getOwnRoles() };
    for (const r of ["strong", "cheap"] as const) {
      const v = patch.roles[r];
      if (!v) continue;
      if (!PROVIDERS.includes(v.provider) || typeof v.model !== "string" || !v.model.trim()) {
        throw new Error("Некорректная модель");
      }
      if (isRegularMultiUser() && SERVER_CLI_PROVIDERS.has(v.provider)) {
        throw new Error("Локальные CLI-подписки доступны только администратору. Выбери Anthropic, OpenRouter, Свой сервер или GitHub Copilot.");
      }
      next[r] = { provider: v.provider, model: v.model.trim() };
    }
    setSetting("roles", next);
  }
  if (patch.customBaseUrl !== undefined) {
    const url = patch.customBaseUrl.trim().replace(/\/+$/, "");
    if (url && !/^https?:\/\//i.test(url)) throw new Error("Адрес должен начинаться с http:// или https://");
    if (url && isRegularMultiUser() && isPrivateOrLocalHost(url)) {
      throw new Error("На сервере в поле «Свой сервер» разрешены только публичные адреса (не localhost и не локальная сеть).");
    }
    setSetting("customBaseUrl", url);
  }
  if (patch.keys) writeSecrets(patch.keys);
}

/** Is the given role usable right now? Returns a human-readable problem or null. */
export function roleProblem(role: RoleConfig): string | null {
  if (role.provider === "mock") return null;
  if (isUsingSharedModel()) return sharedRoleProblem(role);

  const regularNoShared = isRegularMultiUser() && !currentUser()!.canUseSharedModel;
  if (isRegularMultiUser() && SERVER_CLI_PROVIDERS.has(role.provider)) {
    return "Этот провайдер доступен только администратору. Выбери свой API-ключ или GitHub Copilot";
  }
  const missing =
    (role.provider === "anthropic" && !apiKey("anthropic") && "Не задан ключ Anthropic") ||
    (role.provider === "openrouter" && !apiKey("openrouter") && "Не задан ключ OpenRouter") ||
    (role.provider === "custom" && !getCustomBaseUrl() && "Не задан адрес своего сервера") ||
    (role.provider === "copilot" && !apiKey("copilot") && "Не выполнен вход в GitHub Copilot") ||
    null;
  if (missing && regularNoShared) {
    return "Доступ к общей модели сервера отключён администратором. Укажи свой API-ключ или войди в GitHub Copilot";
  }
  return missing;
}
