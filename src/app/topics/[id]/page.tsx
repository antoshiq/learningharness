"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ImmersionStepper } from "@/components/ImmersionStepper";
import { Markdown } from "@/components/Markdown";
import { RecallMarkdown } from "@/components/RecallMarkdown";
import { CardsTab } from "@/components/CardsTab";
import { MaterialsTab, type Material } from "@/components/MaterialsTab";
import { PlanGraph } from "@/components/PlanGraph";
import { StartSession } from "@/components/StartSession";
import { TheoryTab } from "@/components/TheoryTab";
import { Badge, Button, Card, Cells, Count, cx, Icon, inputClass, LinkButton, Loading, Notice, Page, Sheet, StatusItem, TopNav } from "@/components/ui";
import { notifyChanged } from "@/components/workbench-context";
import { api, formatCost, formatDate, formatTokens, streamPost } from "@/lib/api";
import type { ImmersionPreset, StudyPace } from "@/lib/immersion";
import { formatCapstoneGoal, formatDrillGoal } from "@/lib/session-modes";
import { KIND_LABEL, type PlanNodeView, type QuestionKind, type SessionSummary, type UsageTotals } from "@/lib/types";

interface Detail {
  topic: {
    id: number;
    title: string;
    goal: string;
    kind: "topic" | "repo";
    repoPath: string | null;
    repoMap: string | null;
    notes: string | null;
    notesAt: number | null;
    brief: string | null;
    pace: StudyPace;
    preset: ImmersionPreset | null;
    deadlineAt: number | null;
  };
  plan: PlanNodeView[];
  sessions: { id: number; kind: "lesson" | "practice" | "review"; startedAt: number; endedAt: number | null; summary: SessionSummary | null }[];
  mistakes: {
    id: number;
    nodeKey: string | null;
    kind: QuestionKind;
    prompt: string;
    outcome: string;
    confidence: number | null;
    misconceptionType: string | null;
    misconception: string | null;
    at: number;
  }[];
  calibration: { level: number; total: number; correct: number }[];
  parking: { id: number; text: string; done: boolean; createdAt: number }[];
  takeaways: { id: number; nodeKey: string | null; text: string; createdAt: number }[];
  dueCardsCount?: number;
  materials: Material[];
  usage: UsageTotals;
  /** Set when the topic is a module of a semester. */
  semester: {
    semesterId: number;
    semesterTitle: string;
    pace: StudyPace;
    moduleId: number;
    moduleIdx: number;
    kind: "regular" | "prereq";
    credit: string | null;
    threshold: number;
    status: "locked" | "open" | "passed";
  } | null;
  immersion?: {
    explainedCorrect: number;
    hasExamDone: boolean;
    cardsCount: number;
  };
}

const KIND = { lesson: "Урок", practice: "Практика", review: "Повторение" } as const;
const CONF = ["Угадывал", "Скорее да", "Уверен"];

type MainTab = "plan" | "knowledge" | "archive";
type KnowledgeSub = "cheat" | "materials" | "parking" | "repo";
type ArchiveSub = "mistakes" | "cards" | "sessions";

const KNOWLEDGE_SUBS: KnowledgeSub[] = ["cheat", "materials", "parking", "repo"];
const ARCHIVE_SUBS: ArchiveSub[] = ["mistakes", "cards", "sessions"];

