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

    // 2nd attempt guessed (confidence 1) -> still stays learning AND does not inflate correctCount!
    const a2 = makeAttempt({ hintsUsed: 0, confidence: 1 });
    expect(applyAttempt(db, a2.id)).toContain("подсказкой или наугад");
    const afterAided = db.select().from(schema.nodes).where(eq(schema.nodes.key, "inner-join")).get()!;
    expect(afterAided.status).toBe("learning");
    expect(afterAided.correctCount).toBe(0);

    // 3rd attempt (first clean) -> 1/2 stays learning, NOT promoted via prior guesses
    const a3 = makeAttempt({ hintsUsed: 0, confidence: 2 });
    expect(applyAttempt(db, a3.id)).toContain("1/2");
    expect(db.select().from(schema.nodes).where(eq(schema.nodes.key, "inner-join")).get()!.status).toBe("learning");

    // 4th attempt (second clean) -> mastered
    const a4 = makeAttempt({ hintsUsed: 0, confidence: 3 });
    expect(applyAttempt(db, a4.id)).toContain("освоен");
    expect(db.select().from(schema.nodes).where(eq(schema.nodes.key, "inner-join")).get()!.status).toBe("mastered");

    // Two clean choice-only attempts stay learning until a non-choice format confirms mastery
    db.insert(schema.nodes).values({ topicId: topic.id, key: "outer-join", title: "OUTER JOIN", deps: [], status: "new", orderIdx: 2 }).run();
    const makeKindAttempt = (nodeKey: string, kind: "choice" | "free") =>
      db
        .insert(schema.attempts)
        .values({
          sessionId: session.id,
          topicId: topic.id,
          nodeKey,
          toolUseId: `tu_${Math.random()}`,
          purpose: "check",
          kind,
          question: kind === "choice" ? { purpose: "check", kind: "choice", prompt: "?", options: ["a", "b"], correct_option: 0 } : { purpose: "check", kind: "free", prompt: "Explain" },
          outcome: "correct",
          hintsUsed: 0,
          confidence: 3,
          createdAt: now,
          answeredAt: now,
        })
        .returning()
        .get();
    expect(applyAttempt(db, makeKindAttempt("outer-join", "choice").id)).toContain("1/2");
    expect(applyAttempt(db, makeKindAttempt("outer-join", "choice").id)).toContain("только choice");
    expect(db.select().from(schema.nodes).where(eq(schema.nodes.key, "outer-join")).get()!.status).toBe("learning");
    expect(applyAttempt(db, makeKindAttempt("outer-join", "free").id)).toContain("освоен");
    expect(db.select().from(schema.nodes).where(eq(schema.nodes.key, "outer-join")).get()!.status).toBe("mastered");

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

  it("masks active pending question from side chat, computes mode-aware active timer, prioritizes session goal, and snapshots repos for 80/20 map", async () => {
    const { buildSideLessonContext } = await import("@/server/agent/context");
    const { answerResultText } = await import("@/server/agent/run");
    const { formatExamPrepGoal } = await import("@/lib/session-modes");
    const { repoSnapshotForMap } = await import("@/server/repo/pick");

    // 1. Side-chat context masks the currently pending question while preserving past Qs and prose
    const sideCtx = buildSideLessonContext(
      [
        { role: "assistant", content: [{ type: "text", text: "Разбираем идею." }, { type: "tool_use", id: "q_old", name: "ask_question", input: { prompt: "Старый вопрос", options: ["A", "B"] } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "q_old", content: "ok" }] },
        {
          role: "assistant",
          content: [
            { type: "text", text: "Следующий шаг." },
            { type: "tool_use", id: "q_open", name: "ask_question", input: { prompt: "СЕКРЕТНОЕ УСЛОВИЕ", options: ["Верно", "Неверно"], code: "def secret(): pass" } },
          ],
        },
      ],
      "q_open",
    );
    expect(sideCtx).toContain("Старый вопрос");
    expect(sideCtx).toContain("условие скрыто");
    expect(sideCtx).not.toContain("СЕКРЕТНОЕ УСЛОВИЕ");
    expect(sideCtx).not.toContain("def secret()");

    // 2. answerResultText includes grade_answer cue, confident-error cue, and side-chat cue
    const resTxt = answerResultText(
      42,
      { purpose: "check", kind: "choice", prompt: "?", options: ["x", "y"], correct_option: 1 },
      { choice: 0, confidence: 3 },
      "wrong",
      { sideChatCount: 2 },
    );
    expect(resTxt).toContain("Обязательно вызови grade_answer");
    expect(resTxt).toContain("Уверенная ошибка (3/3)");
    expect(resTxt).toContain("обращался в боковой чат (2 сообщ.)");

    // 3. Active session timer excludes overnight breaks and adapts to normal vs exam_prep mode
    const base = 1_700_000_000_000;
    const min = 60_000;
    const activeMin = stateMod.activeSessionMinutes(
      base,
      [base + 10 * min, base + 20 * min, base + 12 * 60 * min, base + 12 * 60 * min + 5 * min],
      base + 12 * 60 * min + 10 * min,
    );
    expect(activeMin).toBe(30);

    expect(stateMod.sessionTimeCue({ activeMinutes: 20, plannedMinutes: null, isExamPrep: false })).toBeNull();
    const normalMid = stateMod.sessionTimeCue({ activeMinutes: 20, plannedMinutes: 45, isExamPrep: false })!;
    expect(normalMid).toBe("[время] активно ~20 мин из 45.");
    expect(stateMod.sessionTimeCue({ activeMinutes: 42, plannedMinutes: 45, isExamPrep: false })).toContain("не начинай большой новый узел");
    expect(stateMod.sessionTimeCue({ activeMinutes: 47, plannedMinutes: 45, isExamPrep: false })).toContain("предложи завершить сессию");

    expect(stateMod.sessionTimeCue({ activeMinutes: 22, plannedMinutes: 45, isExamPrep: true })).toContain("не застрять на одном пункте");
    expect(stateMod.sessionTimeCue({ activeMinutes: 36, plannedMinutes: 45, isExamPrep: true })).toContain("ещё не затронуты");

    // 4. Explicit session goal suppresses forced Warm-up, and exam_prep prompt activates
    const db = dbmod.getDb();
    const { schema } = dbmod;
    const now = Date.now();
    const topic = db.insert(schema.topics).values({ title: "Алгоритмы", pace: "immersion", createdAt: now, updatedAt: now }).returning().get();
    db.insert(schema.nodes).values({ topicId: topic.id, key: "sort", title: "Сортировки", deps: [], status: "mastered", orderIdx: 0 }).run();
    const sGoal = db
      .insert(schema.sessions)
      .values({ topicId: topic.id, kind: "lesson", goal: "Разобрать графы по конспекту", messages: [], startedAt: now })
      .returning()
      .get();
    const stGoal = stateMod.initialState(db, sGoal.id);
    expect(stGoal).toContain("Приоритет этой сессии");
    expect(stGoal).not.toContain("Разогрев (Warm-up):");

    const sPlain = db
      .insert(schema.sessions)
      .values({ topicId: topic.id, kind: "lesson", goal: "", messages: [], startedAt: now })
      .returning()
      .get();
    expect(stateMod.initialState(db, sPlain.id)).toContain("Разогрев (Warm-up):");

    const examPrompt = systemPrompt("practice", "topic", "balanced", { sessionGoal: formatExamPrepGoal("12 задач") });
    expect(examPrompt).toContain("По списку / Подготовка к контрольной");
    expect(examPrompt).toContain("Охват важнее застревания");

    // 5. Repo snapshot for 80/20 map grounds overview in real project files
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), "tutor-map-repo-"));
    try {
      fs.writeFileSync(path.join(tmpRepo, "README.md"), "# Sample App\nDemo project.\n");
      fs.writeFileSync(path.join(tmpRepo, "main.py"), "def run():\n    return 42\n");
      const snap = await repoSnapshotForMap(tmpRepo);
      expect(snap).toContain("README.md");
      expect(snap).toContain("main.py");
      expect(snap).toContain("def run()");
      expect(await repoSnapshotForMap(path.join(tmpRepo, "missing"))).toBeNull();
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });

  it("supports cloze validation, prerequisite detours without penalizing main nodes, blank-page retrieval after long break, and personal takeaways in state and notes", async () => {
    const { executeTool } = await import("@/server/agent/tools");
    const { applyAttempt } = await import("@/server/mastery");
    const { notesContext } = await import("@/server/notes");
    const db = dbmod.getDb();
    const { schema } = dbmod;
    const now = Date.now();

    const topic = db.insert(schema.topics).values({ title: "Структуры данных", pace: "immersion", createdAt: now, updatedAt: now }).returning().get();
    db.insert(schema.nodes).values({ topicId: topic.id, key: "hash", title: "Хэш-таблицы", deps: [], status: "learning", orderIdx: 0 }).run();

    // Past session ended 12 hours ago -> triggers blank-page retrieval ("Чистый лист")
    db.insert(schema.sessions)
      .values({
        topicId: topic.id,
        kind: "lesson",
        messages: [],
        startedAt: now - 13 * 3600_000,
        endedAt: now - 12 * 3600_000,
        summary: { learned: ["Массивы"], weak: ["Коллизии"], next: "Хэш-таблицы" },
      })
      .run();

    // Personal takeaway ("Мои грабли")
    db.insert(schema.takeaways)
      .values({ topicId: topic.id, nodeKey: "hash", text: "Для безопасного чтения ключа используй .get(), а не []", createdAt: now })
      .run();

    const sNew = db
      .insert(schema.sessions)
      .values({ topicId: topic.id, kind: "lesson", goal: "", messages: [], startedAt: now })
      .returning()
      .get();

    const init = stateMod.initialState(db, sNew.id);
    expect(init).toContain("«Чистый лист» после паузы >8 ч");
    expect(init).toContain("Личные правила ученика («Мои грабли»");
    expect(init).toContain("Для безопасного чтения ключа используй .get(), а не []");

    const notesCtx = notesContext(topic.id);
    expect(notesCtx).toContain("Личные правила ученика («Мои грабли»");
    expect(notesCtx).toContain("[hash] Для безопасного чтения ключа используй .get(), а не []");

    // Cloze validation in ask_question
    const ctx = { db, session: sNew, topic };
    const badCloze = executeTool(ctx, "ask_question", "t_bad", {
      node_key: "hash",
      purpose: "check",
      kind: "cloze",
      prompt: "Заполни",
      template: "x = d.___(k) + ___",
      blanks: ["get"],
    });
    expect(badCloze.isError).toBe(true);

    const okCloze = executeTool(ctx, "ask_question", "t_ok", {
      node_key: "hash",
      purpose: "check",
      kind: "cloze",
      prompt: "Заполни",
      language: "python",
      template: "def f(d, k): return d.___(k, ___)",
      blanks: ["get", "None"],
      tests: "assert f({}, 'a') is None",
    });
    expect(okCloze.isError).toBeFalsy();
    expect(okCloze.pendingAttemptId).toBeGreaterThan(0);

    // Prerequisite detour allowed without node_key and never alters main node mastery
    const detour = executeTool(ctx, "ask_question", "t_det", {
      purpose: "prerequisite",
      kind: "cloze",
      prompt: "Пит-стоп на базу",
      template: "Метод безопасного чтения: ___",
      blanks: ["get"],
    });
    expect(detour.isError).toBeFalsy();
    const detAttemptId = detour.pendingAttemptId!;
    db.update(schema.attempts)
      .set({ outcome: "wrong", answeredAt: now })
      .where(eq(schema.attempts.id, detAttemptId))
      .run();
    expect(applyAttempt(db, detAttemptId)).toBeNull();
    expect(db.select().from(schema.nodes).where(eq(schema.nodes.key, "hash")).get()!.wrongCount).toBe(0);

    // Prompt rules include fading ladder, prerequisite detour, and solution-review with true-valid cases
    const p = systemPrompt("lesson", "topic", "balanced", { pace: "immersion", practiceIntensity: "high" });
    expect(p).toContain("Пит-стоп на базу");
    expect(p).toContain("cloze (заполни пропуски)");
    expect(p).toContain("Проверь чужое решение");
    expect(p).toContain("25–35%");
  });
});
