import { and, eq } from "drizzle-orm";
import { createEmptyCard, fsrs, generatorParameters, Rating, type Card, type Grade } from "ts-fsrs";
import type { Db } from "./db";
import { schema } from "./db";
import { getPracticeIntensity } from "./config";
import type { FsrsCardJson, NodeStatus, Outcome } from "@/lib/types";

const scheduler = fsrs(generatorParameters({ enable_fuzz: false }));

function revive(json: FsrsCardJson): Card {
  return {
    ...json,
    due: new Date(json.due),
    last_review: json.last_review ? new Date(json.last_review) : undefined,
  } as Card;
}

/**
 * Map an answer to an FSRS grade. Hints and low confidence make a correct
 * answer count for less; a clean, confident answer counts for more.
 */
export function ratingFor(outcome: Outcome, hintsUsed: number, confidence: number | null): Grade | null {
  if (outcome === "skipped") return null;
  if (outcome === "wrong") return Rating.Again;
  if (outcome === "partial") return Rating.Hard;
  if (hintsUsed > 0 || confidence === 1) return Rating.Hard;
  if (confidence === 3) return Rating.Easy;
  return Rating.Good;
}

export function schedule(card: FsrsCardJson | null, rating: Grade, now: Date): { card: FsrsCardJson; dueAt: number } {
  const current = card ? revive(card) : createEmptyCard(now);
  const next = scheduler.next(current, now, rating).card;
  return { card: JSON.parse(JSON.stringify(next)) as FsrsCardJson, dueAt: next.due.getTime() };
}

export interface NextStatusOptions {
  hintsUsed?: number;
  confidence?: number | null;
  /** Total clean (unaided, non-guessed) correct answers on this node including the current one. */
  correctAfter?: number;
  /** How many clean confirmations are needed to promote a non-mastered node to mastered (default 1). */
  requiredConfirmations?: number;
  /** When requiredConfirmations >= 2, whether at least one clean confirmation was a non-choice format. */
  hasNonChoice?: boolean;
}

export function nextStatus(prev: NodeStatus, outcome: Outcome, opts?: NextStatusOptions): NodeStatus {
  if (outcome === "wrong") return "learning";
  if (outcome === "partial") return prev === "new" ? "learning" : prev;
  if (outcome === "correct") {
    const aided = (opts?.hintsUsed ?? 0) > 0 || opts?.confidence === 1;
    // Using a hint or guessing never certifies mastery.
    if (aided) return "learning";
    const req = opts?.requiredConfirmations ?? 1;
    const count = opts?.correctAfter ?? req;
    if (prev !== "mastered" && count < req) return "learning";
    if (prev !== "mastered" && req >= 2 && opts?.hasNonChoice === false) return "learning";
    return "mastered";
  }
  return prev;
}

/**
 * Apply a graded attempt to its plan node exactly once. Returns a short status
 * line for the model, or null if nothing changed.
 */