/** Compact dropdown button that closes on outside click or Escape. */
function ActionMenu({
  label,
  ariaLabel,
  icon,
  variant = "secondary",
  align = "left",
  children,
}: {
  label: string;
  ariaLabel?: string;
  icon?: "check" | "chevron";
  variant?: "secondary" | "ghost";
  align?: "left" | "right";
  children: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={wrap} className="relative">
      <Button variant={variant} aria-label={ariaLabel} title={ariaLabel} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {icon && <Icon name={icon} size={15} />}
        <span>{label}</span>
        {label !== "⋯" && <Icon name="chevron" size={13} className={cx("transition-transform", open ? "-rotate-90" : "rotate-90 opacity-65")} />}
      </Button>
      {open && (
        <div
          role="menu"
          className={cx(
            "enter absolute top-full z-30 mt-1.5 w-64 overflow-hidden rounded-md border border-border-strong bg-surface p-1 shadow-widget",
            align === "right" ? "right-0" : "left-0",
          )}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

const menuItemClass = "flex w-full items-start gap-2.5 rounded-sm px-2.5 py-2 text-left transition-colors hover:bg-surface-2";

/** The cheat sheet: written by the tutor on request from everything learned so far. */
function Notes({ topic, onSaved }: { topic: Detail["topic"]; onSaved: () => Promise<void> }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const writing = text !== null;

  const write = async () => {
    setText("");
    setError(null);
    let failed = false;
    try {
      await streamPost(`/api/topics/${topic.id}/notes`, {}, (e) => {
        if (e.type === "text") setText((t) => (t ?? "") + e.delta);
        if (e.type === "error") {
          failed = true;
          setError(e.message);
        }
      });
    } catch (e) {
      failed = true;
      setError(e instanceof Error ? e.message : String(e));
    }
    if (!failed) await onSaved();
    setText(null);
  };

  const notes = topic.notes;
  const download = () => {
    const blob = new Blob([`# ${topic.title}\n\n${notes ?? ""}\n`], { type: "text/markdown;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${topic.title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "конспект"}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant={notes ? "secondary" : "primary"} onClick={write} disabled={writing}>
          <Icon name="note" /> {writing ? "Репетитор пишет…" : notes ? "Обновить конспект" : "Составить конспект"}
        </Button>
        {notes && !writing && (
          <>
            <Button
              variant="ghost"
              onClick={async () => {
                await navigator.clipboard.writeText(notes);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? "Скопировано" : "Скопировать"}
            </Button>
            <Button variant="ghost" onClick={download}>
              <Icon name="download" /> Скачать .md
            </Button>
          </>
        )}
        {notes && topic.notesAt && !writing && <span className="ml-auto text-xs text-muted">обновлён {formatDate(topic.notesAt)}</span>}
      </div>
      {error && <Notice tone="bad">{error}</Notice>}
      {writing ? (
        <Card>{text ? <Markdown text={text} className="prose-lesson streaming" /> : <p className="text-sm text-muted">Собираю план, итоги уроков и твои ошибки…</p>}</Card>
      ) : notes ? (
        <Card className="appear">
          <RecallMarkdown text={notes} className="prose-lesson" />
        </Card>
      ) : (
        <p className="max-w-[64ch] text-muted">
          Шпаргалка по теме: суть каждой идеи, правила, формулы и примеры кода, твои частые ошибки и вопросы для самопроверки. Её составляет основная модель по плану, итогам уроков и
          вопросам из них. Обновляй после новых уроков.
        </p>
      )}
    </div>
  );
}

/** Personal one-line rules & pitfalls ("Мои грабли"), written in the learner's own words. */
function TakeawaysPanel({
  topicId,
  items,
  nodeTitle,
  onChanged,
}: {
  topicId: number;
  items: Detail["takeaways"];
  nodeTitle: (k: string | null) => string;
  onChanged: () => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  const add = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    try {
      await api("/api/takeaways", { body: { topicId, text: t } });
      setText("");
      await onChanged();
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: number) => {
    await api("/api/takeaways", { method: "PATCH", body: { id, remove: true } });
    await onChanged();
  };

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-[15px] font-semibold text-bright">Мои грабли и личные правила</h3>
        <span className="text-xs text-muted">Твои формулировки — попадают в шпаргалку и напоминаются на уроках</span>
      </div>
      {items.length > 0 ? (
        <ul className="space-y-1.5">
          {items.map((tk) => (
            <li key={tk.id} className="flex items-start gap-2 rounded-sm border border-border bg-bg/60 px-2.5 py-1.5 text-sm">
              <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-warn" />
              <div className="min-w-0 flex-1">
                {tk.nodeKey && <span className="mr-1.5 text-xs text-muted">[{nodeTitle(tk.nodeKey)}]</span>}
                <span className="text-bright">{tk.text}</span>
              </div>
              <button
                type="button"
                onClick={() => remove(tk.id)}
                aria-label="Удалить правило"
                className="shrink-0 text-xs text-muted hover:text-bad"
              >
                <Icon name="cross" size={12} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">Пока пусто. Записывай сюда короткие правила своими словами после разбора ошибок.</p>
      )}
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          placeholder="Добавить своё правило одной строкой…"
          className={cx(inputClass, "flex-1 text-sm")}
          disabled={busy}
        />
        <Button small variant="secondary" onClick={add} disabled={!text.trim() || busy}>
          {busy ? "…" : "Добавить"}
        </Button>
      </div>
    </Card>
  );
}

/** Parked thoughts as small tasks: tick off, take to a lesson, turn into a topic, or delete. */
function ParkingList({ d, load, onLesson }: { d: Detail; load: () => Promise<void>; onLesson: (p: { id: number; text: string }) => void }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [showDone, setShowDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = d.parking.filter((p) => !p.done);
  const done = d.parking.filter((p) => p.done);

  const guard = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const patch = (id: number, body: { done?: boolean; remove?: boolean }) =>
    guard(async () => {
      await api("/api/parking", { method: "PATCH", body: { id, ...body } });
      await load();
    });
  const add = () =>
    guard(async () => {
      if (!text.trim()) return;
      await api("/api/parking", { body: { topicId: d.topic.id, text } });
      setText("");
      await load();
    });
  const toTopic = (p: { id: number; text: string }) =>
    guard(async () => {
      const { id } = await api<{ id: number }>("/api/topics", {
        body: { kind: "topic", title: p.text.slice(0, 200), goal: `Вопрос, отложенный в теме «${d.topic.title}»: ${p.text}` },
      });
      await api("/api/parking", { method: "PATCH", body: { id: p.id, done: true } });
      router.push(`/topics/${id}`);
    });

  const row = (p: Detail["parking"][number], i: number) => (
    <li key={p.id} style={{ "--i": Math.min(i, 10) } as React.CSSProperties} className="enter group flex items-start gap-3 px-3 py-2.5">
      <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={p.done} onChange={() => patch(p.id, { done: !p.done })} aria-label={p.done ? "Вернуть в список" : "Разобрано"} />
      <div className="min-w-0 flex-1">
        <div className={cx("[overflow-wrap:anywhere]", p.done && "text-muted line-through")}>{p.text}</div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          <span>{formatDate(p.createdAt)}</span>
          {!p.done && (
            <>
              <button className="text-accent hover:underline" onClick={() => onLesson(p)}>
                Разобрать на уроке
              </button>
              <button className="text-accent hover:underline" onClick={() => toTopic(p)}>
                Сделать отдельной темой
              </button>
            </>
          )}
        </div>
      </div>
      <button
        onClick={() => patch(p.id, { remove: true })}
        aria-label="Удалить"
        title="Удалить"
        className="grid size-7 shrink-0 place-items-center rounded-sm text-muted opacity-60 group-hover:opacity-100 hover:bg-surface-2 hover:text-bad"
      >
        <Icon name="trash" size={14} />
      </button>
    </li>
  );

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <input
          className={inputClass}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && add()}
          placeholder="Отложить мысль или вопрос на потом"
          aria-label="Новая запись на парковке"
        />
        <Button variant="primary" onClick={add} disabled={!text.trim()}>
          Добавить
        </Button>
      </div>
      {error && <Notice tone="bad">{error}</Notice>}
      {open.length === 0 ? (
        <p className="text-muted">{done.length ? "Всё отложенное разобрано." : "Здесь появятся мысли и вопросы, которые ты отложишь во время урока."}</p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border bg-surface">{open.map(row)}</ul>
      )}
      {done.length > 0 && (
        <div>
          <button onClick={() => setShowDone((v) => !v)} className="flex items-center gap-1 text-[13px] text-muted hover:text-bright">
            <Icon name="chevron" size={14} className={cx("transition-transform duration-150", showDone && "rotate-90")} />
            Разобрано: {done.length}
          </button>
          <div className="fold mt-2" data-open={showDone}>
            <div>
              <ul className="divide-y divide-border rounded-md border border-border bg-surface">{done.map(row)}</ul>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}


export default function TopicPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<MainTab>("plan");
  const [knowledgeSub, setKnowledgeSub] = useState<KnowledgeSub>("cheat");
  const [archiveSub, setArchiveSub] = useState<ArchiveSub>("mistakes");
  const [theoryFocus, setTheoryFocus] = useState<string | null>(null);
  const [start, setStart] = useState<"lesson" | "practice" | "review" | null>(null);
  const [parked, setParked] = useState<{ id: number; text: string } | null>(null);
  const [lessonGoal, setLessonGoal] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [now] = useState(() => Date.now());
  const defaultSubApplied = useRef(false);

  const load = useCallback(async () => {
    try {
      setD(await api<Detail>(`/api/topics/${id}`));
      notifyChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const t = q.get("tab");
    const node = q.get("node");
    if (t === "map" || t === "plan") {
      setTab("plan");
    } else if (t === "knowledge") {
      setTab("knowledge");
    } else if (t === "archive") {
      setTab("archive");
    } else if (t === "notes" || t === "theory" || (t && KNOWLEDGE_SUBS.includes(t as KnowledgeSub))) {
      setTab("knowledge");
      setKnowledgeSub(t === "notes" || t === "theory" ? "cheat" : (t as KnowledgeSub));
      defaultSubApplied.current = true;
      if (t === "theory" && node) setTheoryFocus(node);
    } else if (t && ARCHIVE_SUBS.includes(t as ArchiveSub)) {
      setTab("archive");
      setArchiveSub(t as ArchiveSub);
      defaultSubApplied.current = true;
    }
  }, []);
  useEffect(() => {
    if (!d || defaultSubApplied.current) return;
    defaultSubApplied.current = true;
    // Before the first lesson, uploaded materials are the most useful item in Knowledge.
    if (d.plan.length === 0 && d.materials.length > 0) setKnowledgeSub("materials");
  }, [d]);
  // From the study plan: ?start=lesson[&node=key] opens the lesson dialog with that idea as the goal.
  const planned = useRef(false);
  useEffect(() => {
    if (!d || planned.current) return;
    const q = new URLSearchParams(window.location.search);
    if (q.get("start") !== "lesson") return;
    planned.current = true;
    const node = d.plan.find((n) => n.key === q.get("node"));
    setLessonGoal(node ? `Изучить: ${node.title}` : "");
    const open = d.sessions.find((s) => s.kind === "lesson" && !s.endedAt);
    if (open) router.push(`/session/${open.id}`);
    else setStart("lesson");
    window.history.replaceState(null, "", `/topics/${d.topic.id}`);
  }, [d, router]);

  if (error) {
    return (
      <>
        <TopNav tab="Тема" />
        <Page>
          <Notice tone="bad">{error}</Notice>
        </Page>
      </>
    );
  }
  if (!d) return <Loading />;

  const due = d.plan.filter((n) => n.status !== "new" && n.dueAt !== null && n.dueAt <= now).length;
  const started = d.plan.some((n) => n.status !== "new");
  const open = d.sessions.find((s) => s.kind === "lesson" && !s.endedAt);
  const mastered = d.plan.filter((n) => n.status === "mastered").length;
  const nodeTitle = (key: string | null) => (key ? (d.plan.find((n) => n.key === key)?.title ?? key) : "Диагностика");

  // Misconception types that keep coming back are the most useful thing in the journal.
  const byType = new Map<string, number>();
  for (const m of d.mistakes) if (m.misconceptionType) byType.set(m.misconceptionType, (byType.get(m.misconceptionType) ?? 0) + 1);
  const confidentWrong = d.mistakes.filter((m) => m.confidence === 3).length;

  const learning = d.plan.filter((n) => n.status === "learning").length;
  const parkedOpen = d.parking.filter((p) => !p.done).length;
  const isImmersion = d.topic.pace === "immersion" || d.semester?.pace === "immersion";
  const canSelfCheck = started || d.plan.length > 0 || d.sessions.length > 0 || d.materials.length > 0 || !!d.topic.goal || !!d.semester;

  const togglePace = async () => {
    const next: StudyPace = isImmersion ? "standard" : "immersion";
    if (d.semester) {
      await api(`/api/semesters/${d.semester.semesterId}`, { method: "PUT", body: { pace: next } });
    } else {
      await api(`/api/topics/${d.topic.id}`, { method: "PATCH", body: { pace: next, preset: next === "immersion" ? (d.topic.preset ?? "evening") : null } });
    }
    await load();
  };

  const startNodeDrill = async (node: PlanNodeView) => {
    try {
      const { id } = await api<{ id: number }>("/api/sessions", {
        body: {
          topicId: d.topic.id,
          kind: "practice",
          goal: formatDrillGoal({ count: 7, target: node.title, nodeKey: node.key }),
          plannedMinutes: 20,
        },
      });
      router.push(`/session/${id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const startCapstone = async () => {
    try {
      const { id } = await api<{ id: number }>("/api/sessions", {
        body: {
          topicId: d.topic.id,
          kind: "practice",
          goal: formatCapstoneGoal(`Сквозная практическая задача по теме «${d.topic.title}»`),
          plannedMinutes: 45,
        },
      });
      router.push(`/session/${id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const mainTabs: [MainTab, string, number][] = [
    ["plan", "План", d.plan.length],
    ["knowledge", "База знаний", d.materials.length + parkedOpen],
    ["archive", "Практика и архив", d.mistakes.length],
  ];
  const knowledgeTabs: [KnowledgeSub, string, number][] = [
    ["cheat", "Шпаргалка", 0],
    ["materials", "Материалы", d.materials.length],
    ["parking", "Парковка", parkedOpen],
    ...(d.topic.kind === "repo" ? ([["repo", "Проект", 0]] as [KnowledgeSub, string, number][]) : []),
  ];
  const archiveTabs: [ArchiveSub, string, number][] = [
    ["mistakes", "Ошибки", d.mistakes.length],
    ["cards", "Карточки", 0],
    ["sessions", "Сессии", d.sessions.length],
  ];
  const spent =
    d.usage.inputTokens + d.usage.outputTokens > 0
      ? d.usage.cost !== null && (d.usage.cost > 0 || d.usage.costKnown)
        ? formatCost(d.usage.cost, d.usage.costKnown)
        : formatTokens(d.usage.inputTokens + d.usage.cacheReadTokens + d.usage.outputTokens) + " токенов"
      : null;

  return (
    <>
      <TopNav
        tab={d.topic.title}
        icon={d.topic.kind === "repo" ? "repo" : "file"}
        crumbs={[{ label: d.topic.title }]}
        status={
          <>
            {d.plan.length > 0 && (
              <StatusItem icon="check">
                Освоено {mastered} из {d.plan.length}
              </StatusItem>
            )}
            {due > 0 && <StatusItem icon="clock">Повторить: {due}</StatusItem>}
            {spent && (
              <StatusItem title="Расход по теме">
                {spent}
              </StatusItem>
            )}
          </>
        }
      />
      <Page>
        {d.semester && (
          <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-l-2 border-border border-l-accent bg-surface px-3 py-2 text-[13px]">
            <Icon name="cap" className="text-accent" />
            <span className="min-w-0 flex-1">
              {d.semester.kind === "prereq" ? "Нулевой модуль" : `Модуль ${d.semester.moduleIdx}`} семестра{" "}
              <Link href={`/semester/${d.semester.semesterId}`} className="text-accent hover:underline">
                «{d.semester.semesterTitle}»
              </Link>
              {d.semester.credit ? " · сдан" : d.semester.status === "locked" ? " · ещё закрыт" : ` · закрывается контрольной от ${d.semester.threshold}%`}
            </span>
            {d.semester.status === "open" && (
              <LinkButton small variant={d.plan.length > 0 && d.plan.every((n) => n.status === "mastered") ? "primary" : "secondary"} href={`/semester/${d.semester.semesterId}/exam?kind=checkpoint&module=${d.semester.moduleId}`}>
                <Icon name="check" size={14} /> Контрольная модуля
              </LinkButton>
            )}
          </div>
        )}
        <h1 className="text-[26px] leading-tight font-normal text-balance text-bright">{d.topic.title}</h1>
        {d.topic.goal && <p className="mt-1 max-w-[76ch] text-muted">{d.topic.goal}</p>}
        {d.topic.repoPath && <p className="mt-1 font-mono text-xs break-all text-muted">{d.topic.repoPath}</p>}

        {/* Compact progress strip */}
        {(d.plan.length > 0 || d.sessions.length > 0 || d.mistakes.length > 0) && (
          <div className="mt-4 space-y-2 rounded-md border border-border bg-surface px-3.5 py-3">
            {d.plan.length > 0 && <Cells total={d.plan.length} mastered={mastered} learning={learning} />}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted tabular-nums">
              {d.plan.length > 0 && (
                <span>
                  Освоено <b className="font-medium text-ok">{mastered}</b> из {d.plan.length}
                </span>
              )}
              {learning > 0 && (
                <span>
                  В процессе <b className="font-medium text-warn">{learning}</b>
                </span>
              )}
              {due > 0 && (
                <span>
                  Пора повторить <b className="font-medium text-accent">{due}</b>
                </span>
              )}
              {d.mistakes.length > 0 && (
                <span>
                  Ошибок <b className="font-medium text-bad">{d.mistakes.length}</b>
                </span>
              )}
              {d.sessions.length > 0 && <span>Сессий: {d.sessions.length}</span>}
              {spent && <span className="sm:ml-auto">Расход: {spent}</span>}
            </div>
          </div>
        )}

        {/* 5-phase MIT Deep Immersion stepper (when immersion pace is active) */}
        {isImmersion && (
          <ImmersionStepper
            topicId={d.topic.id}
            preset={d.topic.preset}
            deadlineAt={d.topic.deadlineAt}
            brief={d.topic.brief}
            plan={d.plan}
            openSessionId={open?.id ?? null}
            explainedCorrect={d.immersion?.explainedCorrect ?? 0}
            hasExamDone={d.immersion?.hasExamDone ?? false}
            semester={d.semester}
            onStartLesson={() => setStart("lesson")}
            onBriefCreated={load}
            onCapstone={d.plan.length > 0 ? startCapstone : undefined}
          />
        )}

        {/* Primary actions: 2 clear buttons + overflow menu */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {open ? (
            <LinkButton href={`/session/${open.id}`} variant={isImmersion ? "secondary" : "primary"}>
              <Icon name="play" /> Продолжить урок
            </LinkButton>
          ) : (
            <Button variant={isImmersion ? "secondary" : "primary"} onClick={() => setStart("lesson")}>
              <Icon name="play" /> {d.plan.length ? "Новый урок" : "Начать"}
            </Button>
          )}

          {due > 0 && (
            <LinkButton href={`/review?topic=${d.topic.id}`}>
              <Icon name="clock" /> Повторить
              <Count n={due} active />
            </LinkButton>
          )}

          {canSelfCheck && (
            <ActionMenu label="Проверить себя" icon="check">
              {(close) => (
                <>
                  <Link href={`/exam?topic=${d.topic.id}`} role="menuitem" onClick={close} className={menuItemClass}>
                    <Icon name="check" size={15} className="mt-0.5 text-accent" />
                    <span className="min-w-0">
                      <span className="block text-[13px] text-bright">Экзамен</span>
                      <span className="block text-xs text-muted">Тест с таймером по всем идеям</span>
                    </span>
                  </Link>
                  {d.plan.length > 0 && (
                    <Link href={`/oral?topic=${d.topic.id}`} role="menuitem" onClick={close} className={menuItemClass}>
                      <Icon name="chat" size={15} className="mt-0.5 text-accent" />
                      <span className="min-w-0">
                        <span className="block text-[13px] text-bright">Устный экзамен</span>
                        <span className="block text-xs text-muted">Вопросы вслух, ответ голосом или текстом</span>
                      </span>
                    </Link>
                  )}
                  <Link href={`/explain?topic=${d.topic.id}`} role="menuitem" onClick={close} className={menuItemClass}>
                    <Icon name="note" size={15} className="mt-0.5 text-accent" />
                    <span className="min-w-0">
                      <span className="block text-[13px] text-bright">Объясни своими словами</span>
                      <span className="block text-xs text-muted">Фейнман (текстом или голосом)</span>
                    </span>
                  </Link>
                  {d.plan.length > 0 && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        close();
                        startCapstone();
                      }}
                      className={menuItemClass}
                    >
                      <Icon name="target" size={15} className="mt-0.5 text-accent" />
                      <span className="min-w-0">
                        <span className="block text-[13px] text-bright">Боевое задание (мини-проект)</span>
                        <span className="block text-xs text-muted">Сквозная практика по 3–5 узлам + защита</span>
                      </span>
                    </button>
                  )}
                </>
              )}
            </ActionMenu>
          )}

          <ActionMenu label="⋯" ariaLabel="Ещё действия" variant="ghost" align="right">
            {(close) => (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    close();
                    togglePace();
                  }}
                  className={menuItemClass}
                >
                  <Icon name="flame" size={15} className={cx("mt-0.5", isImmersion ? "text-accent" : "text-muted")} />
                  <span className="min-w-0">
                    <span className="block text-[13px] text-bright">{isImmersion ? "Обычный темп" : "Включить погружение (MIT)"}</span>
                    <span className="block text-xs text-muted">
                      {isImmersion ? "Убрать 5-фазный степпер и переключиться на размеренный урок" : "Карта 80/20 → Срез → Интенсив + бурение → Фейнман → Зачёт"}
                    </span>
                  </span>
                </button>
                <Link href={`/plan?topic=${d.topic.id}`} role="menuitem" onClick={close} className={menuItemClass}>
                  <Icon name="calendar" size={15} className="mt-0.5 text-muted" />
                  <span className="min-w-0">
                    <span className="block text-[13px] text-bright">План к дате</span>
                    <span className="block text-xs text-muted">Разложить несколько тем до экзамена</span>
                  </span>
                </Link>
                {d.topic.kind === "repo" && d.topic.repoPath && (
                  <>
                    <Link href={`/ask?repo=${encodeURIComponent(d.topic.repoPath)}`} role="menuitem" onClick={close} className={menuItemClass}>
                      <Icon name="chat" size={15} className="mt-0.5 text-muted" />
                      <span className="min-w-0">
                        <span className="block text-[13px] text-bright">Спросить о проекте</span>
                        <span className="block text-xs text-muted">Чат по коду со ссылками на строки</span>
                      </span>
                    </Link>
                    <Link href={`/brief?kind=changes&repo=${encodeURIComponent(d.topic.repoPath)}`} role="menuitem" onClick={close} className={menuItemClass}>
                      <Icon name="redo" size={15} className="mt-0.5 text-muted" />
                      <span className="min-w-0">
                        <span className="block text-[13px] text-bright">Что изменилось</span>
                        <span className="block text-xs text-muted">Разбор последних изменений по git</span>
                      </span>
                    </Link>
                  </>
                )}
                <div className="my-1 border-t border-border" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    close();
                    setConfirmDelete(true);
                  }}
                  className={cx(menuItemClass, "text-bad hover:bg-bad-soft/40")}
                >
                  <Icon name="trash" size={15} className="mt-0.5" />
                  <span className="text-[13px]">Удалить тему</span>
                </button>
              </>
            )}
          </ActionMenu>
        </div>

        {/* 3 consolidated top-level tabs */}
        <div className="mt-7 flex gap-5 overflow-x-auto border-b border-border" role="tablist" aria-label="Разделы темы">
          {mainTabs.map(([k, label, count]) => (
            <button
              key={k}
              role="tab"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className={cx(
                "-mb-px flex min-h-10 shrink-0 items-center gap-1.5 border-b text-[13px] whitespace-nowrap transition-colors sm:min-h-9",
                tab === k ? "border-accent font-medium text-bright" : "border-transparent text-muted hover:text-bright",
              )}
            >
              {label}
              {count > 0 && <Count n={count} active={tab === k} />}
            </button>
          ))}
        </div>

        <div key={tab} className="enter mt-4">
          {tab === "plan" && (
            <PlanGraph
              plan={d.plan}
              onDrill={startNodeDrill}
              onTheory={(key) => {
                setTheoryFocus(key);
                setKnowledgeSub("cheat");
                setTab("knowledge");
              }}
            />
          )}

          {tab === "knowledge" && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="База знаний">
                {knowledgeTabs.map(([k, label, count]) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={knowledgeSub === k}
                    onClick={() => setKnowledgeSub(k)}
                    className={cx(
                      "inline-flex h-8 items-center gap-1.5 rounded-sm border px-2.5 text-[13px] transition-colors",
                      knowledgeSub === k ? "border-accent bg-accent-soft text-bright" : "border-border text-muted hover:border-border-strong hover:text-bright",
                    )}
                  >
                    <span>{label}</span>
                    {count > 0 && <Count n={count} active={knowledgeSub === k} />}
                  </button>
                ))}
              </div>
              <div key={knowledgeSub} className="enter">
                {knowledgeSub === "cheat" && (
                  <div className="space-y-6">
                    <TakeawaysPanel topicId={d.topic.id} items={d.takeaways ?? []} nodeTitle={nodeTitle} onChanged={load} />
                    <Notes topic={d.topic} onSaved={load} />
                    <section className="space-y-2.5 border-t border-border pt-5">
                      <h3 className="text-sm font-semibold text-bright">Выдержки теории из уроков</h3>
                      <TheoryTab topicId={d.topic.id} focus={theoryFocus} />
                    </section>
                  </div>
                )}
                {knowledgeSub === "materials" && <MaterialsTab topicId={d.topic.id} files={d.materials} onChanged={load} />}
                {knowledgeSub === "parking" && <ParkingList d={d} load={load} onLesson={setParked} />}
                {knowledgeSub === "repo" &&
                  (d.topic.repoMap ? (
                    <Card>
                      <Markdown text={d.topic.repoMap} />
                    </Card>
                  ) : (
                    <p className="text-muted">Карта проекта появится после анализа репозитория на первом уроке.</p>
                  ))}
              </div>
            </div>
          )}

          {tab === "archive" && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Практика и архив">
                {archiveTabs.map(([k, label, count]) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={archiveSub === k}
                    onClick={() => setArchiveSub(k)}
                    className={cx(
                      "inline-flex h-8 items-center gap-1.5 rounded-sm border px-2.5 text-[13px] transition-colors",
                      archiveSub === k ? "border-accent bg-accent-soft text-bright" : "border-border text-muted hover:border-border-strong hover:text-bright",
                    )}
                  >
                    <span>{label}</span>
                    {count > 0 && <Count n={count} active={archiveSub === k} />}
                  </button>
                ))}
              </div>
              <div key={archiveSub} className="enter">
                {archiveSub === "cards" && <CardsTab topicId={d.topic.id} hasNotes={!!d.topic.notes} />}

                {archiveSub === "mistakes" && (
                  <div className="space-y-4">
                    {d.mistakes.length > 0 && (
                      <div className="flex flex-wrap items-center gap-3">
                        <LinkButton href={`/mistakes?topic=${d.topic.id}`} variant="primary">
                          <Icon name="redo" /> Прорешать ошибки
                        </LinkButton>
                        <span className="text-sm text-muted">Решённые заново пропадут из списка «Работа над ошибками».</span>
                      </div>
                    )}
                    <Card>
                      <h3 className="text-[15px] font-semibold text-bright">Калибровка уверенности</h3>
                      <p className="mt-1 mb-4 max-w-[64ch] text-sm text-muted">Как часто ты прав на каждом уровне уверенности. Низкая доля при «Уверен» — самые опасные пробелы.</p>
                      <div className="space-y-2.5">
                        {d.calibration.map((c) => {
                          const pct = c.total ? Math.round((c.correct / c.total) * 100) : null;
                          return (
                            <div key={c.level} className="flex items-center gap-3 text-sm">
                              <span className="w-24 shrink-0">{CONF[c.level - 1]}</span>
                              <div className="h-1.5 flex-1 overflow-hidden bg-surface-2">
                                <div className="grow-x h-full bg-accent-strong" style={{ width: `${pct ?? 0}%` }} />
                              </div>
                              <span className="w-28 shrink-0 text-right text-muted tabular-nums">{pct === null ? "нет данных" : `${pct}% из ${c.total}`}</span>
                            </div>
                          );
                        })}
                      </div>
                      {confidentWrong > 0 && <p className="mt-4 text-sm font-medium text-bad">Уверенных ошибок: {confidentWrong}</p>}
                    </Card>
                    {byType.size > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {[...byType.entries()]
                          .sort((a, b) => b[1] - a[1])
                          .map(([t, n]) => (
                            <span key={t} className="inline-flex items-center gap-1.5 rounded-sm border border-border-strong bg-surface py-0.5 pr-1 pl-2 text-[13px]">
                              <span className="size-2 rounded-full bg-warn" />
                              {t}
                              <Count n={n} />
                            </span>
                          ))}
                      </div>
                    )}
                    {d.mistakes.length === 0 ? (
                      <p className="text-muted">Ошибок пока нет. Они появятся здесь вместе с причиной, чтобы было видно, что повторяется.</p>
                    ) : (
                      <ul className="space-y-2">
                        {d.mistakes.map((m) => (
                          <li key={m.id} className={cx("rounded-sm border border-l-2 border-border bg-surface p-3", m.outcome === "wrong" ? "border-l-bad" : "border-l-warn")}>
                            <div className="mb-1.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                              <span className="text-[13px] text-bright">{nodeTitle(m.nodeKey)}</span>
                              <Badge>{KIND_LABEL[m.kind]}</Badge>
                              <Badge tone={m.outcome === "wrong" ? "bad" : "warn"}>{m.outcome === "wrong" ? "неверно" : "частично"}</Badge>
                              {m.confidence === 3 && <Badge tone="bad">был уверен</Badge>}
                              <span className="ml-auto">{formatDate(m.at)}</span>
                            </div>
                            {m.misconception ? (
                              <p className="text-[15px]">
                                {m.misconceptionType && <span className="text-muted">{m.misconceptionType}: </span>}
                                {m.misconception}
                              </p>
                            ) : (
                              <p className="text-sm text-muted">Причина не записана.</p>
                            )}
                            <details className="mt-2 text-sm text-muted">
                              <summary className="cursor-pointer hover:text-accent">Показать вопрос</summary>
                              <Markdown text={m.prompt} className="mt-1.5" />
                            </details>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {archiveSub === "sessions" &&
                  (d.sessions.length === 0 ? (
                    <p className="text-muted">Сессий ещё не было. Начни первый урок кнопкой выше.</p>
                  ) : (
                    <ul className="divide-y divide-border rounded-md border border-border bg-surface">
                      {d.sessions.map((s) => (
                        <li key={s.id}>
                          <Link href={`/session/${s.id}`} className="group block px-3 py-2.5 hover:bg-surface-2">
                            <div className="flex items-baseline gap-2.5">
                              <span className="text-bright group-hover:text-accent">{KIND[s.kind]}</span>
                              <span className="text-sm text-muted">{formatDate(s.startedAt)}</span>
                              {!s.endedAt && <Badge tone="accent">не завершена</Badge>}
                              {s.endedAt && <span className="ml-auto text-sm text-muted tabular-nums">{Math.max(1, Math.round((s.endedAt - s.startedAt) / 60000))} мин</span>}
                            </div>
                            {s.summary && <p className="mt-1 line-clamp-2 text-sm text-muted">Дальше: {s.summary.next}</p>}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ))}
              </div>
            </div>
          )}
        </div>
      </Page>

      <StartSession
        topicId={d.topic.id}
        kind={start}
        initialGoal={start === "lesson" ? lessonGoal : ""}
        canPractice={started}
        canReview={due > 0}
        dueCardsCount={d.dueCardsCount ?? 0}
        immersion={isImmersion}
        plan={d.plan}
        onClose={() => {
          setStart(null);
          setLessonGoal("");
        }}
      />
      <StartSession
        topicId={d.topic.id}
        kind={parked ? "lesson" : null}
        initialGoal={parked ? `Разобрать отложенный вопрос: ${parked.text}` : ""}
        onStarted={async () => {
          if (parked) await api("/api/parking", { method: "PATCH", body: { id: parked.id, done: true } });
        }}
        onClose={() => setParked(null)}
      />
      <Sheet open={confirmDelete} onClose={() => setConfirmDelete(false)} title="Удалить тему?">
        <div className="space-y-3">
          <p className="text-sm text-muted">Будут удалены план, прогресс, все сессии и журнал ошибок по теме «{d.topic.title}». Это нельзя отменить.{d.topic.repoPath ? " Файлы репозитория не затрагиваются." : ""}</p>
          <Button
            variant="danger"
            className="w-full"
            onClick={async () => {
              await api(`/api/topics/${d.topic.id}`, { method: "DELETE" });
              router.push("/");
            }}
          >
            Удалить
          </Button>
        </div>
      </Sheet>
    </>
  );
}
