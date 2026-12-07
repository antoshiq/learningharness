import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { computeImmersionState } from "@/lib/immersion";
import { formatCapstoneGoal, formatDrillGoal } from "@/lib/session-modes";
import { sideSystemPrompt, systemPrompt } from "@/server/agent/prompts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tutor-immersion-"));
process.env.TUTOR_DATA_DIR = dir;
process.env.TUTOR_SECRETS_FILE = path.join(dir, "secrets.json");
process.env.TUTOR_MOCK = "1";

let dbmod: typeof import("@/server/db");
let stateMod: typeof import("@/server/agent/state");
let semMod: typeof import("@/server/semester");
let sessMod: typeof import("@/server/sessions");

beforeAll(async () => {
  dbmod = await import("@/server/db");
  stateMod = await import("@/server/agent/state");
  semMod = await import("@/server/semester");
  sessMod = await import("@/server/sessions");
});

describe("MIT Deep Immersion state machine", () => {
  it("progresses cleanly through all 5 phases and computes deadline pace", () => {
    const now = Date.UTC(2026, 11, 1);
    const deadlineAt = now + 4 * 86_400_000;

    // Phase 1: map
    const s1 = computeImmersionState({ hasMap: false, plan: [], explainedCorrect: 0, hasExamDone: false, deadlineAt, now });
    expect(s1.current.id).toBe("map");
    expect(s1.completedCount).toBe(0);
    expect(s1.daysLeft).toBe(4);

    // Phase 2: cold probe
    const s2 = computeImmersionState({ hasMap: true, plan: [], explainedCorrect: 0, hasExamDone: false, deadlineAt, now });
    expect(s2.current.id).toBe("probe");
    expect(s2.completedCount).toBe(1);

    // Phase 3: intensive drill
    const plan = [{ status: "mastered" as const }, { status: "learning" as const }, { status: "new" as const }, { status: "new" as const }];
    const s3 = computeImmersionState({ hasMap: true, plan, explainedCorrect: 0, hasExamDone: false, deadlineAt, now });
    expect(s3.current.id).toBe("drill");
    expect(s3.ideasPerDay).toBe(1); // 3 remaining over 4 days -> 1/day

    // Phase 4: Feynman filter once >= 70% mastered (3 of 4)
    const masteredPlan = [{ status: "mastered" as const }, { status: "mastered" as const }, { status: "mastered" as const }, { status: "learning" as const }];
    const s4 = computeImmersionState({ hasMap: true, plan: masteredPlan, explainedCorrect: 1, hasExamDone: false });
    expect(s4.current.id).toBe("feynman");

    // Phase 5: final exam once 2 ideas explained (for plan.length >= 4)
    const s5 = computeImmersionState({ hasMap: true, plan: masteredPlan, explainedCorrect: 2, hasExamDone: false });
    expect(s5.current.id).toBe("exam");
    expect(s5.allDone).toBe(false);

    // Complete
    const done = computeImmersionState({ hasMap: true, plan: masteredPlan, explainedCorrect: 2, hasExamDone: true });
    expect(done.allDone).toBe(true);
    expect(done.completedCount).toBe(5);
  });
});

