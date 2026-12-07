import { makeSessionCards } from "@/server/cards";
import { handle, intParam, json } from "@/server/http";

export const POST = (req: Request, ctx: { params: Promise<{ id: string }> }) =>
  handle(async () => {
    const id = intParam((await ctx.params).id);
    const body = (await req.json().catch(() => ({}))) as { count?: number };
    const count = Number.isFinite(body.count) ? Math.max(2, Math.min(8, Math.round(body.count!))) : 4;
    return json(await makeSessionCards(id, count));
  });