export function applyAttempt(db: Db, attemptId: number, now = new Date()): string | null {
  const a = db.select().from(schema.attempts).where(eq(schema.attempts.id, attemptId)).get();
  if (!a || a.masteryApplied || !a.outcome || a.outcome === "skipped") return null;
  db.update(schema.attempts).set({ masteryApplied: true }).where(eq(schema.attempts.id, attemptId)).run();
  // Predictions before explanation and foundational pit-stops never alter the target node's mastery.
  if (a.purpose === "predict" || a.purpose === "prerequisite" || !a.nodeKey || a.topicId == null) return null;

  const node = db
    .select()
    .from(schema.nodes)
    .where(and(eq(schema.nodes.topicId, a.topicId), eq(schema.nodes.key, a.nodeKey)))
    .get();
  if (!node) return null;

  if (a.purpose === "probe") {
    // Diagnostics only promote: a confident correct answer without hints marks the node as known.
    if (a.outcome !== "correct" || a.confidence === 1 || a.hintsUsed > 0 || node.status === "mastered") return null;
    return applyRating(db, node, a.outcome, a.hintsUsed, a.confidence, now, { requiredConfirmations: 1 });
  }

  let requiredConfirmations = 1;
  if (a.purpose === "check" || a.purpose === "practice") {
    const topic = db.select().from(schema.topics).where(eq(schema.topics.id, a.topicId)).get();
    let immersion = topic?.pace === "immersion";
    if (!immersion && topic?.semesterModuleId) {
      const mod = db
        .select({ semesterId: schema.semesterModules.semesterId })
        .from(schema.semesterModules)
        .where(eq(schema.semesterModules.id, topic.semesterModuleId))
        .get();
      if (mod) {
        const sem = db.select({ pace: schema.semesters.pace }).from(schema.semesters).where(eq(schema.semesters.id, mod.semesterId)).get();
        if (sem?.pace === "immersion") immersion = true;
      }
    }
    if (immersion || getPracticeIntensity() === "high") requiredConfirmations = 2;
  }

  let hasNonChoice = true;
  if (requiredConfirmations >= 2 && a.outcome === "correct") {
    const prior = db
      .select({ kind: schema.attempts.kind, hintsUsed: schema.attempts.hintsUsed, confidence: schema.attempts.confidence, outcome: schema.attempts.outcome, purpose: schema.attempts.purpose })
      .from(schema.attempts)
      .where(and(eq(schema.attempts.topicId, a.topicId), eq(schema.attempts.nodeKey, a.nodeKey)))
      .all();
    hasNonChoice = prior.some(
      (r) =>
        r.outcome === "correct" &&
        r.purpose !== "predict" &&
        (r.hintsUsed ?? 0) === 0 &&
        r.confidence !== 1 &&
        r.kind !== "choice",
    );
  }

  return applyRating(db, node, a.outcome, a.hintsUsed, a.confidence, now, { requiredConfirmations, hasNonChoice });
}

type NodeRow = typeof schema.nodes.$inferSelect;

/** Move a node's FSRS card and status by one graded answer. */
export function applyRating(
  db: Db,
  node: NodeRow,
  outcome: Outcome,
  hintsUsed: number,
  confidence: number | null,
  now = new Date(),
  opts?: { requiredConfirmations?: number; hasNonChoice?: boolean },
): string | null {
  const rating = ratingFor(outcome, hintsUsed, confidence);
  if (rating === null) return null;
  const { card, dueAt } = schedule(node.card ?? null, rating, now);
  const aided = outcome === "correct" && (hintsUsed > 0 || confidence === 1);
  // Only clean (unaided, non-guessed) correct answers advance confirmation count toward mastery.
  const nextCorrect = node.correctCount + (outcome === "correct" && !aided ? 1 : 0);
  const req = opts?.requiredConfirmations ?? 1;
  const hasNonChoice = opts?.hasNonChoice ?? true;
  const status = nextStatus(node.status, outcome, {
    hintsUsed,
    confidence,
    correctAfter: nextCorrect,
    requiredConfirmations: req,
    hasNonChoice,
  });
  db.update(schema.nodes)
    .set({
      card,
      dueAt,
      status,
      correctCount: nextCorrect,
      wrongCount: node.wrongCount + (outcome === "wrong" ? 1 : 0),
    })
    .where(eq(schema.nodes.id, node.id))
    .run();
  if (status === "mastered") return `узел ${node.key}: освоен`;
  if (aided) return `узел ${node.key}: в процессе (ответ с подсказкой или наугад — нужна самостоятельная проверка без подсказок)`;
  if (outcome === "correct" && req > 1 && nextCorrect < req) {
    return `узел ${node.key}: в процессе (подтверждений ${nextCorrect}/${req} — дай ещё одну задачу другого типа на закрепление)`;
  }
  if (outcome === "correct" && req >= 2 && !hasNonChoice) {
    return `узел ${node.key}: в процессе (все верные ответы пока только choice — дай одну проверку другого формата: cloze, code, find_bug, predict_output, parsons, math или free)`;
  }
  const label = status === "learning" ? "в процессе" : "новый";
  return `узел ${node.key}: ${label}`;
}

/** Mark a node as already known from diagnostics (initial review scheduled). */
export function initialKnownCard(now = new Date()) {
  return schedule(null, Rating.Good, now);
}
