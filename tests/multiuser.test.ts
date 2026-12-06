import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  authenticateUser,
  changeOwnPassword,
  checkRateLimit,
  clientIp,
  closeAuthDbs,
  createInvite,
  createSession,
  deleteSession,
  deleteUserAdmin,
  ensureAdminAccount,
  getUserBySessionToken,
  listInvites,
  listUsersWithStats,
  registerUser,
  revokeInvite,
  updateUserAdmin,
} from "@/server/auth";
import { apiKey, getConfig, getRoles, isUsingSharedModel, roleProblem, updateConfig } from "@/server/config";
import { closeAllDbs, getDb, openDb, schema } from "@/server/db";
import { resolveRepo } from "@/server/git";
import { chatAs } from "@/server/llm";
import { withCliSlot } from "@/server/llm/cli";
import { runAsUser } from "@/server/user-context";

let tmpDir: string;
const origEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tutor-multiuser-test-"));
  for (const k of ["TUTOR_MULTIUSER", "TUTOR_DATA_DIR", "TUTOR_SECRETS_FILE", "TUTOR_ADMIN_USER", "TUTOR_ADMIN_PASSWORD", "ANTHROPIC_API_KEY"]) {
    origEnv[k] = process.env[k];
  }
  process.env.TUTOR_MULTIUSER = "1";
  process.env.TUTOR_DATA_DIR = path.join(tmpDir, "data");
  process.env.TUTOR_SECRETS_FILE = path.join(tmpDir, "admin-secrets.json");
  delete process.env.TUTOR_ADMIN_USER;
  delete process.env.TUTOR_ADMIN_PASSWORD;
  delete process.env.ANTHROPIC_API_KEY;
});

