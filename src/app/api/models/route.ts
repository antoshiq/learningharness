import { PROVIDERS, SERVER_CLI_PROVIDERS } from "@/server/config";
import { handle, json } from "@/server/http";
import { providerFor } from "@/server/llm";
import { AuthError, currentUser, isMultiUser } from "@/server/user-context";
import type { ProviderId } from "@/lib/types";

export const GET = (req: Request) =>
  handle(async () => {
    const provider = new URL(req.url).searchParams.get("provider") as ProviderId;
    if (!PROVIDERS.includes(provider)) throw new Error("Неизвестный провайдер");
    const regular = isMultiUser() && currentUser()?.role === "user";
    if (regular && SERVER_CLI_PROVIDERS.has(provider)) {
      throw new AuthError("Этот провайдер доступен только администратору", 403);
    }
    return json({ models: await providerFor(provider, { forceOwn: regular }).listModels() });
  });
