import { apiKey, getCustomBaseUrl, getDailyLimit, getOwnCustomBaseUrl, getRoles, isUsingSharedModel, ownApiKey, roleProblem } from "../config";
import { spentSince, startOfDay, tokensSince } from "../stats";
import { getDb, schema } from "../db";
import { currentUser } from "../user-context";
import { claudeCodeProvider } from "../agent/claude-code";
import { anthropicProvider } from "./anthropic";
import { codexProvider } from "./codex";
import { antigravityProvider } from "./antigravity";
import { copilotProvider } from "./copilot";
import { mockProvider } from "./mock";
import { openAiProvider } from "./openai";
import { LlmError, type LlmProvider, type LlmRequest, type LlmResult } from "./types";
import type { ProviderId, RoleConfig } from "@/lib/types";

export function providerFor(id: ProviderId, opts?: { forceOwn?: boolean }): LlmProvider {
  const key = (p: "anthropic" | "openrouter" | "custom" | "copilot") => (opts?.forceOwn ? ownApiKey(p) : apiKey(p));
  const baseUrl = () => (opts?.forceOwn ? getOwnCustomBaseUrl() : getCustomBaseUrl());
  switch (id) {
    case "anthropic":
      return anthropicProvider(key("anthropic"));
    case "openrouter":
      return openAiProvider({
        id: "openrouter",
        connect: { baseUrl: "https://openrouter.ai/api/v1", apiKey: key("openrouter") },
        openrouter: true,
      });
    case "custom":
      return openAiProvider({ id: "custom", connect: { baseUrl: baseUrl(), apiKey: key("custom") } });
    case "claude-code":
      return claudeCodeProvider();
    case "codex":
      return codexProvider();
    case "antigravity":
      return antigravityProvider();
    case "copilot":
      return copilotProvider(opts?.forceOwn ? () => ownApiKey("copilot") : undefined);
    case "mock":
      return mockProvider();
  }
}

/** Run one model call for a role and record its token usage. */
export async function chatAs(
  roleName: "strong" | "cheap",
  purpose: string,
  sessionId: number | null,
  req: Omit<LlmRequest, "model">,
  roleOverride?: RoleConfig,
): Promise<LlmResult> {
  const role = roleOverride ?? getRoles()[roleName];
  const problem = roleProblem(role);
  if (problem) throw new LlmError(`${problem}. Открой «Настройки».`);
  const limit = role.provider === "mock" ? null : getDailyLimit();
  const todayStart = startOfDay();
  if (limit !== null) {
    const spent = spentSince(todayStart);
    if (spent >= limit) {
      throw new LlmError(
        `Дневной лимит расходов исчерпан: потрачено $${spent.toFixed(2)} из $${limit.toFixed(2)}. Завтра лимит обновится; поднять его можно в «Настройках».`,
        429,
      );
    }
  }
  // Admin-configured per-user daily quotas when using the server's shared model.
  if (role.provider !== "mock" && isUsingSharedModel()) {
    const u = currentUser();
    if (u?.sharedDailyTokenLimit !== null && u?.sharedDailyTokenLimit !== undefined) {
      const usedTokens = tokensSince(todayStart);
      if (usedTokens >= u.sharedDailyTokenLimit) {
        const fmt = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)} млн` : `${Math.round(n / 1000)} тыс.`);
        throw new LlmError(
          `Дневной лимит общей модели исчерпан (${fmt(usedTokens)} из ${fmt(u.sharedDailyTokenLimit)} токенов). Завтра лимит обновится — или подключи свой ключ в «Настройках».`,
          429,
        );
      }
    }
    if (u?.sharedDailyUsdLimit !== null && u?.sharedDailyUsdLimit !== undefined) {
      const spent = spentSince(todayStart);
      if (spent >= u.sharedDailyUsdLimit) {
        throw new LlmError(
          `Дневной лимит расходов общей модели исчерпан ($${spent.toFixed(2)} из $${u.sharedDailyUsdLimit.toFixed(2)}). Завтра лимит обновится — или подключи свой ключ в «Настройках».`,
          429,
        );
      }
    }
  }
  const result = await providerFor(role.provider).chat({ ...req, model: role.model });
  getDb()
    .insert(schema.usage)
    .values({
      sessionId,
      purpose,
      provider: role.provider,
      model: role.model,
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      cacheReadTokens: result.usage.cacheReadTokens,
      cacheWriteTokens: result.usage.cacheWriteTokens,
      cost: result.usage.cost,
      createdAt: Date.now(),
    })
    .run();
  return result;
}
