import { getConfig, writeSecrets } from "@/server/config";
import { handle, json } from "@/server/http";
import { copilotToken, pollDeviceLogin, startDeviceLogin, type DeviceCode } from "@/server/llm/copilot";
import { userScopeKey } from "@/server/user-context";

// Sign-in in progress per user; the device code never leaves the server.
const g = globalThis as unknown as { __tutorCopilotPending?: Map<string, DeviceCode> };
const pendingMap = (g.__tutorCopilotPending ??= new Map());

/** Sign in to GitHub for Copilot: `start` shows a code to type on github.com, `poll` checks whether it was entered. */
export const POST = (req: Request) =>
  handle(async () => {
    const slot = userScopeKey("copilot");
    const { action } = (await req.json()) as { action: "start" | "poll" };
    if (action === "start") {
      const pending = await startDeviceLogin();
      pendingMap.set(slot, pending);
      return json({ userCode: pending.userCode, verificationUri: pending.verificationUri, interval: pending.interval, expiresAt: pending.expiresAt });
    }
    if (action !== "poll") throw new Error("Неизвестное действие");
    const pending = pendingMap.get(slot);
    if (!pending || pending.expiresAt < Date.now()) {
      pendingMap.delete(slot);
      throw new Error("Код входа истёк. Начни вход заново.");
    }
    const r = await pollDeviceLogin(pending.deviceCode);
    if (r.status !== "done") return json({ status: r.status });
    pendingMap.delete(slot);
    // Check that the account has Copilot before keeping the sign-in.
    await copilotToken(r.token);
    writeSecrets({ copilot: r.token });
    return json({ status: "done", config: getConfig() });
  });

/** Sign out: forget the GitHub token. */
export const DELETE = () =>
  handle(() => {
    pendingMap.delete(userScopeKey("copilot"));
    writeSecrets({ copilot: "" });
    return json(getConfig());
  });
