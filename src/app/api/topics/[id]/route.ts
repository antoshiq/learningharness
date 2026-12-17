import { and, desc, eq, inArray, isNotNull, lte } from "drizzle-orm";
import { planView } from "@/server/agent/state";
import { getDb, schema } from "@/server/db";
import { handle, intParam, json } from "@/server/http";
import { listMaterials } from "@/server/materials";
import { usageTotals } from "@/server/sessions";
import { forgetTopic, topicSemester } from "@/server/semester/modules";

type Ctx = { params: Promise<{ id: string }> };

export const GET = (_req: Request, ctx: Ctx) =>
  handle(async () => {
    const id = intParam((await ctx.params).id);
    const db = getDb();
    const topic = db.select().from(schema.topics).where(eq(schema.topics.id, id)).get();
    if (!topic) return json({ error: "Тема не найдена" }, 404);

    const sessions = db
      .select({
        id: schema.sessions.id,
        kind: schema.sessions.kind,
        startedAt: schema.sessions.startedAt,
        endedAt: schema.sessions.endedAt,
        summary: schema.sessions.summary,
      })
      .from(schema.sessions)
      .where(eq(schema.sessions.topicId, id))
      .orderBy(desc(schema.sessions.id))
      .all();

    const answered = db
      .select()
      .from(schema.attempts)
      .where(and(eq(schema.attempts.topicId, id), isNotNull(schema.attempts.outcome)))
      .orderBy(desc(schema.attempts.id))
      .all()
      .filter((a) => a.outcome !== "skipped");

    // Calibration: how often the learner is right at each confidence level.
    const calibration = [1, 2, 3].map((level) => {
      const at = answered.filter((a) => a.confidence === level && a.purpose !== "predict");
      return { level, total: at.length, correct: at.filter((a) => a.outcome === "correct").length };
    });

    const mistakes = answered
      .filter((a) => a.outcome === "wrong" || a.outcome === "partial")
      .slice(0, 100)
      .map((a) => ({
        id: a.id,
        nodeKey: a.nodeKey,
        kind: a.kind,
        purpose: a.purpose,
        prompt: a.question.prompt,
        outcome: a.outcome,
        confidence: a.confidence,
        misconceptionType: a.misconceptionType,
        misconception: a.misconception,
        at: a.answeredAt ?? a.createdAt,
      }));

    const explanations = db.select().from(schema.explanations).where(eq(schema.explanations.topicId, id)).all();
    const explainedKeys = new Set<string>();
    let explainedFree = 0;
    for (const ex of explanations) {
      const ok = ex.rounds.some((r) => r.review.verdict === "correct");
      if (!ok) continue;
      if (ex.nodeKey) explainedKeys.add(ex.nodeKey);
      else explainedFree++;
    }
    const sem = topicSemester(topic.semesterModuleId);
    const hasExamDrill = !!db
      .select({ id: schema.drills.id })
      .from(schema.drills)
      .where(and(eq(schema.drills.topicId, id), eq(schema.drills.mode, "exam")))
      .get();
    const hasOralDone = !!db
      .select({ id: schema.oralExams.id })
      .from(schema.oralExams)
      .where(and(eq(schema.oralExams.topicId, id), eq(schema.oralExams.status, "done")))
      .get();
    const cardsCount = db.select({ id: schema.cards.id }).from(schema.cards).where(eq(schema.cards.topicId, id)).all().length;
    const dueCardsCount = db
      .select({ id: schema.cards.id })
      .from(schema.cards)
      .where(and(eq(schema.cards.topicId, id), lte(schema.cards.dueAt, Date.now())))
      .all().length;
    const takeaways = db
      .select()
      .from(schema.takeaways)
      .where(eq(schema.takeaways.topicId, id))
      .orderBy(desc(schema.takeaways.id))
      .all();

    return json({
      topic,
      plan: planView(db, id),
      sessions,
      mistakes,
      calibration,
      materials: listMaterials(id),
      parking: db.select().from(schema.parking).where(eq(schema.parking.topicId, id)).orderBy(desc(schema.parking.id)).all(),
      takeaways,
      dueCardsCount,
      usage: usageTotals({ topicId: id }),
      semester: sem,
      immersion: {
        explainedCorrect: explainedKeys.size + explainedFree,
        hasExamDone: !!sem?.credit || hasExamDrill || hasOralDone,
        cardsCount,
      },
    });
  });

export const PATCH = (req: Request, ctx: Ctx) =>
  handle(async () => {
    const id = intParam((await ctx.params).id);
    const db = getDb();
    const existing = db.select().from(schema.topics).where(eq(schema.topics.id, id)).get();
    if (!existing) return json({ error: "Тема не найдена" }, 404);
    const body = (await req.json()) as {
      pace?: string;
      preset?: string | null;
      deadlineAt?: number | string | null;
    };
    const patch: Partial<typeof schema.topics.$inferInsert> = { updatedAt: Date.now() };
    if (body.pace === "standard" || body.pace === "immersion") patch.pace = body.pace;
    if (body.preset !== undefined) {
      const validPresets = ["evening", "night", "weekend", "deadline"] as const;
      patch.preset = body.preset && (validPresets as readonly string[]).includes(body.preset) ? (body.preset as (typeof validPresets)[number]) : null;
    }
    if (body.deadlineAt !== undefined) {
      if (body.deadlineAt === null || body.deadlineAt === "") patch.deadlineAt = null;
      else if (typeof body.deadlineAt === "number" && Number.isFinite(body.deadlineAt)) patch.deadlineAt = Math.round(body.deadlineAt);
      else if (typeof body.deadlineAt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.deadlineAt)) {
        const [y, m, d] = body.deadlineAt.split("-").map(Number);
        patch.deadlineAt = new Date(y, m - 1, d, 23, 59, 59).getTime();
      }
    }
    db.update(schema.topics).set(patch).where(eq(schema.topics.id, id)).run();
    return json({ ok: true });
  });

export const DELETE = (_req: Request, ctx: Ctx) =>
  handle(async () => {
    const id = intParam((await ctx.params).id);
    const db = getDb();
    db.transaction((tx) => {
      const ids = tx.select({ id: schema.sessions.id }).from(schema.sessions).where(eq(schema.sessions.topicId, id)).all().map((r) => r.id);
      if (ids.length) {
        tx.delete(schema.sideMessages).where(inArray(schema.sideMessages.sessionId, ids)).run();
        tx.delete(schema.usage).where(inArray(schema.usage.sessionId, ids)).run();
      }
      tx.delete(schema.attempts).where(eq(schema.attempts.topicId, id)).run();
      tx.delete(schema.drills).where(eq(schema.drills.topicId, id)).run();
      tx.delete(schema.cards).where(eq(schema.cards.topicId, id)).run();
      tx.delete(schema.topicFiles).where(eq(schema.topicFiles.topicId, id)).run();
      tx.delete(schema.explanations).where(eq(schema.explanations.topicId, id)).run();
      tx.delete(schema.parking).where(eq(schema.parking.topicId, id)).run();
      tx.delete(schema.takeaways).where(eq(schema.takeaways.topicId, id)).run();
      tx.delete(schema.sessions).where(eq(schema.sessions.topicId, id)).run();
      tx.delete(schema.nodes).where(eq(schema.nodes.topicId, id)).run();
      tx.update(schema.briefs).set({ topicId: null }).where(eq(schema.briefs.topicId, id)).run();
      tx.delete(schema.topics).where(eq(schema.topics.id, id)).run();
    });
    // A semester module whose topic is gone is prepared again when needed.
    forgetTopic(id);
    return json({ ok: true });
  });