afterEach(() => {
  closeAllDbs();
  closeAuthDbs();
  for (const [k, v] of Object.entries(origEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("multi-user auth, invites, isolation, and hybrid models", () => {
  it("bootstraps admin account, writes admin.txt, and preserves legacy tutor.db", () => {
    // Seed a legacy single-user database before multi-user bootstrap.
    const legacyDbPath = path.join(process.env.TUTOR_DATA_DIR!, "tutor.db");
    const legacy = openDb(legacyDbPath);
    const now = Date.now();
    legacy.insert(schema.topics).values({ title: "Моя старая тема", goal: "Не потерять", createdAt: now, updatedAt: now }).run();
    legacy.$client.close();

    const boot = ensureAdminAccount();
    expect(boot.created).toBe(true);
    expect(boot.username).toBe("admin");
    expect(boot.adminFile).toBe(path.join(process.env.TUTOR_DATA_DIR!, "admin.txt"));

    const text = fs.readFileSync(boot.adminFile!, "utf8");
    const m = /Пароль:\s*(\S+)/.exec(text);
    expect(m?.[1]).toBeTruthy();

    const admin = authenticateUser("admin", m![1]);
    expect(admin.role).toBe("admin");
    expect(admin.id).toBe(boot.id);

    // Calling ensureAdminAccount again is idempotent.
    const second = ensureAdminAccount();
    expect(second.created).toBe(false);
    expect(second.id).toBe(boot.id);

    // Legacy topic was copied into the admin's user database.
    runAsUser(admin, () => {
      const rows = getDb().select().from(schema.topics).all();
      expect(rows.map((r) => r.title)).toEqual(["Моя старая тема"]);
    });
  });

  it("enforces invite codes (single-use, unlimited, revoked, invalid)", () => {
    const admin = ensureAdminAccount();
    const oneShot = createInvite({ code: "FRIEND-1", label: "Саша", maxUses: 1, createdBy: admin.id });
    const multi = createInvite({ label: "Группа", maxUses: 0, createdBy: admin.id });
    expect(listInvites()).toHaveLength(2);

    const u1 = registerUser({ username: "sasha", password: "password123", inviteCode: "friend-1" });
    expect(u1.username).toBe("sasha");
    expect(u1.role).toBe("user");
    expect(u1.canUseSharedModel).toBe(true);

    // Exhausted single-use code fails
    expect(() => registerUser({ username: "petya", password: "password123", inviteCode: "FRIEND-1" })).toThrow(/максимальное число раз/);

    // Unknown code fails
    expect(() => registerUser({ username: "petya", password: "password123", inviteCode: "NO-SUCH-CODE" })).toThrow(/недействителен/);

    // Duplicate username fails
    expect(() => registerUser({ username: "sasha", password: "password123", inviteCode: multi.code })).toThrow(/уже занят/);

    // Unlimited code works for multiple users until revoked
    const u2 = registerUser({ username: "masha", password: "password123", inviteCode: multi.code });
    expect(u2.username).toBe("masha");
    revokeInvite(multi.id);
    expect(() => registerUser({ username: "kolya", password: "password123", inviteCode: multi.code })).toThrow(/отозван/);
    expect(oneShot.code).toBe("FRIEND-1");
  });

  it("isolates learning databases and secrets between users", () => {
    const admin = ensureAdminAccount();
    const inv = createInvite({ maxUses: 5, createdBy: admin.id });
    const alice = registerUser({ username: "alice", password: "password1", inviteCode: inv.code });
    const bob = registerUser({ username: "bob", password: "password2", inviteCode: inv.code });

    const now = Date.now();
    runAsUser(alice, () => {
      getDb().insert(schema.topics).values({ title: "Линейная алгебра Алисы", goal: "Экзамен", createdAt: now, updatedAt: now }).run();
    });

    runAsUser(bob, () => {
      expect(getDb().select().from(schema.topics).all()).toHaveLength(0);
      getDb().insert(schema.topics).values({ title: "SQL Боба", goal: "Собес", createdAt: now, updatedAt: now }).run();
    });

    runAsUser(alice, () => {
      expect(getDb().select().from(schema.topics).all().map((t) => t.title)).toEqual(["Линейная алгебра Алисы"]);
    });

    const stats = listUsersWithStats();
    expect(stats.find((u) => u.username === "alice")?.stats.topics).toBe(1);
    expect(stats.find((u) => u.username === "bob")?.stats.topics).toBe(1);
  });

  it("supports hybrid model access (shared server model + optional own key + admin toggle)", () => {
    const boot = ensureAdminAccount();
    const adminUser = {
      id: boot.id,
      username: boot.username,
      role: "admin" as const,
      canUseSharedModel: true,
      sharedDailyTokenLimit: null,
      sharedDailyUsdLimit: null,
      disabled: false,
    };

    // Admin configures Anthropic key + strong model
    runAsUser(adminUser, () => {
      updateConfig({
        keys: { anthropic: "sk-ant-admin-secret" },
        roles: { strong: { provider: "anthropic", model: "claude-opus-5-5" } },
      });
    });

    const inv = createInvite({ maxUses: 5, createdBy: boot.id });
    const friend = registerUser({ username: "dima", password: "password123", inviteCode: inv.code });

    // By default, friend uses admin's shared model without seeing admin's key as their own
    runAsUser(friend, () => {
      expect(isUsingSharedModel()).toBe(true);
      expect(getRoles().strong).toEqual({ provider: "anthropic", model: "claude-opus-5-5" });
      expect(apiKey("anthropic")).toBe("sk-ant-admin-secret");
      expect(roleProblem(getRoles().strong)).toBeNull();
      const cfg = getConfig();
      expect(cfg.has.anthropic).toBe(false);
      expect(cfg.multiUser?.usingSharedModel).toBe(true);
      expect(cfg.multiUser?.sharedReady).toBe(true);

      // Non-admin cannot select server CLI providers in own config
      expect(() => updateConfig({ roles: { strong: { provider: "antigravity", model: "default" } } })).toThrow(/только администратору/);

      // Friend switches to own OpenRouter key
      updateConfig({
        modelSource: "own",
        keys: { openrouter: "sk-or-friend-key" },
        roles: { strong: { provider: "openrouter", model: "openai/gpt-5" } },
      });
      expect(isUsingSharedModel()).toBe(false);
      expect(apiKey("anthropic")).toBeUndefined();
      expect(apiKey("openrouter")).toBe("sk-or-friend-key");
      expect(roleProblem(getRoles().strong)).toBeNull();

      // Switch back to shared
      updateConfig({ modelSource: "shared" });
      expect(isUsingSharedModel()).toBe(true);
    });

    // Admin disables shared model for friend
    updateUserAdmin(friend.id, { canUseSharedModel: false }, adminUser.id);
    const reloaded = { ...friend, canUseSharedModel: false };
    runAsUser(reloaded, () => {
      expect(isUsingSharedModel()).toBe(false);
      expect(apiKey("anthropic")).toBeUndefined();
      expect(apiKey("openrouter")).toBe("sk-or-friend-key");
      expect(() => updateConfig({ modelSource: "shared" })).toThrow(/отключён администратором/);
    });
  });

  it("blocks non-admin users from reading local server paths", async () => {
    const boot = ensureAdminAccount();
    const inv = createInvite({ maxUses: 1, createdBy: boot.id });
    const user = registerUser({ username: "guest", password: "password123", inviteCode: inv.code });

    await expect(runAsUser(user, () => resolveRepo(tmpDir))).rejects.toThrow(/только администратору/);

    const adminUser = {
      id: boot.id,
      username: boot.username,
      role: "admin" as const,
      canUseSharedModel: true,
      sharedDailyTokenLimit: null,
      sharedDailyUsdLimit: null,
      disabled: false,
    };
    const res = await runAsUser(adminUser, () => resolveRepo(tmpDir));
    expect(res.root).toBe(fs.realpathSync(tmpDir));
  });

  it("handles sessions, password change, and user disabling", () => {
    const boot = ensureAdminAccount();
    const inv = createInvite({ maxUses: 2, createdBy: boot.id });
    const u = registerUser({ username: "ivan", password: "oldpassword", inviteCode: inv.code });

    const { token } = createSession(u.id);
    expect(getUserBySessionToken(token)?.username).toBe("ivan");

    // Password change
    expect(() => changeOwnPassword(u.id, "wrong", "newpassword")).toThrow(/неверно/);
    changeOwnPassword(u.id, "oldpassword", "newpassword");
    expect(authenticateUser("ivan", "newpassword").id).toBe(u.id);

    // Admin cannot disable self
    expect(() => updateUserAdmin(boot.id, { disabled: true }, boot.id)).toThrow(/самого себя/);

    // Disabling user immediately invalidates session and blocks login
    updateUserAdmin(u.id, { disabled: true }, boot.id);
    expect(getUserBySessionToken(token)).toBeNull();
    expect(() => authenticateUser("ivan", "newpassword")).toThrow(/заблокирован/);

    deleteSession(token);
  });

  it("enforces admin daily token and USD limits on shared model only", async () => {
    const boot = ensureAdminAccount();
    const adminUser = {
      id: boot.id,
      username: boot.username,
      role: "admin" as const,
      canUseSharedModel: true,
      sharedDailyTokenLimit: null,
      sharedDailyUsdLimit: null,
      disabled: false,
    };
    runAsUser(adminUser, () => {
      updateConfig({
        keys: { anthropic: "sk-ant-shared" },
        roles: { strong: { provider: "anthropic", model: "claude-opus-5-5" } },
      });
    });

    const inv = createInvite({ maxUses: 1, createdBy: boot.id });
    const friend = registerUser({ username: "quota_user", password: "password123", inviteCode: inv.code });

    // Admin sets 10 000 tokens/day limit
    const updated = updateUserAdmin(friend.id, { sharedDailyTokenLimit: 10_000, sharedDailyUsdLimit: 1.5 }, boot.id);
    expect(updated.sharedDailyTokenLimit).toBe(10_000);
    expect(updated.sharedDailyUsdLimit).toBe(1.5);

    const limitedUser = { ...friend, sharedDailyTokenLimit: 10_000, sharedDailyUsdLimit: 1.5 };

    // Record 12 000 tokens used today in friend's DB
    await runAsUser(limitedUser, async () => {
      getDb()
        .insert(schema.usage)
        .values({
          sessionId: null,
          purpose: "lesson",
          provider: "anthropic",
          model: "claude-opus-5-5",
          inputTokens: 8000,
          outputTokens: 4000,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          cost: 0.2,
          createdAt: Date.now(),
        })
        .run();

      const cfg = getConfig();
      expect(cfg.multiUser?.tokensToday).toBe(12_000);
      expect(cfg.multiUser?.user.sharedDailyTokenLimit).toBe(10_000);

      await expect(
        chatAs("strong", "lesson", null, {
          system: "sys",
          messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
        }),
      ).rejects.toThrow(/Дневной лимит общей модели исчерпан/);
    });
  });

  it("syncs appearance preferences per user account and backs up all multi-user databases", async () => {
    const boot = ensureAdminAccount();
    const inv = createInvite({ maxUses: 2, createdBy: boot.id });
    const u1 = registerUser({ username: "style_a", password: "password123", inviteCode: inv.code });
    const u2 = registerUser({ username: "style_b", password: "password123", inviteCode: inv.code });

    runAsUser(u1, () => {
      updateConfig({ appearance: { style: "obsidian", theme: "dark", ui: "classic" } });
      expect(getConfig().appearance).toEqual({ style: "obsidian", theme: "dark", ui: "classic" });
    });
    runAsUser(u2, () => {
      expect(getConfig().appearance).toBeNull();
      updateConfig({ appearance: { style: "paper", theme: "light" } });
      expect(getConfig().appearance).toEqual({ style: "paper", theme: "light" });
    });

    // Multi-user autoBackup backs up auth.db + every user's tutor.db
    const { autoBackup } = (await import("../scripts/backup.mjs")) as { autoBackup: (dir: string) => Promise<string | null> };
    const result = await autoBackup(process.env.TUTOR_DATA_DIR!);
    expect(result).toBeTruthy();

    const rootBackups = fs.readdirSync(path.join(process.env.TUTOR_DATA_DIR!, "backups"));
    expect(rootBackups.some((f) => f.startsWith("auth-auto-") && f.endsWith(".db"))).toBe(true);

    const u1Backups = fs.readdirSync(path.join(process.env.TUTOR_DATA_DIR!, "users", String(u1.id), "backups"));
    expect(u1Backups.some((f) => f.startsWith("auto-") && f.endsWith(".db"))).toBe(true);
    const u2Backups = fs.readdirSync(path.join(process.env.TUTOR_DATA_DIR!, "users", String(u2.id), "backups"));
    expect(u2Backups.some((f) => f.startsWith("auto-") && f.endsWith(".db"))).toBe(true);
  });

  it("isolates rate limits by client IP, blocks private customBaseUrl for non-admins, deletes users with disk cleanup, and queues CLI runs", async () => {
    // 1. Per-IP rate limiting
    const reqA = new Request("http://localhost/api/login", { headers: { "x-forwarded-for": "1.2.3.4, 10.0.0.1" } });
    const reqB = new Request("http://localhost/api/login", { headers: { "x-forwarded-for": "5.6.7.8" } });
    expect(clientIp(reqA)).toBe("1.2.3.4");
    checkRateLimit(`test:${clientIp(reqA)}`, 2);
    checkRateLimit(`test:${clientIp(reqA)}`, 2);
    expect(() => checkRateLimit(`test:${clientIp(reqA)}`, 2)).toThrow(/Слишком много попыток/);
    // Another IP is completely unaffected
    expect(() => checkRateLimit(`test:${clientIp(reqB)}`, 2)).not.toThrow();

    // 2. SSRF guard on customBaseUrl for non-admins (admins still allowed)
    const boot = ensureAdminAccount();
    const adminUser = {
      id: boot.id,
      username: boot.username,
      role: "admin" as const,
      canUseSharedModel: true,
      sharedDailyTokenLimit: null,
      sharedDailyUsdLimit: null,
      disabled: false,
    };
    const inv = createInvite({ maxUses: 1, createdBy: boot.id });
    const friend = registerUser({ username: "ssrf_test", password: "password123", inviteCode: inv.code });

    runAsUser(friend, () => {
      for (const bad of ["http://127.0.0.1:11434/v1", "http://localhost:8080/v1", "http://192.168.1.5/v1", "http://169.254.169.254/latest"]) {
        expect(() => updateConfig({ customBaseUrl: bad })).toThrow(/только публичные адреса/);
      }
      expect(() => updateConfig({ customBaseUrl: "https://api.example.com/v1" })).not.toThrow();
    });
    runAsUser(adminUser, () => {
      expect(() => updateConfig({ customBaseUrl: "http://127.0.0.1:11434/v1" })).not.toThrow();
    });

    // 3. Disk size reporting + permanent user deletion
    const userDir = path.join(process.env.TUTOR_DATA_DIR!, "users", String(friend.id));
    expect(fs.existsSync(userDir)).toBe(true);
    const beforeDelete = listUsersWithStats().find((u) => u.id === friend.id);
    expect(beforeDelete?.stats.diskBytes).toBeGreaterThan(0);

    expect(() => deleteUserAdmin(boot.id, boot.id)).toThrow(/администратора/);
    deleteUserAdmin(friend.id, boot.id);
    expect(listUsersWithStats().find((u) => u.id === friend.id)).toBeUndefined();
    expect(fs.existsSync(userDir)).toBe(false);

    // 4. CLI concurrency queue limits parallel executions and runs all in FIFO order
    let active = 0;
    let peak = 0;
    const order: number[] = [];
    await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        withCliSlot(
          "test-cli-queue",
          async () => {
            active++;
            peak = Math.max(peak, active);
            order.push(n);
            await new Promise((r) => setTimeout(r, 15));
            active--;
          },
          undefined,
          2,
        ),
      ),
    );
    expect(peak).toBe(2);
    expect(order).toEqual([1, 2, 3, 4, 5]);
  });
});
