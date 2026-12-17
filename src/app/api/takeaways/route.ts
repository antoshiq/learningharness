import { eq } from "drizzle-orm";
import { getDb, schema } from "@/server/db";
import { handle, json } from "@/server/http";

export const POST = (req: Request) =>
  handle(async () => {
    const b = (await req.json()) as { topicId: number; sessionId?: number; nodeKey?: string | null; text?: string };
    const topicId = Number(b.topicId);
    if (!Number.isInteger(topicId) || topicId <= 0) throw new Error("Некорректная тема");
    const text = (b.text ?? "").trim();
    if (!text) throw new Error("Пустое правило");
    const nodeKey = typeof b.nodeKey === "string" && b.nodeKey.trim() ? b.nodeKey.trim().slice(0, 100) : null;
    const row = getDb()
      .insert(schema.takeaways)
      .values({
        topicId,
        sessionId: b.sessionId ? Number(b.sessionId) : null,
        nodeKey,
        text: text.slice(0, 500),
        createdAt: Date.now(),
      })
      .returning()
      .get();
    return json(row);
  });

export const PATCH = (req: Request) =>
  handle(async () => {
    const b = (await req.json()) as { id: number; remove?: boolean };
    const id = Number(b.id);
    if (!Number.isInteger(id) || id <= 0) throw new Error("Некорректный идентификатор");
    if (b.remove) {
      getDb().delete(schema.takeaways).where(eq(schema.takeaways.id, id)).run();
    }
    return json({ ok: true });
  });
