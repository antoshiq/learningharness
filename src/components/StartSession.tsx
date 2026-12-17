"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { formatCapstoneGoal, formatDrillGoal, formatExamPrepGoal } from "@/lib/session-modes";
import type { PlanNodeView } from "@/lib/types";
import { Button, Field, inputClass, Notice, Segmented, Sheet } from "./ui";

const KIND_TITLE = { lesson: "Новый урок", practice: "Практика", review: "Повторение" } as const;
const MINUTES = [
  [15, "15 мин"],
  [25, "25 мин"],
  [45, "45 мин"],
  [90, "90 мин"],
  [0, "Без таймера"],
] as const;

const DRILL_COUNTS = [
  [5, "5 задач"],
  [7, "7 задач"],
  [10, "10 задач"],
] as const;

type SessionKind = "lesson" | "practice" | "review";
type PracticeMode = "mixed" | "drill" | "exam_prep" | "capstone";

/** Focus ritual before a session: pick focus, practice format, timebox, and optional goal. */
export function StartSession({
  topicId,
  kind,
  onClose,
  initialGoal = "",
  onStarted,
  canPractice = false,
  canReview = false,
  dueCardsCount = 0,
  immersion = false,
  plan = [],
}: {
  topicId: number;
  kind: SessionKind | null;
  onClose: () => void;
  /** Prefill the goal, e.g. with a parked question. */
  initialGoal?: string;
  /** Runs after the session is created, before navigating to it. */
  onStarted?: () => Promise<void> | void;
  /** Whether the topic has started nodes (allows switching focus to practice). */
  canPractice?: boolean;
  /** Whether the topic has due nodes (allows switching focus to tutor review). */
  canReview?: boolean;
  /** Number of FSRS flashcards due right now for this topic. */
  dueCardsCount?: number;
  /** Whether this topic/semester runs in MIT Deep Immersion pace. */
  immersion?: boolean;
  /** Plan nodes so the learner can pick a specific node for a Drill Sprint. */
  plan?: PlanNodeView[];
}) {
  const router = useRouter();
  const [selectedKind, setSelectedKind] = useState<SessionKind>("lesson");
  const [practiceMode, setPracticeMode] = useState<PracticeMode>("mixed");
  const [drillNode, setDrillNode] = useState<string>("__weak__");
  const [drillCount, setDrillCount] = useState<(typeof DRILL_COUNTS)[number][0]>(7);
  const [minutes, setMinutes] = useState<(typeof MINUTES)[number][0]>(25);
  const [goal, setGoal] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (kind) {
      setSelectedKind(kind);
      setPracticeMode(canPractice ? "mixed" : "exam_prep");
      setDrillNode("__weak__");
      setDrillCount(7);
      setGoal(initialGoal);
      setMinutes(immersion ? 45 : 25);
    }
  }, [kind, initialGoal, immersion, canPractice]);

  const focusOptions: [SessionKind, string][] = [
    ["lesson", immersion ? "Интенсив MIT" : "По плану"],
    ["practice", "Практика / Тренажёр"],
    ...(canReview ? ([["review", "Разбор долгов"]] as [SessionKind, string][]) : []),
  ];

  const start = async () => {
    if (!kind) return;
    setBusy(true);
    setError(null);
    try {
      let finalGoal = goal;
      if (selectedKind === "practice") {
        if (practiceMode === "drill") {
          const node = plan.find((n) => n.key === drillNode);
          finalGoal = formatDrillGoal({
            count: drillCount,
            target: node ? node.title : "слабые места и частые ошибки темы",
            nodeKey: node?.key,
          });
        } else if (practiceMode === "exam_prep") {
          finalGoal = formatExamPrepGoal(goal);
        } else if (practiceMode === "capstone") {
          finalGoal = formatCapstoneGoal(goal);
        }
      }
      const { id } = await api<{ id: number }>("/api/sessions", {
        body: { topicId, kind: selectedKind, goal: finalGoal, plannedMinutes: minutes || undefined },
      });
      await onStarted?.();
      router.push(`/session/${id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const drillableNodes = plan.filter((n) => n.available || n.status !== "new");

  return (
    <Sheet open={kind !== null} onClose={onClose} title={kind ? (immersion && selectedKind === "lesson" ? "Интенсивная сессия (MIT)" : KIND_TITLE[selectedKind]) : ""}>
      <div className="space-y-4">
        {focusOptions.length > 1 && (
          <div>
            <div className="mb-1 text-[13px] text-bright">Фокус сессии</div>
            <Segmented label="Фокус сессии" value={selectedKind} onChange={setSelectedKind} options={focusOptions} />
            <p className="mt-1 text-xs text-muted">
              {selectedKind === "lesson"
                ? immersion
                  ? "Сжатая интуиция + бурение слабых мест задачами + мини-Фейнман."
                  : "Репетитор ведёт дальше по графу: теория, примеры, перемешка и проверка."
                : selectedKind === "practice"
                  ? "Максимум практики: перемешка задач, скоростной тренажёр или сквозное боевое задание."
                  : "Диалоговый разбор просроченных идей с репетитором."}
            </p>
          </div>
        )}

        {selectedKind === "practice" && (
          <div className="space-y-3 rounded-md border border-border bg-bg/50 p-3">
            <div>
              <div className="mb-1 text-[13px] text-bright">Формат практики</div>
              <Segmented
                label="Формат практики"
                value={practiceMode}
                onChange={setPracticeMode}
                options={[
                  ...(canPractice ? ([["mixed", "Вперемешку"]] as [PracticeMode, string][]) : []),
                  ["drill", "Тренажёр"],
                  ["exam_prep", "По списку"],
                  ["capstone", "Боевое задание"],
                ]}
              />
              <p className="mt-1 text-xs text-muted">
                {practiceMode === "mixed"
                  ? "Задачи вперемешку по пройденным идеям без названия приёма."
                  : practiceMode === "drill"
                    ? "Скоростной спринт без длинных лекций: серия вариативных задач с мгновенной проверкой."
                    : practiceMode === "exam_prep"
                      ? "Охват всех тем и типов заданий из цели или приложенных материалов за отведённое время, без застревания."
                      : "Одна сквозная практическая задача, объединяющая 3–5 ключевых узлов темы, с защитой решения."}
              </p>
            </div>

            {practiceMode === "exam_prep" && (
              <Field label="На чём сделать акцент (необязательно)">
                <input className={inputClass} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="Например: все 12 типов заданий из приложенного файла" />
              </Field>
            )}

            {practiceMode === "drill" && (
              <>
                <div>
                  <div className="mb-1 text-xs text-muted">Что тренируем</div>
                  <select className={inputClass} value={drillNode} onChange={(e) => setDrillNode(e.target.value)} aria-label="Узел для тренажёра">
                    <option value="__weak__">Слабые места и частые ошибки</option>
                    {drillableNodes.map((n) => (
                      <option key={n.key} value={n.key}>
                        {n.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <div className="mb-1 text-xs text-muted">Количество задач в спринте</div>
                  <Segmented label="Число задач" value={drillCount} onChange={setDrillCount} options={DRILL_COUNTS} />
                </div>
              </>
            )}

            {practiceMode === "capstone" && (
              <Field label="Уточнение задачи (необязательно)">
                <input className={inputClass} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="Например: мини-сервис с Dockerfile и compose" />
              </Field>
            )}
          </div>
        )}

        <div>
          <div className="mb-1 text-[13px] text-bright">Сколько времени есть?</div>
          <Segmented label="Время на сессию" value={minutes} onChange={setMinutes} options={MINUTES} />
        </div>
        {selectedKind === "lesson" && (
          <Field label="Цель на эту сессию (необязательно)">
            <input className={inputClass} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="Разобраться с рекурсией" />
          </Field>
        )}
        <p className="text-[13px] text-muted">
          Включи на телефоне «Не беспокоить» и закрой лишние вкладки. Посторонние мысли записывай на парковку — вернёмся к ним после.
        </p>
        {dueCardsCount > 0 && topicId > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-accent/40 bg-accent-soft/50 px-3 py-2 text-xs">
            <span className="text-bright">К повторению сейчас: {dueCardsCount} карт. (~1–2 мин)</span>
            <Link href={`/review?topic=${topicId}`} onClick={onClose} className="font-medium text-accent hover:underline">
              Прогнать перед уроком →
            </Link>
          </div>
        )}
        {error && <Notice tone="bad">{error}</Notice>}
        <Button variant="primary" className="w-full" onClick={start} disabled={busy}>
          {busy ? "Открываю…" : "Начать"}
        </Button>
      </div>
    </Sheet>
  );
}
