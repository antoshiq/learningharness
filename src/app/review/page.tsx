"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { DailyGoalPill } from "@/components/DailyGoalPill";
import { Drill, ResultCells, type DrillResult } from "@/components/Drill";
import { MistakesPanel } from "@/components/MistakesPanel";
import { StartSession } from "@/components/StartSession";
import { Button, Card, Count, cx, Icon, Kbd, KeyHandler, LinkButton, Loading, Notice, Page, PanelTitle, StatusItem, TopNav } from "@/components/ui";
import { notifyChanged } from "@/components/workbench-context";
import { api, plural } from "@/lib/api";
import type { DrillItem, TutorReview } from "@/lib/types";

type Stage = "intro" | "drill" | "end";
type Filter = "all" | "review" | "mistakes";
type View = "queue" | "mistakes";

export default function ReviewPage() {
  const [topic, setTopic] = useState<number | null | undefined>(undefined);
  const [view, setView] = useState<View>("queue");
  const [data, setData] = useState<{ items: DrillItem[]; tutorOnly: TutorReview[]; counts?: { review: number; mistakes: number } } | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [mistakeTotal, setMistakeTotal] = useState<number | null>(null);
  const [mistakesDrilling, setMistakesDrilling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage>("intro");
  const [quickSlice, setQuickSlice] = useState<number | null>(null);
  const autoQuickRef = useRef(false);
  const [results, setResults] = useState<DrillResult[]>([]);
  const [tutor, setTutor] = useState<number | null>(null);

  const load = useCallback(async (t: number | null) => {
    setError(null);
    try {
      const r = await api<{ items: DrillItem[]; tutorOnly: TutorReview[]; counts?: { review: number; mistakes: number } }>(`/api/practice?mode=today${t ? `&topic=${t}` : ""}`);
      setData(r);
      if (r.counts) setMistakeTotal(r.counts.mistakes);
      if (autoQuickRef.current && r.items.length > 0) {
        autoQuickRef.current = false;
        setQuickSlice(3);
        setResults([]);
        setStage("drill");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const t = Number(q.get("topic")) || null;
    if (q.get("view") === "mistakes") setView("mistakes");
    if (q.get("quick") === "1") {
      autoQuickRef.current = true;
      q.delete("quick");
      const next = q.toString();
      window.history.replaceState(null, "", next ? `/review?${next}` : "/review");
    }
    setTopic(t);
    load(t);
  }, [load]);

  const allItems = data?.items ?? [];
  const reviewCount = data?.counts?.review ?? allItems.filter((i) => i.source !== "mistake").length;
  const mistakeCount = data?.counts?.mistakes ?? allItems.filter((i) => i.source === "mistake").length;
  const activeFilter: Filter =
    filter === "review" && reviewCount === 0
      ? "all"
      : filter === "mistakes" && mistakeCount === 0
        ? "all"
        : filter;
  const items =
    activeFilter === "review"
      ? allItems.filter((i) => i.source !== "mistake")
      : activeFilter === "mistakes"
        ? allItems.filter((i) => i.source === "mistake")
        : allItems;
  const tutorOnly = data?.tutorOnly ?? [];
  const topics = new Map<number, { title: string; n: number; mistakes: number; overdue: number }>();
  for (const it of items) {
    const t = topics.get(it.topic.id) ?? { title: it.topic.title, n: 0, mistakes: 0, overdue: 0 };
    t.n++;
    if (it.source === "mistake") t.mistakes++;
    t.overdue = Math.max(t.overdue, it.overdueDays ?? 0);
    topics.set(it.topic.id, t);
  }
  const scoped = topic ? (allItems[0]?.topic.title ?? tutorOnly[0]?.title) : null;
  const right = results.filter((r) => r.outcome === "correct").length;
  const wrong = results.filter((r) => r.outcome === "wrong" || r.outcome === "partial").length;

  const begin = () => {
    setQuickSlice(null);
    setResults([]);
    setStage("drill");
  };
  const again = async () => {
    setQuickSlice(null);
    setStage("intro");
    setData(null);
    await load(topic ?? null);
  };
  const drillItems = quickSlice ? items.slice(0, quickSlice) : items;

  return (
    <>
      <TopNav
        tab="Повторение"
        icon="clock"
        crumbs={[{ label: scoped ? `Повторение: ${scoped}` : "Повторение на сегодня" }]}
        right={<DailyGoalPill />}
        status={
          data && (
            <>
              <StatusItem icon="clock">
                {items.length} {plural(items.length, "вопрос", "вопроса", "вопросов")}
              </StatusItem>
              {stage !== "intro" && (
                <StatusItem icon="check" title="Верных ответов">
                  {right} из {results.length}
                </StatusItem>
              )}
            </>
          )
        }
      />
      <Page narrow>
        {!scoped && stage !== "drill" && !mistakesDrilling && (
          <div className="mb-5 flex gap-1 overflow-x-auto border-b border-border" role="tablist" aria-label="Режим повторения">
            <button
              type="button"
              role="tab"
              aria-selected={view === "queue"}
              onClick={() => setView("queue")}
              className={cx(
                "-mb-px flex min-h-9 shrink-0 items-center gap-1.5 border-b px-3 text-[13px] whitespace-nowrap transition-colors",
                view === "queue" ? "border-accent font-medium text-bright" : "border-transparent text-muted hover:text-bright",
              )}
            >
              <Icon name="clock" size={14} className={view === "queue" ? "text-accent" : ""} />
              <span>Очередь на сегодня</span>
              {allItems.length > 0 && <Count n={allItems.length} active={view === "queue"} />}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === "mistakes"}
              onClick={() => setView("mistakes")}
              className={cx(
                "-mb-px flex min-h-9 shrink-0 items-center gap-1.5 border-b px-3 text-[13px] whitespace-nowrap transition-colors",
                view === "mistakes" ? "border-accent font-medium text-bright" : "border-transparent text-muted hover:text-bright",
              )}
            >
              <Icon name="target" size={14} className={view === "mistakes" ? "text-accent" : ""} />
              <span>Список ошибок</span>
              {(mistakeTotal ?? mistakeCount) > 0 && <Count n={mistakeTotal ?? mistakeCount} active={view === "mistakes"} />}
            </button>
          </div>
        )}
        <h1 className="text-[26px] leading-tight font-normal text-bright">
          {view === "mistakes" ? "Список ошибок" : scoped ? `Повторение: ${scoped}` : "Повторение на сегодня"}
        </h1>
        <p className="mt-1 mb-6 max-w-[64ch] text-muted">
          {view === "mistakes"
            ? "Вопросы, на которые ты ответил неверно или частично. Можно решить заново сразу или разобрать конкретную ошибку в диалоге с репетитором."
            : "Единая очередь: идеи и карточки по расписанию FSRS плюс свежие ошибки. Без репетитора, бесплатно и быстро — каждый верный ответ двигает расписание и закрывает ошибку."}
        </p>
        {view === "mistakes" ? (
          <MistakesPanel
            initialTopic={topic ?? null}
            onCountChange={setMistakeTotal}
            onDrillActive={setMistakesDrilling}
          />
        ) : (
          <>
        {error && <Notice tone="bad">{error}</Notice>}

        {!data ? (
          !error && <Loading />
        ) : stage === "drill" ? (
          <Drill
            items={drillItems}
            mode={activeFilter === "mistakes" ? "mistakes" : "review"}
            onFinish={(r) => {
              setResults(r);
              setStage("end");
              notifyChanged();
            }}
          />
        ) : stage === "end" ? (
          <div className="enter space-y-4">
            <Card className="space-y-3">
              <h2 className="text-lg text-bright">Повторение закончено</h2>
              <ResultCells results={results.map((r) => r.outcome)} total={results.length} />
              <p className="text-muted">
                Верно {right} из {results.length}
                {wrong ? `, с ошибками ${wrong}: эти идеи вернутся скоро, ошибки — в «Работе над ошибками».` : ". Следующее повторение отодвинулось."}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" onClick={again}>
                  Проверить, что ещё осталось
                </Button>
                {wrong > 0 && <LinkButton href="/mistakes">Работа над ошибками</LinkButton>}
                <LinkButton href="/stats" variant="ghost">
                  Статистика
                </LinkButton>
              </div>
            </Card>
          </div>
        ) : items.length === 0 && tutorOnly.length === 0 ? (
          <Card className="enter">
            <div className="flex items-start gap-3">
              <Icon name="check" size={22} className="mt-0.5 text-ok" />
              <div>
                <h2 className="text-lg text-bright">На сегодня всё повторено</h2>
                <p className="mt-1 text-muted">Новые вопросы появятся, когда подойдёт срок следующего повторения. Можно пройти новый урок или прорешать ошибки.</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <LinkButton href="/" variant="primary">
                    К темам
                  </LinkButton>
                  <LinkButton href="/mistakes">Работа над ошибками</LinkButton>
                </div>
              </div>
            </div>
          </Card>
        ) : (
          <div className="enter space-y-4">
            {reviewCount > 0 && mistakeCount > 0 && (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Состав очереди">
                {(
                  [
                    ["all", "Всё", allItems.length],
                    ["review", "По расписанию", reviewCount],
                    ["mistakes", "Только ошибки", mistakeCount],
                  ] as const
                ).map(([key, label, count]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={activeFilter === key}
                    onClick={() => setFilter(key)}
                    className={cx(
                      "inline-flex h-8 items-center gap-1.5 rounded-sm border px-2.5 text-[13px] transition-colors",
                      activeFilter === key ? "border-accent bg-accent-soft text-bright" : "border-border text-muted hover:border-border-strong hover:text-bright",
                    )}
                  >
                    <span>{label}</span>
                    <Count n={count} active={activeFilter === key} />
                  </button>
                ))}
              </div>
            )}
            {items.length > 0 && (
              <section className="overflow-hidden rounded-md border border-border bg-surface">
                <PanelTitle right={<span className="text-xs text-muted">около {Math.max(1, Math.round(items.length * 1.2))} мин</span>}>
                  {items.length} {plural(items.length, "вопрос", "вопроса", "вопросов")} из {topics.size} {plural(topics.size, "темы", "тем", "тем")}
                </PanelTitle>
                <ul className="divide-y divide-border">
                  {[...topics.entries()].map(([id, t], i) => (
                    <li key={id} style={{ "--i": i } as React.CSSProperties} className="enter flex items-center gap-3 px-3 py-2">
                      <Icon name="file" className="text-accent" />
                      <Link href={`/topics/${id}`} className="min-w-0 flex-1 truncate text-bright hover:text-accent">
                        {t.title}
                      </Link>
                      {t.mistakes > 0 && <span className="shrink-0 text-xs text-bad">ошибок: {t.mistakes}</span>}
                      {t.overdue > 0 && <span className="shrink-0 text-xs text-warn">просрочено до {t.overdue} дн.</span>}
                      <span className="shrink-0 text-xs text-muted tabular-nums">{t.n}</span>
                    </li>
                  ))}
                </ul>
                <div className="flex items-center gap-3 border-t border-border px-3 py-2.5">
                  <Button variant="primary" onClick={begin} autoFocus>
                    <Icon name="play" /> Начать
                  </Button>
                  <span className="hidden text-xs text-muted sm:inline">
                    <Kbd>Enter</Kbd> начать, в вопросах <Kbd>1</Kbd>–<Kbd>9</Kbd> и <Kbd>Ctrl+Enter</Kbd>
                  </span>
                </div>
              </section>
            )}
            {tutorOnly.length > 0 && (
              <section className="overflow-hidden rounded-md border border-border bg-surface">
                <PanelTitle>Только с репетитором</PanelTitle>
                <p className="px-3 pt-2 text-sm text-muted">По этим идеям ещё нет вопросов, которые можно задать повторно: их повторит репетитор.</p>
                <ul className="divide-y divide-border">
                  {tutorOnly.map((t) => (
                    <li key={t.topicId} className="flex items-center gap-3 px-3 py-2">
                      <Icon name="book" className="text-accent" />
                      <span className="min-w-0 flex-1 truncate text-bright">{t.title}</span>
                      <span className="shrink-0 text-xs text-muted">
                        {t.nodes} {plural(t.nodes, "идея", "идеи", "идей")}
                      </span>
                      <Button small onClick={() => setTutor(t.topicId)}>
                        Повторить с репетитором
                      </Button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {items.length > 0 && <KeyHandler onKey={(e, typing) => !typing && e.key === "Enter" && (e.target as HTMLElement)?.tagName !== "BUTTON" && (e.preventDefault(), begin())} />}
          </div>
        )}
          </>
        )}
      </Page>
      <StartSession topicId={tutor ?? 0} kind={tutor ? "review" : null} onClose={() => setTutor(null)} />
    </>
  );
}
