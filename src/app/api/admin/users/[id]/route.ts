import { deleteUserAdmin, updateUserAdmin } from "@/server/auth";
import { handleAdmin, intParam, json } from "@/server/http";
import { currentUser } from "@/server/user-context";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = (req: Request, ctx: Ctx) =>
  handleAdmin(async () => {
    const id = intParam((await ctx.params).id);
    const body = (await req.json().catch(() => ({}))) as {
      canUseSharedModel?: boolean;
      sharedDailyTokenLimit?: number | null;
      sharedDailyUsdLimit?: number | null;
      disabled?: boolean;
      newPassword?: string;
    };
    const user = updateUserAdmin(id, body, currentUser()!.id);
    return json({ user });
  });

export const DELETE = (_req: Request, ctx: Ctx) =>
  handleAdmin(async () => {
    const id = intParam((await ctx.params).id);
    deleteUserAdmin(id, currentUser()!.id);
    return json({ ok: true });
  });
