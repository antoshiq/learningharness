import { revokeInvite } from "@/server/auth";
import { handleAdmin, intParam, json } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

export const DELETE = (_req: Request, ctx: Ctx) =>
  handleAdmin(async () => {
    const id = intParam((await ctx.params).id);
    revokeInvite(id);
    return json({ ok: true });
  });
