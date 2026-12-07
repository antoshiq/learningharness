"use client";

import Link from "next/link";
import { useState } from "react";
import { api, daysWord, plural } from "@/lib/api";
import { computeImmersionState, IMMERSION_PRESETS, type ImmersionPreset } from "@/lib/immersion";
import type { PlanNodeView } from "@/lib/types";
import { RecallMarkdown } from "./RecallMarkdown";
import { Badge, Button, cx, Dots, Icon, LinkButton, Notice } from "./ui";

export function ImmersionStepper({
  topicId,
  preset,
  deadlineAt,
  brief,
  plan,
  openSessionId,
  explainedCorrect,
  hasExamDone,
  semester,
  onStartLesson,
  onBriefCreated,
  onCapstone,
}: {
  topicId: number;
  preset: ImmersionPreset | null;
  deadlineAt: number | null;
  brief: string | null;
  plan: PlanNodeView[];
  openSessionId: number | null;
  explainedCorrect: number;
  hasExamDone: boolean;
  semester: { semesterId: number; moduleId: number; status: "locked" | "open" | "passed"; credit: string | null } | null;
  onStartLesson: () => void;
  onBriefCreated: () => Promise<void>;
  onCapstone?: () => void;
}) {
  const [mapBusy, setMapBusy] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [showMap, setShowMap] = useState(false);

  const state = computeImmersionState({
    hasMap: !!brief,
    plan,
    explainedCorrect,
    hasExamDone,
    isSemesterModule: !!semester,
    deadlineAt,
  });

  const examHref = semester ? `/semester/${semester.semesterId}/exam?kind=checkpoint&module=${semester.moduleId}` : `/exam?topic=${topicId}`;
  const feynmanHref = `/explain?topic=${topicId}`;
  const presetMeta = preset ? IMMERSION_PRESETS[preset] : null;

  const generateMap = async () => {
    setMapBusy(true);
    setMapError(null);
    try {
      await api(`/api/topics/${topicId}/map`, { body: {} });
      await onBriefCreated();
      setShowMap(true);
    } catch (e) {
      setMapError(e instanceof Error ? e.message : String(e));
    }
    setMapBusy(false);
  };

  return (
    <section className="enter mt-4 overflow-hidden rounded-md border border-border-strong bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="accent">Погружение MIT</Badge>
          {presetMeta && <span className="text-xs text-muted">{presetMeta.label} · {presetMeta.duration}</span>}
          {state.daysLeft !== null && (
            <span className="text-xs text-muted">
              · {daysWord(state.daysLeft)}
              {state.ideasPerDay ? ` (~${state.ideasPerDay} ${plural(state.ideasPerDay, "идея", "идеи", "идей")}/день)` : ""}
            </span>
          )}
        </div>
        <span className="text-xs text-muted tabular-nums">
          Этап {Math.min(state.completedCount + 1, 5)} из 5 · {state.current.estimate}
        </span>
      </div>

      {/* 5-phase visual pipeline */}
      <ol className="mt-3 grid grid-cols-5 gap-1.5" aria-label="Этапы глубокого погружения">
        {state.phases.map((p) => {
          const inner = (
            <div
              className={cx(
                "flex items-center gap-1.5 rounded-sm border px-2 py-1.5 text-xs transition-colors",
                p.status === "done"
                  ? "border-ok/40 bg-ok-soft/40 text-ok"
                  : p.status === "current"
                    ? "border-accent bg-accent-soft font-medium text-bright"
                    : "border-border bg-bg/40 text-muted",
              )}
              title={p.hint}
            >
              <span
                className={cx(
                  "grid size-4 shrink-0 place-items-center rounded-full text-[10px] tabular-nums",
                  p.status === "done" ? "bg-ok text-white" : p.status === "current" ? "bg-accent-strong text-accent-fg" : "bg-surface-2 text-muted",
                )}
              >
                {p.status === "done" ? "✓" : p.num}
              </span>
              <span className="min-w-0 truncate">{p.short}</span>
            </div>
          );

          if (p.id === "feynman") {
            return (
              <li key={p.id}>
                <Link href={feynmanHref} className="block hover:opacity-90">
                  {inner}
                </Link>
              </li>
            );
          }
          if (p.id === "exam") {
            return (
              <li key={p.id}>
                <Link href={examHref} className="block hover:opacity-90">
                  {inner}
                </Link>
              </li>
            );
          }
          if (p.id === "map" && brief) {
            return (
              <li key={p.id}>
                <button type="button" onClick={() => setShowMap((v) => !v)} className="block w-full text-left hover:opacity-90">
                  {inner}
                </button>
              </li>
            );
          }
          return <li key={p.id}>{inner}</li>;
        })}
      </ol>

      {/* Current step instruction & soft-rails primary action */}
      <div className="mt-3 flex flex-col gap-3 border-t border-border pt-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="text-sm font-medium text-bright">
            {state.allDone ? "Погружение пройдено — знания на удержании в FSRS" : `${state.current.num}. ${state.current.title}`}
          </div>
          <p className="mt-0.5 text-xs text-muted">{state.current.hint}</p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {state.current.id === "map" && (
            <>
              <Button variant="primary" onClick={generateMap} disabled={mapBusy}>
                {mapBusy ? (
                  <>
                    <Dots /> Собираю карту…
                  </>
                ) : (
                  <>
                    <Icon name="compass" /> Собрать карту 80/20
                  </>
                )}
              </Button>
              <Button variant="ghost" onClick={onStartLesson}>
                Сразу к срезу
              </Button>
            </>
          )}

          {(state.current.id === "probe" || state.current.id === "drill") && (
            <>
              {openSessionId ? (
                <LinkButton href={`/session/${openSessionId}`} variant="primary">
                  <Icon name="play" /> Продолжить интенсив
                </LinkButton>
              ) : (
                <Button variant="primary" onClick={onStartLesson}>
                  <Icon name="play" /> {state.current.id === "probe" ? "Пройти холодный срез" : "Начать интенсив"}
                </Button>
              )}
              {plan.length > 0 && (
                <LinkButton href={examHref} variant="ghost">
                  Сдать досрочно →
                </LinkButton>
              )}
            </>
          )}

          {state.current.id === "feynman" && (
            <>
              <LinkButton href={feynmanHref} variant="primary">
                <Icon name="note" /> Защитить по Фейнману
              </LinkButton>
              {onCapstone && (
                <Button variant="secondary" onClick={onCapstone}>
                  <Icon name="target" /> Боевое задание
                </Button>
              )}
              <LinkButton href={examHref} variant="ghost">
                Сразу на зачёт →
              </LinkButton>
            </>
          )}

          {state.current.id === "exam" && (
            <>
              <LinkButton href={examHref} variant={state.allDone ? "secondary" : "primary"}>
                <Icon name="check" /> {semester ? "Контрольная модуля" : state.allDone ? "Повторить зачёт" : "Сдать боевой зачёт"}
              </LinkButton>
              {onCapstone && (
                <Button variant="secondary" onClick={onCapstone}>
                  <Icon name="target" /> Боевое задание
                </Button>
              )}
              {state.allDone && (
                <LinkButton href="/review" variant="primary">
                  <Icon name="clock" /> Повторение FSRS
                </LinkButton>
              )}
            </>
          )}
        </div>
      </div>

      {mapError && (
        <div className="mt-3">
          <Notice tone="bad">{mapError}</Notice>
        </div>
      )}

      {brief && (
        <div className="mt-3 border-t border-border pt-2.5">
          <button
            type="button"
            onClick={() => setShowMap((v) => !v)}
            aria-expanded={showMap}
            className="flex items-center gap-1.5 text-xs text-accent hover:underline"
          >
            <Icon name="chevron" size={13} className={cx("transition-transform", showMap && "rotate-90")} />
            {showMap ? "Свернуть карту 80/20" : "Открыть карту 80/20"}
          </button>
          {showMap && (
            <div className="enter mt-2.5 rounded-sm border border-border bg-bg p-3.5">
              <RecallMarkdown text={brief} className="prose-lesson" />
            </div>
          )}
        </div>
      )}
    </section>
  );
}
