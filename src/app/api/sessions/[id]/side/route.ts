import { eq } from "drizzle-orm";
import { buildSideLessonContext } from "@/server/agent/context";
import { sideSystemPrompt } from "@/server/agent/prompts";
import { getDb, schema } from "@/server/db";
import { handle, intParam, sse } from "@/server/http";
import { chatAs } from "@/server/llm";
import { isText, type ChatMsg } from "@/server/llm/types";

/**
 * Side AI assistant docked next to the lesson: sees the visible lesson so far
 * (never answer keys), adapts spoiler protection to whether a question is
 * currently open, and never mutates the lesson's own history.
 */
export const POST = (req: Request, ctx: { params: Promise<{ id: string }> }) =>
  handle(async () => {
    const id = intParam((await ctx.params).id);
    const body = (await req.json()) as { text?: string; quote?: string };
    const rawQuestion = (body.text ?? "").trim();
    const rawQuote = (body.quote ?? "").trim().slice(0, 1200);
    if (!rawQuestion && !rawQuote) throw new Error("Пустой вопрос");
    const quotedBlock = rawQuote
      ? rawQuote
          .split(/\r?\n/)
          .map((l) => `> ${l}`)
          .join("\n")
      : "";
    const question = quotedBlock
      ? `${quotedBlock}\n\n${rawQuestion || "Объясни этот фрагмент подробнее."}`
      : rawQuestion;

    const db = getDb();
    const session = db.select().from(schema.sessions).where(eq(schema.sessions.id, id)).get();
    if (!session) throw new Error("Сессия не найдена");

    // Learner-visible lesson so far: never answer keys, and hide the currently open question.
    const hasPendingQuestion = !!session.pending;
    const lesson = buildSideLessonContext(session.messages, session.pending?.toolUseId ?? null);

    const prior = db.select().from(schema.sideMessages).where(eq(schema.sideMessages.sessionId, id)).orderBy(schema.sideMessages.id).all();
    const messages: ChatMsg[] = [
      { role: "user", content: [{ type: "text", text: `Фрагмент урока (для контекста):\n<урок>\n${lesson || "(урок только начался)"}\n</урок>` }] },
      { role: "assistant", content: [{ type: "text", text: "Понял контекст урока. О чём хочешь спросить?" }] },
      ...prior.slice(-14).map((m): ChatMsg => ({ role: m.role, content: [{ type: "text", text: m.text }] })),
      { role: "user", content: [{ type: "text", text: question }] },
    ];
    db.insert(schema.sideMessages).values({ sessionId: id, role: "user", text: question, createdAt: Date.now() }).run();

    return sse(async (emit) => {
      const r = await chatAs("cheap", "side", id, {
        system: sideSystemPrompt(hasPendingQuestion),
        messages,
        maxTokens: 8000,
        onText: (delta) => emit({ type: "text", delta }),
      });
      const reply = r.content.filter(isText).map((b) => b.text).join("");
      db.insert(schema.sideMessages).values({ sessionId: id, role: "assistant", text: reply, createdAt: Date.now() }).run();
    });
  });
