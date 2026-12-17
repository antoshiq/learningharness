/**
 * Structured session focus modes encoded cleanly inside `sessions.goal`, so
 * Drill Sprints and Mini-Capstones work without extra DB columns and stay
 * human-readable in session history and prompts.
 */

export interface DrillConfig {
  type: "drill";
  count: number;
  target: string;
  nodeKey?: string;
}

export interface CapstoneConfig {
  type: "capstone";
  focus?: string;
}

export interface ExamPrepConfig {
  type: "exam_prep";
  focus?: string;
}

export type SpecialSessionMode = DrillConfig | CapstoneConfig | ExamPrepConfig | null;

const DRILL_RE = /^\[Тренажёр:\s*(\d+)\s*задач(?:и|а)?(?:\s*·\s*([^\]]+))?\]\s*(.*)$/i;
const CAPSTONE_RE = /^\[Боевое задание\]\s*(.*)$/i;
const EXAM_PREP_RE = /^\[(?:По списку|К контрольной)\]\s*(.*)$/i;

export function formatDrillGoal(opts: { count: number; target: string; nodeKey?: string }): string {
  const n = Math.max(3, Math.min(15, Math.round(opts.count)));
  const keyTag = opts.nodeKey ? ` · ${opts.nodeKey}` : "";
  return `[Тренажёр: ${n} задач${keyTag}] ${opts.target.trim()}`;
}

export function formatCapstoneGoal(focus?: string): string {
  return focus?.trim() ? `[Боевое задание] ${focus.trim()}` : "[Боевое задание] Сквозная практическая задача по всей теме";
}

export function formatExamPrepGoal(focus?: string): string {
  return focus?.trim() ? `[По списку] ${focus.trim()}` : "[По списку] Охват всех тем и типов задач из материалов";
}

export function parseSessionMode(goal: string | null | undefined): SpecialSessionMode {
  const g = (goal ?? "").trim();
  if (!g) return null;
  const dm = DRILL_RE.exec(g);
  if (dm) {
    return {
      type: "drill",
      count: Number(dm[1]) || 7,
      nodeKey: dm[2]?.trim() || undefined,
      target: dm[3]?.trim() || "слабые места",
    };
  }
  const cm = CAPSTONE_RE.exec(g);
  if (cm) {
    return {
      type: "capstone",
      focus: cm[1]?.trim() || undefined,
    };
  }
  const em = EXAM_PREP_RE.exec(g);
  if (em) {
    return {
      type: "exam_prep",
      focus: em[1]?.trim() || undefined,
    };
  }
  return null;
}
