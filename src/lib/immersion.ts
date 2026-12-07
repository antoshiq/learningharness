import type { PlanNodeView } from "./types";

export type StudyPace = "standard" | "immersion";
export type ImmersionPreset = "evening" | "night" | "weekend" | "deadline";

export interface PresetMeta {
  id: ImmersionPreset;
  label: string;
  short: string;
  duration: string;
  targetNodes: [number, number];
  defaultMinutes: number;
  summary: string;
}

export const IMMERSION_PRESETS: Record<ImmersionPreset, PresetMeta> = {
  evening: {
    id: "evening",
    label: "За вечер",
    short: "2–3 ч",
    duration: "2–3 часа",
    targetNodes: [5, 8],
    defaultMinutes: 25,
    summary: "Жёсткое ядро Парето 80/20: 5–8 главных идей, практика, Фейнман и зачёт за один вечер.",
  },
  night: {
    id: "night",
    label: "За ночь / день",
    short: "5–6 ч",
    duration: "5–6 часов",
    targetNodes: [8, 12],
    defaultMinutes: 45,
    summary: "Режим «семестр за ночь»: полный каркас темы, бурение слабых мест, устная/текстовая защита и экзамен.",
  },
  weekend: {
    id: "weekend",
    label: "За выходные",
    short: "2–3 дня",
    duration: "2–3 дня",
    targetNodes: [12, 18],
    defaultMinutes: 45,
    summary: "Глубокое погружение за 2–3 дня: все ключевые концепты с выводом, кодом, защитой и FSRS.",
  },
  deadline: {
    id: "deadline",
    label: "К дате",
    short: "дедлайн",
    duration: "до экзамена",
    targetNodes: [8, 18],
    defaultMinutes: 25,
    summary: "Погружение с расчётом темпа до выбранной даты экзамена или собеседования.",
  },
};

export const PRESET_LIST: PresetMeta[] = [
  IMMERSION_PRESETS.evening,
  IMMERSION_PRESETS.night,
  IMMERSION_PRESETS.weekend,
  IMMERSION_PRESETS.deadline,
];

export type ImmersionPhaseId = "map" | "probe" | "drill" | "feynman" | "exam";

export interface ImmersionPhase {
  id: ImmersionPhaseId;
  num: number;
  title: string;
  short: string;
  status: "done" | "current" | "upcoming";
  hint: string;
  estimate: string;
}

export interface ImmersionState {
  phases: ImmersionPhase[];
  current: ImmersionPhase;
  completedCount: number;
  allDone: boolean;
  /** Suggested pace per day when deadlineAt is set. */
  daysLeft: number | null;
  ideasPerDay: number | null;
}

/**
 * Pure state machine for the 5-phase MIT Deep Immersion pipeline:
 * 1. Map 80/20 (brief or module guide)
 * 2. Cold Probe (diagnostic & dependency graph)
 * 3. Intensive Drill (master >= 70% of core ideas)
 * 4. Feynman Filter (explain at least 1 core idea in own words with verdict=correct)
 * 5. Final Exam + FSRS (exam/checkpoint completed)
 */
export function computeImmersionState(input: {
  hasMap: boolean;
  plan: Pick<PlanNodeView, "status">[];
  explainedCorrect: number;
  hasExamDone: boolean;
  isSemesterModule?: boolean;
  deadlineAt?: number | null;
  now?: number;
}): ImmersionState {
  const total = input.plan.length;
  const mastered = input.plan.filter((n) => n.status === "mastered").length;
  const started = input.plan.some((n) => n.status !== "new");

  const mapDone = input.hasMap || total > 0;
  const probeDone = total > 0;
  // In a semester module, the plan already exists before learning starts, so probe is considered ready once prepared.
  const drillTarget = total > 0 ? Math.max(1, Math.ceil(total * 0.7)) : 1;
  const drillDone = total > 0 && mastered >= drillTarget;
  const feynmanTarget = total >= 4 ? 2 : 1;
  const feynmanDone = input.explainedCorrect >= feynmanTarget;
  const examDone = input.hasExamDone;

  const flags: Record<ImmersionPhaseId, boolean> = {
    map: mapDone,
    probe: probeDone,
    drill: drillDone,
    feynman: feynmanDone,
    exam: examDone,
  };

  const defs: { id: ImmersionPhaseId; title: string; short: string; hint: string; estimate: string }[] = [
    {
      id: "map",
      title: "Карта 80/20",
      short: "Карта",
      hint: "Увидеть скелет темы за 5 минут: 20% идей, которые дают 80% понимания.",
      estimate: "~5 мин",
    },
    {
      id: "probe",
      title: "Холодный срез",
      short: "Срез",
      hint: input.isSemesterModule
        ? "Сверить, что из модуля ты уже знаешь, и зафиксировать план."
        : "Короткая диагностика до теории: найти пробелы и отсечь уже знакомое.",
      estimate: "~5 мин",
    },
    {
      id: "drill",
      title: "Интенсив и бурение",
      short: "Интенсив",
      hint:
        total > 0
          ? `Освоено ${mastered} из ${total} (цель до защиты: ${drillTarget}). Плотная интуиция + прицельное бурение слабых мест.`
          : "Плотная интуиция без воды + прицельное бурение слабых мест задачами.",
      estimate: started ? "~20 мин" : "~25 мин",
    },
    {
      id: "feynman",
      title: "Фильтр Фейнмана",
      short: "Фейнман",
      hint: `Объясни своими словами (текстом или голосом) ${feynmanTarget === 1 ? "главную идею" : `${feynmanTarget} ключевые идеи`} без шпаргалки (${Math.min(input.explainedCorrect, feynmanTarget)}/${feynmanTarget}).`,
      estimate: "~5 мин",
    },
    {
      id: "exam",
      title: input.isSemesterModule ? "Контрольная + FSRS" : "Боевой зачёт + FSRS",
      short: "Зачёт",
      hint: "Проверка без подсказок на время. Слабые места уйдут в повторение FSRS, чтобы знания не выветрились.",
      estimate: "~15 мин",
    },
  ];

  // First incomplete phase becomes current (soft rails: even if an earlier phase was skipped, highlight the next logical step).
  let currentIdx = defs.findIndex((d) => !flags[d.id]);
  if (currentIdx === -1) currentIdx = defs.length - 1;

  const phases: ImmersionPhase[] = defs.map((d, i) => ({
    ...d,
    num: i + 1,
    status: flags[d.id] ? "done" : i === currentIdx ? "current" : "upcoming",
  }));

  const completedCount = phases.filter((p) => p.status === "done").length;
  const allDone = completedCount === phases.length;

  let daysLeft: number | null = null;
  let ideasPerDay: number | null = null;
  if (input.deadlineAt) {
    const now = input.now ?? Date.now();
    daysLeft = Math.max(0, Math.ceil((input.deadlineAt - now) / 86_400_000));
    const remaining = Math.max(0, total - mastered);
    if (remaining > 0) ideasPerDay = Math.max(1, Math.ceil(remaining / Math.max(1, daysLeft)));
  }

  return {
    phases,
    current: phases[currentIdx],
    completedCount,
    allDone,
    daysLeft,
    ideasPerDay,
  };
}