describe("MIT Deep Immersion prompt & persistence", () => {
  it("injects MIT immersion instructions only when pace is immersion", () => {
    const imm = systemPrompt("lesson", "topic", "detailed", { pace: "immersion", preset: "night" });
    expect(imm).toContain("Режим глубокого погружения (метод MIT / Ultralearning)");
    expect(imm).toContain("Точечное бурение");
    expect(imm).toContain("За ночь / день");

    const std = systemPrompt("lesson", "topic", "balanced", { pace: "standard" });
    expect(std).not.toContain("Режим глубокого погружения");

    const rev = systemPrompt("review", "topic", "balanced", { pace: "immersion", preset: "evening" });
    expect(rev).not.toContain("Режим глубокого погружения");
  });

  it("persists semester immersion pace and propagates it to module topics", () => {
    const db = dbmod.getDb();
    const { schema } = dbmod;
    const semId = semMod.createSemester({ request: "Линейная алгебра", weeks: 6, hoursPerWeek: 8, pace: "immersion" });
    const view = semMod.getSemesterView(semId);
    expect(view.studyPace).toBe("immersion");

    // Attach a module + topic and verify effective pace inherits semester immersion
    const now = Date.now();
    const mod = db
      .insert(schema.semesterModules)
      .values({ semesterId: semId, idx: 1, part: "", title: "Матрицы", summary: "", hours: 4, kind: "regular", sections: [] })
      .returning()
      .get();
    const topic = db
      .insert(schema.topics)
      .values({ title: "Матрицы", semesterModuleId: mod.id, pace: "standard", createdAt: now, updatedAt: now })
      .returning()
      .get();
    db.update(schema.semesterModules).set({ topicId: topic.id }).where(eq(schema.semesterModules.id, mod.id)).run();

    expect(stateMod.topicEffectivePace(db, topic).pace).toBe("immersion");
    const modCard = sessMod.listTopics().find((t) => t.id === topic.id);
    expect(modCard?.pace).toBe("immersion");
    expect(modCard?.semester?.pace).toBe("immersion");

    // Switching semester to standard immediately switches module effective pace back
    semMod.updateSemester(semId, { pace: "standard" });
    expect(semMod.getSemesterView(semId).studyPace).toBe("standard");
    expect(stateMod.topicEffectivePace(db, topic).pace).toBe("standard");

    // Standalone topic keeps its own immersion preset
    const sprint = db
      .insert(schema.topics)
      .values({ title: "Графы за ночь", pace: "immersion", preset: "night", createdAt: now, updatedAt: now })
      .returning()
      .get();
    const listed = sessMod.listTopics().find((t) => t.id === sprint.id);
    expect(listed?.pace).toBe("immersion");
    expect(listed?.preset).toBe("night");
  });

  it("enforces 2 clean confirmations for mastery in immersion/high-practice mode and blocks hints/guesses", async () => {
    const { applyAttempt } = await import("@/server/mastery");
    const db = dbmod.getDb();
    const { schema } = dbmod;
    const now = Date.now();
    const topic = db.insert(schema.topics).values({ title: "SQL JOIN", pace: "immersion", createdAt: now, updatedAt: now }).returning().get();
    db.insert(schema.nodes).values({ topicId: topic.id, key: "inner-join", title: "INNER JOIN", deps: [], status: "new", orderIdx: 0 }).run();
    const session = db.insert(schema.sessions).values({ topicId: topic.id, kind: "lesson", messages: [], startedAt: now }).returning().get();

    const makeAttempt = (opts: { hintsUsed?: number; confidence?: 1 | 2 | 3 }) =>
      db
        .insert(schema.attempts)
        .values({
          sessionId: session.id,
          topicId: topic.id,
          nodeKey: "inner-join",
          toolUseId: `tu_${Math.random()}`,
          purpose: "check",
          kind: "code",
          question: { purpose: "check", kind: "code", prompt: "Write JOIN" },
          outcome: "correct",
          hintsUsed: opts.hintsUsed ?? 0,
          confidence: opts.confidence ?? 2,
          createdAt: now,
          answeredAt: now,
        })
        .returning()
        .get();

    // 1st attempt with hint -> stays learning
    const a1 = makeAttempt({ hintsUsed: 1, confidence: 2 });
    expect(applyAttempt(db, a1.id)).toContain("подсказкой");
    expect(db.select().from(schema.nodes).where(eq(schema.nodes.topicId, topic.id)).get()!.status).toBe("learning");

    // 2nd attempt guessed (confidence 1) -> still stays learning!
    const a2 = makeAttempt({ hintsUsed: 0, confidence: 1 });
    expect(applyAttempt(db, a2.id)).toContain("подсказкой или наугад");
    expect(db.select().from(schema.nodes).where(eq(schema.nodes.topicId, topic.id)).get()!.status).toBe("learning");

    // Clean attempt on a brand-new node -> 1/2 stays learning, 2nd clean -> mastered
    db.insert(schema.nodes).values({ topicId: topic.id, key: "left-join", title: "LEFT JOIN", deps: [], status: "new", orderIdx: 1 }).run();
    const clean1 = db
      .insert(schema.attempts)
      .values({
        sessionId: session.id,
        topicId: topic.id,
        nodeKey: "left-join",
        toolUseId: `tu_${Math.random()}`,
        purpose: "check",
        kind: "predict_output",
        question: { purpose: "check", kind: "predict_output", prompt: "Output?" },
        outcome: "correct",
        hintsUsed: 0,
        confidence: 3,
        createdAt: now,
        answeredAt: now,
      })
      .returning()
      .get();
    expect(applyAttempt(db, clean1.id)).toContain("1/2");
    expect(db.select().from(schema.nodes).where(eq(schema.nodes.key, "left-join")).get()!.status).toBe("learning");

    const clean2 = db
      .insert(schema.attempts)
      .values({
        sessionId: session.id,
        topicId: topic.id,
        nodeKey: "left-join",
        toolUseId: `tu_${Math.random()}`,
        purpose: "check",
        kind: "code",
        question: { purpose: "check", kind: "code", prompt: "Write LEFT JOIN" },
        outcome: "correct",
        hintsUsed: 0,
        confidence: 3,
        createdAt: now,
        answeredAt: now,
      })
      .returning()
      .get();
    expect(applyAttempt(db, clean2.id)).toContain("освоен");
    expect(db.select().from(schema.nodes).where(eq(schema.nodes.key, "left-join")).get()!.status).toBe("mastered");
  });

  it("injects drill sprint, capstone, warm-up, interleaving and spoiler-aware side prompts", () => {
    const drillPrompt = systemPrompt("practice", "topic", "balanced", {
      sessionGoal: formatDrillGoal({ count: 7, target: "INNER JOIN", nodeKey: "inner-join" }),
    });
    expect(drillPrompt).toContain("Тренажёр / Набить руку");
    expect(drillPrompt).toContain("ровно 7 коротких");
    expect(drillPrompt).toContain("inner-join");

    const capPrompt = systemPrompt("practice", "topic", "balanced", {
      sessionGoal: formatCapstoneGoal("Мини-сервис Docker"),
    });
    expect(capPrompt).toContain("Боевое задание");
    expect(capPrompt).toContain("Мини-сервис Docker");

    const lessonHigh = systemPrompt("lesson", "topic", "balanced", { practiceIntensity: "high" });
    expect(lessonHigh).toContain("Авто-перемешка (Interleaving)");
    expect(lessonHigh).toContain("Разогрев (Warm-up)");
    expect(lessonHigh).toContain("Высокая доля практики");

    expect(sideSystemPrompt(true)).toContain("ЗАЩИТА ОТ СПОЙЛЕРОВ АКТИВНА");
    expect(sideSystemPrompt(false)).toContain("открытого вопроса нет");
  });

  it("computes confidence calibration cues, session-end FSRS cards, weakNodes stats, and MIT brief conversion", async () => {
    const { calibrationCue } = stateMod;
    expect(
      calibrationCue([
        { outcome: "wrong", confidence: 3, purpose: "check" },
        { outcome: "wrong", confidence: 3, purpose: "check" },
        { outcome: "correct", confidence: 3, purpose: "check" },
      ]),
    ).toContain("уверенные ошибки");
    expect(
      calibrationCue([
        { outcome: "correct", confidence: 1, purpose: "check" },
        { outcome: "correct", confidence: 1, purpose: "check" },
        { outcome: "correct", confidence: 1, purpose: "check" },
        { outcome: "correct", confidence: 1, purpose: "check" },
      ]),
    ).toContain("занижает самооценку");
    expect(calibrationCue([{ outcome: "correct", confidence: 3, purpose: "check" }])).toBeNull();

    // Session-end FSRS cards
    const { makeSessionCards, dueCards } = await import("@/server/cards");
    const { getStats } = await import("@/server/stats");
    const db = dbmod.getDb();
    const { schema } = dbmod;
    const now = Date.now();
    const topic = db.insert(schema.topics).values({ title: "Сложение и графы", pace: "immersion", createdAt: now, updatedAt: now }).returning().get();
    db.insert(schema.nodes)
      .values({ topicId: topic.id, key: "add", title: "Сложение", deps: [], status: "learning", wrongCount: 3, correctCount: 1, orderIdx: 0 })
      .run();
    const s = db
      .insert(schema.sessions)
      .values({
        topicId: topic.id,
        kind: "lesson",
        messages: [],
        startedAt: now - 60_000,
        endedAt: now,
        summary: { learned: ["База"], weak: ["Переполнение"], next: "Графы" },
      })
      .returning()
      .get();
    db.insert(schema.attempts)
      .values({
        sessionId: s.id,
        topicId: topic.id,
        nodeKey: "add",
        toolUseId: `tu_weak_${Math.random()}`,
        purpose: "check",
        kind: "choice",
        question: { purpose: "check", kind: "choice", prompt: "2+2?", options: ["3", "4"], correct_option: 1 },
        outcome: "wrong",
        confidence: 3,
        misconception: "Перепутал с умножением",
        createdAt: now,
        answeredAt: now,
      })
      .run();

    const cardsRes = await makeSessionCards(s.id, 4);
    expect(cardsRes.topicId).toBe(topic.id);
    expect(cardsRes.added).toBeGreaterThanOrEqual(2);
    expect(dueCards(topic.id).length).toBeGreaterThanOrEqual(2);

    const stats = getStats(null, now);
    expect(stats.weakNodes?.some((w) => w.topicId === topic.id && w.nodeKey === "add" && w.confidentWrong >= 1)).toBe(true);

    // Brief -> MIT immersion topic seamlessly skips Phase 1 (hasMap = true)
    const { briefToTopic } = await import("@/server/brief");
    const briefRow = db
      .insert(schema.briefs)
      .values({ kind: "topic", title: "Redis", source: "Redis", depth: 5, text: "## Суть\nКэш в памяти", files: [], expansions: {}, createdAt: now })
      .returning()
      .get();
    const convertedId = briefToTopic(briefRow.id);
    const converted = db.select().from(schema.topics).where(eq(schema.topics.id, convertedId)).get()!;
    expect(converted.pace).toBe("immersion");
    expect(converted.brief).toContain("Кэш в памяти");
  });
});
