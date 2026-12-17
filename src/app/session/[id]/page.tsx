"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { BookViewer } from "@/components/BookViewer";
import { DailyGoalPill } from "@/components/DailyGoalPill";
import { LessonSideChat, type SidePanelTab } from "@/components/LessonSideChat";
import { Markdown } from "@/components/Markdown";
import { BOOK_HREF, linkPages, type LinkBook } from "@/lib/book-links";
import { INLINE_SANDBOX_EVENT } from "@/lib/sandbox";
import { parseSessionMode } from "@/lib/session-modes";
import { PlanGraph } from "@/components/PlanGraph";
import { QuestionCard } from "@/components/QuestionCard";
import { Badge, Button, Count, cx, Dots, Icon, inputClass, LinkButton, Loading, Notice, Sheet, StatusItem, TopNav } from "@/components/ui";
import { notifyChanged } from "@/components/workbench-context";
import { api, formatCost, formatTokens, streamPost } from "@/lib/api";
import type { AnswerPayload, Language, TranscriptItem, TurnInput } from "@/lib/types";
import { excerptOf, type StepFeedbackKind } from "@/lib/feedback";
import type { SessionView } from "@/server/sessions";

const KIND = { lesson: "Урок", practice: "Практика", review: "Повторение" } as const;

/** The tutor's text; with books, "стр. 142" opens the book at that page. */
function Prose({ text, books, onBook, className }: { text: string; books: LinkBook[]; onBook: (book: number, page: number) => void; className: string }) {
  if (!books.length) return <Markdown text={text} className={className} />;
  return (
    <Markdown
      text={linkPages(text, books)}
      className={className}
      components={{
        a: ({ href, children }) => {
          const m = BOOK_HREF.exec(href ?? "");
          if (!m) return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
          return (
            <button type="button" onClick={() => onBook(Number(m[1]), Number(m[2]))} className="text-accent underline decoration-dotted underline-offset-2 hover:decoration-solid" title="Открыть страницу книги">
              {children}
            </button>
          );
        },
      }}
    />
  );
}

const MARKS: { kind: StepFeedbackKind; label: string; title: string }[] = [
  { kind: "unclear", label: "Непонятно", title: "Репетитор объяснит это место иначе" },
  { kind: "too_long", label: "Длинно", title: "Репетитор будет объяснять короче" },
  { kind: "wrong", label: "Ошибка", title: "В объяснении ошибка: репетитор перепроверит и исправит" },
];

/** Quiet marks under a step; the tutor reads them with the next action. */
function StepMarks({ text, marked, onMark }: { text: string; marked: Set<string>; onMark: (kind: StepFeedbackKind, text: string) => void }) {
  const ex = excerptOf(text);
  const any = MARKS.some((m) => marked.has(`${m.kind}:${ex}`));
  return (
    <div className={cx("-mt-3 flex items-center gap-1 transition-opacity", any ? "opacity-100" : "opacity-40 hover:opacity-100 focus-within:opacity-100")}>
      {MARKS.map((m) => {
        const on = marked.has(`${m.kind}:${ex}`);
        return (
          <button
            key={m.kind}
            type="button"
            onClick={() => onMark(m.kind, text)}
            title={on ? "Отметка стоит. Нажми ещё раз, чтобы убрать" : m.title}
            aria-pressed={on}
            className={cx(
              "rounded-sm px-1.5 py-0.5 text-xs",
              on ? (m.kind === "wrong" ? "bg-bad-soft text-bad" : "bg-warn-soft text-warn") : "text-muted hover:bg-surface-2 hover:text-bright",
            )}
          >
            {m.label}
          </button>
        );
      })}
    </div>
  );
}

const ERROR_REASONS = [
  {
    label: "Не знал правило",
    msg: "Почему я ошибся: не знал правило. Объясни саму суть кратко и дай новую задачу.",
  },
  {
    label: "Перепутал с похожим",
    msg: "Почему я ошибся: перепутал с похожим понятием. Покажи чёткое отличие в сравнении и проверь меня ещё раз.",
  },
  {
    label: "Невнимательность",
    msg: "Почему я ошибся: невнимательность. Теорию повторять не нужно — дай сразу похожую задачу на закрепление.",
  },
  {
    label: "Не понял условие",
    msg: "Почему я ошибся: не понял условие задачи. Переформулируй проще и дай попробовать снова.",
  },
] as const;

function ErrorReflectStrip({ onPick, disabled }: { onPick: (msg: string) => void; disabled: boolean }) {
  return (
    <div className="enter -mt-2 flex flex-wrap items-center gap-1.5 rounded-sm border border-border bg-surface/60 px-2.5 py-1.5 text-xs">
      <span className="text-muted">Почему ошибся?</span>
      {ERROR_REASONS.map((r) => (
        <button
          key={r.label}
          type="button"
          disabled={disabled}
          onClick={() => onPick(r.msg)}
          className="rounded-sm border border-border-strong bg-bg px-2 py-0.5 text-xs text-text transition-colors hover:border-accent hover:text-bright disabled:opacity-50"
        >
          {r.label}
        </button>
      ))}
    </div>
  );
}

/** One-line personal rule ("Мои грабли") saved right after a mistake or node milestone. */
function TakeawayInput({
  topicId,
  sessionId,
  nodeKey,
  placeholder,
  compact,
}: {
  topicId: number;
  sessionId: number;
  nodeKey?: string | null;
  placeholder?: string;
  compact?: boolean;
}) {
  const [text, setText] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    try {
      await api("/api/takeaways", { body: { topicId, sessionId, nodeKey: nodeKey ?? null, text: t } });
      setSaved(t);
      setText("");
      notifyChanged();
    } catch {
      /* keep input so learner doesn't lose text */
    }
    setBusy(false);
  };

  if (saved) {
    return (
      <div className="enter flex items-center gap-1.5 text-xs text-ok">
        <Icon name="check" size={13} />
        <span className="truncate">Сохранено в «Мои грабли»: {saved}</span>
      </div>
    );
  }

  return (
    <div className={cx("flex items-center gap-1.5", compact ? "mt-2" : "-mt-1")}>
      <input
        type="text"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            save();
          }
        }}
        placeholder={placeholder ?? "Своё правило одной строкой («Мои грабли»)…"}
        className={cx(inputClass, "h-7 flex-1 text-xs")}
        disabled={busy}
      />
      <Button small variant="ghost" onClick={save} disabled={!text.trim() || busy}>
        {busy ? "…" : "В грабли"}
      </Button>
    </div>
  );
}

function Item({
  item,
  busy,
  onAnswer,
  onInvalid,
  books,
  onBook,
  marked,
  onMark,
  showReflect,
  onReflect,
  topicId,
  sessionId,
}: {
  item: TranscriptItem;
  busy: boolean;
  onAnswer: (id: number, a: AnswerPayload) => void;
  onInvalid: (id: number, d: string) => void;
  books: LinkBook[];
  onBook: (book: number, page: number) => void;
  marked: Set<string>;
  onMark: (kind: StepFeedbackKind, text: string) => void;
  showReflect?: boolean;
  onReflect?: (attemptId: number, msg: string) => void;
  topicId: number;
  sessionId: number;
}) {
  if (item.type === "assistant") {
    return (
      <>
        <Prose text={item.text} className="prose-lesson" books={books} onBook={onBook} />
        <StepMarks text={item.text} marked={marked} onMark={onMark} />
      </>
    );
  }
  if (item.type === "user") return <Said>{item.text}</Said>;
  if (item.type === "event") {
    return (
      <div className="enter flex items-center gap-3 text-xs text-muted">
        <span className="h-px flex-1 bg-border" />
        {item.text}
        <span className="h-px flex-1 bg-border" />
      </div>
    );
  }
  return (
    <>
      <QuestionCard item={item} busy={busy} onAnswer={onAnswer} onInvalid={onInvalid} />
      <StepMarks text={item.question.prompt} marked={marked} onMark={onMark} />
      {showReflect && onReflect && (
        <>
          <ErrorReflectStrip disabled={busy} onPick={(msg) => onReflect(item.attemptId, msg)} />
          <TakeawayInput topicId={topicId} sessionId={sessionId} nodeKey={item.question.node_key} />
        </>
      )}
    </>
  );
}

/** The learner's own words, set against the right edge like a chat request. */
function Said({ children, small }: { children: React.ReactNode; small?: boolean }) {
  return (
    <div
      className={cx(
        "enter ml-auto w-fit max-w-[85%] rounded-md bg-accent-soft whitespace-pre-wrap text-bright",
        small ? "px-3 py-1.5 text-sm" : "px-3.5 py-2",
      )}
    >
      {children}
    </div>
  );
}

function SummaryList({ title, tone, items }: { title: string; tone: "ok" | "warn"; items: string[] }) {
  if (!items.length) return null;
  return (
    <div>
      <h3 className="mb-1.5 text-xs font-semibold text-muted">{title}</h3>
      <ul className="space-y-1">
        {items.map((s, i) => (
          <li key={i} className="flex gap-2">
            <Icon name={tone === "ok" ? "check" : "info"} className={cx("mt-[3px]", tone === "ok" ? "text-ok" : "text-warn")} />
            <span>{s}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function formatChars(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2).replace(".", ",")} млн`;
  if (n >= 10_000) return `${Math.round(n / 1000)} тыс.`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(".", ",")} тыс.`;
  return String(n);
}

function ContextBadge({ context }: { context: SessionView["context"] }) {
  const tone =
    context.level === "critical"
      ? "bg-bad-soft font-medium text-bad"
      : context.level === "warn"
        ? "bg-warn-soft font-medium text-warn"
        : "bg-surface-2 text-muted";
  const saved = context.savedChars > 0 ? ` (оптимизация сэкономила ${context.savedChars.toLocaleString("ru-RU")} симв.)` : "";
  const title = `Размер контекста урока: ${context.chars.toLocaleString("ru-RU")} из ${context.limit.toLocaleString("ru-RU")} символов${saved}`;
  return (
    <span className={cx("rounded px-2 py-1 text-xs whitespace-nowrap tabular-nums", tone)} title={title}>
      {context.level === "ok" ? `${formatChars(context.chars)} симв.` : `${formatChars(context.chars)} / 1 млн`}
    </span>
  );
}

function Timer({ startedAt, endedAt, planned }: { startedAt: number; endedAt: number | null; planned: number | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (endedAt) return;
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, [endedAt]);
  const min = Math.max(0, Math.floor(((endedAt ?? now) - startedAt) / 60_000));
  const over = planned !== null && min >= planned;
  return (
    <span
      className={cx("rounded px-2 py-1 text-xs whitespace-nowrap tabular-nums", over ? "bg-warn-soft font-medium text-warn" : "bg-surface-2 text-muted")}
      title="Время сессии"
    >
      {min}
      {planned ? ` из ${planned}` : ""} мин
    </span>
  );
}

function ParkingSheet({ view, open, onClose, onChanged }: { view: SessionView; open: boolean; onClose: () => void; onChanged: () => void }) {
  const [text, setText] = useState("");
  const [saved, setSaved] = useState(false);
  const add = async () => {
    if (!text.trim()) return;
    await api("/api/parking", { body: { topicId: view.topic.id, sessionId: view.id, text } });
    setText("");
    setSaved(true);
    onChanged();
    setTimeout(() => {
      setSaved(false);
      onClose();
    }, 700);
  };
  return (
    <Sheet open={open} onClose={onClose} title="Парковка">
      <div className="space-y-3">
        <p className="text-sm text-muted">Запиши постороннюю мысль или вопрос и вернись к уроку. Список хранится в теме; репетитор увидит его на следующем уроке.</p>
        <textarea className={cx(inputClass, "min-h-24 resize-y")} value={text} onChange={(e) => setText(e.target.value)} placeholder="Потом разобраться, почему…" autoFocus />
        <Button variant="primary" className="w-full" onClick={add} disabled={!text.trim()}>
          {saved ? "Отложено" : "Отложить и вернуться к уроку"}
        </Button>
        {view.parkingOpen > 0 && <p className="text-xs text-muted">Уже отложено: {view.parkingOpen}</p>}
      </div>
    </Sheet>
  );
}

export default function SessionPage() {
  const { id } = useParams<{ id: string }>();
  const [view, setView] = useState<SessionView | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [emergencyBusy, setEmergencyBusy] = useState(false);
  const [streaming, setStreaming] = useState("");
  const [status, setStatus] = useState("");
  const [message, setMessage] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [book, setBook] = useState<{ id: number; page: number } | null>(null);
  const openBook = useCallback((id: number, page: number) => setBook({ id, page }), []);
  const [sheet, setSheet] = useState<null | "parking" | "plan" | "finish">(null);
  const [zen, setZen] = useState(false);
  const [milestones, setMilestones] = useState<{ key: string; title: string; nextTitle: string | null; mastered: number; total: number }[]>([]);
  const knownMasteredRef = useRef<Set<string> | null>(null);
  const [sideOpen, setSideOpen] = useState(false);
  const [sideTab, setSideTab] = useState<SidePanelTab>("chat");
  const [sideQuote, setSideQuote] = useState("");
  const [sandboxLang, setSandboxLang] = useState<Language>("python");
  const [sandboxCode, setSandboxCode] = useState("");
  const [reflectedIds, setReflectedIds] = useState<Set<number>>(new Set());
  const [cardsBusy, setCardsBusy] = useState(false);
  const [cardsAdded, setCardsAdded] = useState<number | null>(null);
  const [selPop, setSelPop] = useState<{ text: string; top: number; left: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const started = useRef(false);
  const bottom = useRef<HTMLDivElement>(null);
  const lessonRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const v = await api<SessionView>(`/api/sessions/${id}`);
      const masteredKeys = new Set(v.plan.filter((n) => n.status === "mastered").map((n) => n.key));
      if (knownMasteredRef.current === null) {
        knownMasteredRef.current = masteredKeys;
      } else {
        const newly = v.plan.filter((n) => n.status === "mastered" && !knownMasteredRef.current!.has(n.key));
        if (newly.length > 0) {
          const nextUnlocked = v.plan.find((n) => n.status !== "mastered" && n.available)?.title ?? null;
          setMilestones((prev) => {
            const seen = new Set(prev.map((m) => m.key));
            const add = newly
              .filter((n) => !seen.has(n.key))
              .map((n) => ({
                key: n.key,
                title: n.title,
                nextTitle: nextUnlocked,
                mastered: masteredKeys.size,
                total: v.plan.length,
              }));
            return add.length ? [...prev, ...add] : prev;
          });
        }
        knownMasteredRef.current = masteredKeys;
      }
      setView(v);
      return v;
    } catch (e) {
      setFatal(e instanceof Error ? e.message : String(e));
      return null;
    }
  }, [id]);

  const send = useCallback(
    async (input: TurnInput) => {
      setBusy(true);
      setError(null);
      setStreaming("");
      setStatus("Думаю…");
      let sep = false;
      try {
        await streamPost(`/api/sessions/${id}/turn`, input, (e) => {
          if (e.type === "text") {
            setStreaming((s) => s + (sep ? "\n\n" : "") + e.delta);
            sep = false;
            setStatus("");
          } else if (e.type === "text_end") sep = true;
          else if (e.type === "status") setStatus(e.text);
          else if (e.type === "error") setError(e.message);
        });
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
      const fresh = await load();
      if (fresh?.endedAt) setError(null);
      notifyChanged();
      setStreaming("");
      setStatus("");
      setBusy(false);
    },
    [id, load],
  );

  const emergencyFinish = useCallback(async () => {
    setEmergencyBusy(true);
    setSheet(null);
    setError(null);
    try {
      await api(`/api/sessions/${id}/emergency-finish`, { body: {} });
      setStreaming("");
      setStatus("");
      setBusy(false);
      await load();
      notifyChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setEmergencyBusy(false);
    }
  }, [id, load]);

  // First load: start the session if nothing has happened yet.
  useEffect(() => {
    load().then((v) => {
      if (v && !started.current && !v.endedAt && !v.running && v.transcript.length === 0 && !v.needsRetry) {
        started.current = true;
        send({ type: "start" });
      }
    });
  }, [load, send]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  // A turn may be running from another tab or an earlier page load: wait for it.
  useEffect(() => {
    if (!view?.running || busy) return;
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [view?.running, busy, load]);

  useEffect(() => {
    if (busy) bottom.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [streaming, busy, view?.transcript.length]);

  // Shortcut Ctrl+. / Cmd+. toggles the right-hand AI lesson assistant; Alt+F toggles Zen Focus mode.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === "." || e.code === "Period")) {
        e.preventDefault();
        setSideOpen((v) => !v);
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyF") {
        e.preventDefault();
        setZen((v) => !v);
      } else if (e.key === "Escape" && zen && !sheet && !book) {
        const tag = (document.activeElement as HTMLElement | null)?.tagName;
        if (tag !== "INPUT" && tag !== "TEXTAREA") setZen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zen, sheet, book]);

  // Apply data-zen on <html> so workbench chrome hides cleanly across all 6 visual styles.
  useEffect(() => {
    if (zen) document.documentElement.setAttribute("data-zen", "true");
    else document.documentElement.removeAttribute("data-zen");
    return () => document.documentElement.removeAttribute("data-zen");
  }, [zen]);

  // Clicking "▶ В песочницу" on any code block in this lesson opens the inline Sandbox tab beside the lesson.
  useEffect(() => {
    const onInlineSandbox = (e: Event) => {
      const ce = e as CustomEvent<{ language?: Language; code?: string }>;
      if (!ce.detail?.language) return;
      e.preventDefault();
      setSandboxLang(ce.detail.language);
      setSandboxCode(ce.detail.code ?? "");
      setSideTab("sandbox");
      setSideOpen(true);
    };
    window.addEventListener(INLINE_SANDBOX_EVENT, onInlineSandbox);
    return () => window.removeEventListener(INLINE_SANDBOX_EVENT, onInlineSandbox);
  }, []);

  // Selecting text inside the lesson column pops a quiet "Спросить справа" button.
  useEffect(() => {
    const checkSelection = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !lessonRef.current) {
        setSelPop(null);
        return;
      }
      const text = sel.toString().trim();
      if (text.length < 3 || text.length > 800) {
        setSelPop(null);
        return;
      }
      const anchor = sel.anchorNode;
      if (!anchor || !lessonRef.current.contains(anchor)) {
        setSelPop(null);
        return;
      }
      const el = anchor instanceof Element ? anchor : anchor.parentElement;
      if (el?.closest("input, textarea, .cm-editor")) {
        setSelPop(null);
        return;
      }
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (!rect.width && !rect.height) {
        setSelPop(null);
        return;
      }
      setSelPop({
        text,
        top: Math.max(52, rect.top - 36),
        left: Math.min(window.innerWidth - 170, Math.max(12, rect.left + rect.width / 2 - 72)),
      });
    };
    const onMouseUp = () => setTimeout(checkSelection, 10);
    const onKeyUp = () => setTimeout(checkSelection, 10);
    const onScroll = () => setSelPop(null);
    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("keyup", onKeyUp);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, []);

  if (fatal) {
    return (
      <>
        <TopNav tab="Сессия" icon="book" />
        <div className="mx-auto max-w-2xl p-4">
          <Notice tone="bad">{fatal}</Notice>
        </div>
      </>
    );
  }
  if (!view) return <Loading />;

  const items = view.transcript;
  // The current step starts at the learner's last action; earlier steps are folded away.
  let boundary = 0;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.type === "user" || (it.type === "question" && !it.pending)) {
      boundary = i;
      break;
    }
  }
  const shown = showHistory ? items : items.slice(boundary);
  const waiting = busy || view.running;
  const ended = !!view.endedAt;
  const overtime = view.plannedMinutes !== null && !ended && now - view.startedAt > view.plannedMinutes * 60_000;
  // The tutor stopped without a question: a theory step to read, then "Дальше".
  const canContinue = !waiting && !ended && !view.pendingAttemptId && !view.needsRetry && items.length > 0;

  const spent =
    view.usage.cost !== null && (view.usage.cost > 0 || view.usage.costKnown)
      ? formatCost(view.usage.cost, view.usage.costKnown)
      : `${formatTokens(view.usage.inputTokens + view.usage.cacheReadTokens + view.usage.outputTokens)} токенов`;

  const graded = items.flatMap((it) => (it.type === "question" && it.outcome ? [it.outcome] : []));
  const right = graded.filter((o) => o === "correct").length;
  const wrong = graded.filter((o) => o === "wrong" || o === "partial").length;
  let streak = 0;
  for (let i = graded.length - 1; i >= 0; i--) {
    if (graded[i] === "correct") streak++;
    else break;
  }
  const specialMode = parseSessionMode(view.goal);
  const modeLabel =
    specialMode?.type === "drill"
      ? "Тренажёр"
      : specialMode?.type === "capstone"
        ? "Боевое задание"
        : specialMode?.type === "exam_prep"
          ? "По списку"
          : KIND[view.kind];

  const marked = new Set(view.feedback.map((f) => `${f.kind}:${f.excerpt}`));
  const onMark = async (kind: StepFeedbackKind, text: string) => {
    const comment = kind === "wrong" && !marked.has(`${kind}:${excerptOf(text)}`) ? (window.prompt("Что не так? (можно оставить пустым)") ?? null) : "";
    if (comment === null) return;
    try {
      const r = await api<{ feedback: SessionView["feedback"] }>(`/api/sessions/${id}/feedback`, { body: { kind, text, comment } });
      setView((v) => (v ? { ...v, feedback: r.feedback } : v));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const onAnswer = (attemptId: number, answer: AnswerPayload) => send({ type: "answer", attemptId, answer });
  const onInvalid = (attemptId: number, detail: string) => send({ type: "invalid_question", attemptId, detail });
  const sendMessage = () => {
    const text = message.trim();
    if (!text || waiting) return;
    setMessage("");
    send({ type: "message", text });
  };

  // Offer 1-click error reflection only on the latest wrong/partial question while the session is active.
  let latestWrongAttemptId: number | null = null;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.type === "question" && !it.pending) {
      if (it.outcome === "wrong" || it.outcome === "partial") latestWrongAttemptId = it.attemptId;
      break;
    }
  }
  const onReflect = (attemptId: number, msg: string) => {
    setReflectedIds((prev) => new Set(prev).add(attemptId));
    send({ type: "message", text: msg });
  };
  const makeSessionCardsClick = async () => {
    if (cardsBusy) return;
    setCardsBusy(true);
    setError(null);
    try {
      const r = await api<{ added: number }>(`/api/sessions/${view.id}/cards`, { body: { count: 4 } });
      setCardsAdded(r.added);
      notifyChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setCardsBusy(false);
  };

  const masteredTotal = view.plan.filter((n) => n.status === "mastered").length;
  const planPct = view.plan.length > 0 ? Math.round((masteredTotal / view.plan.length) * 100) : 0;

  return (
    <div className="flex min-h-full flex-col">
      {zen ? (
        <div className="sticky top-0 z-30 bg-bg/90 backdrop-blur-sm">
          <div className="h-[2px] w-full bg-surface-2">
            <div className="h-full bg-accent transition-[width] duration-300" style={{ width: `${Math.max(4, planPct)}%` }} />
          </div>
          <div className="mx-auto flex max-w-3xl items-center justify-between gap-2 px-4 py-1.5">
            <span className="min-w-0 truncate text-xs text-muted">{view.topic.title}</span>
            <div className="flex items-center gap-1.5">
              <DailyGoalPill />
              <Button small variant={sideOpen ? "primary" : "ghost"} onClick={() => setSideOpen((v) => !v)} title="Помощник и песочница (Ctrl+.)">
                <Icon name="chat" size={13} />
              </Button>
              <Button small variant="secondary" onClick={() => setZen(false)} title="Выйти из режима фокуса (Esc)">
                Выйти из фокуса
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <TopNav
          tab={modeLabel}
          icon="book"
          crumbs={[{ label: view.topic.title, href: `/topics/${view.topic.id}` }, { label: modeLabel }]}
          busy={waiting}
          right={
            <>
              <DailyGoalPill />
              <Button
                small
                variant="ghost"
                onClick={() => setZen(true)}
                aria-pressed={zen}
                title="Режим «Дзен / Фокус»: скрыть всё лишнее (Alt+F)"
              >
                <Icon name="target" size={14} />
                <span className="hidden md:inline">Фокус</span>
              </Button>
              <Button
                small
                variant={sideOpen ? "primary" : "secondary"}
                onClick={() => setSideOpen((v) => !v)}
                aria-pressed={sideOpen}
                title="Открыть помощника с нейронкой справа от урока (Ctrl+.)"
              >
                <Icon name="chat" size={14} />
                <span className="hidden sm:inline">Помощник</span>
                {view.side.length > 0 && <Count n={Math.ceil(view.side.length / 2)} active={sideOpen} />}
              </Button>
              {view.books.length > 0 && (
                <Button small variant="ghost" onClick={() => setBook({ id: (view.books.find((b) => b.role === "main") ?? view.books[0]).id, page: book?.page ?? 1 })} title="Открыть учебник рядом с уроком">
                  <Icon name="book" size={14} /> Книга
                </Button>
              )}
              <ContextBadge context={view.context} />
              <Timer startedAt={view.startedAt} endedAt={view.endedAt} planned={view.plannedMinutes} />
            </>
          }
          status={
            <>
              <StatusItem icon="file">{view.topic.title}</StatusItem>
              <StatusItem icon="check" title="Верных ответов за сессию">
                {right}
              </StatusItem>
              <StatusItem icon="cross" title="Неверных и частично верных ответов за сессию">
                {wrong}
              </StatusItem>
              {view.plan.length > 0 && (
                <StatusItem title="Освоено идей плана">
                  План: {masteredTotal} из {view.plan.length}
                </StatusItem>
              )}
              {waiting && <StatusItem>Репетитор работает…</StatusItem>}
              <StatusItem title={`Размер контекста: ${view.context.chars.toLocaleString("ru-RU")} из ${view.context.limit.toLocaleString("ru-RU")} симв.`}>
                Контекст: {formatChars(view.context.chars)} / 1 млн
              </StatusItem>
              <StatusItem title="Расход за сессию">
                {spent}
              </StatusItem>
              <StatusItem>{ended ? "Сессия завершена" : KIND[view.kind]}</StatusItem>
            </>
          }
        />
      )}

      {/* Split-view: lesson notebook on the left, optional dockable AI assistant on the right. */}
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          {specialMode?.type === "drill" && (
            <div className="border-b border-border bg-surface/70 px-4 py-2">
              <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
                <Badge tone="accent">Тренажёр</Badge>
                <span className="min-w-0 truncate font-medium text-bright">{specialMode.target}</span>
                <span className="text-muted tabular-nums">
                  Решено {Math.min(graded.length, specialMode.count)} из {specialMode.count}
                </span>
                {streak >= 2 && <Badge tone="ok">Серия: {streak} подряд</Badge>}
                <div className="ml-auto flex items-center gap-1" aria-label="Прогресс тренажёра">
                  {Array.from({ length: specialMode.count }, (_, idx) => {
                    const o = graded[idx];
                    return (
                      <span
                        key={idx}
                        className={cx(
                          "h-2 w-4 rounded-[2px]",
                          o === "correct" ? "bg-ok" : o === "wrong" ? "bg-bad" : o === "partial" ? "bg-warn" : idx === graded.length && !ended ? "bg-accent" : "bg-surface-2",
                        )}
                      />
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {specialMode?.type === "capstone" && (
            <div className="border-b border-border bg-surface/70 px-4 py-2">
              <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-2 text-xs">
                <Badge tone="accent">Боевое задание</Badge>
                <span className="text-muted">{specialMode.focus || "Сквозная практическая задача по ключевым узлам темы"}</span>
              </div>
            </div>
          )}

          {specialMode?.type === "exam_prep" && (
            <div className="border-b border-border bg-surface/70 px-4 py-2">
              <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-2 text-xs">
                <Badge tone="accent">По списку</Badge>
                <span className="text-muted">{specialMode.focus || "Охват всех тем и типов заданий из цели и материалов"}</span>
              </div>
            </div>
          )}

          {/* The lesson reads like a notebook document: prose with question cells in between. */}
          <div ref={lessonRef} className="mx-auto w-full max-w-3xl flex-1">
            <div className="space-y-5 px-4 pt-4 pb-8 sm:px-8">
        {boundary > 0 && (
          <button
            onClick={() => setShowHistory((v) => !v)}
            className="flex items-center gap-1.5 rounded-sm px-1.5 py-1 text-[13px] text-muted hover:bg-surface-2 hover:text-bright"
          >
            <Icon name="chevron" size={14} className={cx("transition-transform duration-150", showHistory && "rotate-90")} />
            {showHistory ? "Скрыть предыдущие шаги" : `Предыдущие шаги: ${boundary}`}
          </button>
        )}

        {shown.map((it, i) => (
          <Item
            key={it.type === "question" ? `q${it.attemptId}` : `${(showHistory ? 0 : boundary) + i}-${it.type}`}
            item={it}
            busy={waiting}
            onAnswer={onAnswer}
            onInvalid={onInvalid}
            books={view.books}
            onBook={openBook}
            marked={marked}
            onMark={onMark}
            showReflect={!ended && !waiting && it.type === "question" && it.attemptId === latestWrongAttemptId && !reflectedIds.has(it.attemptId)}
            onReflect={onReflect}
            topicId={view.topic.id}
            sessionId={view.id}
          />
        ))}

        {milestones.length > 0 && !ended && (
          <div className="space-y-2">
            {milestones.map((m) => (
              <div
                key={m.key}
                className="enter flex items-start gap-3 rounded-md border border-ok/40 border-l-2 border-l-ok bg-ok-soft/45 px-3.5 py-2.5 text-sm"
              >
                <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-ok text-xs text-white">✓</span>
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-bright">Идея «{m.title}» освоена</div>
                  <div className="mt-0.5 text-xs text-muted">
                    Освоено {m.mastered} из {m.total}
                    {m.nextTitle ? ` · открылась следующая: «${m.nextTitle}»` : " · все идеи плана закрыты!"}
                  </div>
                  <TakeawayInput
                    topicId={view.topic.id}
                    sessionId={view.id}
                    nodeKey={m.key}
                    compact
                    placeholder="Зафиксируй главное правило по этой идее одной строкой (необязательно)…"
                  />
                </div>
                <button
                  type="button"
                  aria-label="Скрыть уведомление"
                  onClick={() => setMilestones((prev) => prev.filter((x) => x.key !== m.key))}
                  className="grid size-6 shrink-0 place-items-center rounded-sm text-muted hover:bg-surface-2 hover:text-bright"
                >
                  <Icon name="cross" size={12} />
                </button>
              </div>
            ))}
          </div>
        )}

        {streaming && <Prose text={streaming} className="prose-lesson streaming" books={view.books} onBook={openBook} />}
        {waiting && (
          <div className="appear flex items-center gap-2.5 text-sm text-muted" aria-live="polite">
            <Dots /> {status || (streaming ? "" : "Репетитор работает…")}
          </div>
        )}

        {canContinue && (
          <div className="enter flex flex-wrap items-center gap-2">
            <Button variant="primary" autoFocus onClick={() => send({ type: "continue" })}>
              Дальше
            </Button>
            <Button variant="ghost" onClick={() => send({ type: "more" })} title="Разобрать эту идею глубже, с другой стороны">
              Объясни подробнее
            </Button>
          </div>
        )}

        {error && (
          <div className="enter">
            <Notice tone="bad">
              <div className="space-y-2">
                <div>{error}</div>
                {!ended && (
                  <div>
                    <Button small variant="danger" disabled={emergencyBusy} onClick={emergencyFinish}>
                      {emergencyBusy ? "Завершаю…" : "Экстренно завершить урок без нейронки"}
                    </Button>
                  </div>
                )}
              </div>
            </Notice>
          </div>
        )}
        {!waiting && view.needsRetry && (
          <Button variant="primary" onClick={() => send({ type: "retry" })}>
            Повторить
          </Button>
        )}

        {!ended && view.context.level === "warn" && (
          <div className="enter">
            <Notice tone="warn">
              <div className="space-y-2">
                <p>
                  Контекст урока приближается к лимиту ({formatChars(view.context.chars)} из 1 млн символов). Скоро ответы просто перестанут доходить до репетитора из-за лимита
                  контекста — лучше завершить обучение сейчас и продолжить в новой сессии.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button small variant="primary" disabled={waiting || emergencyBusy} onClick={() => send({ type: "finish" })}>
                    Завершить и подвести итог
                  </Button>
                  <Button small variant="danger" disabled={emergencyBusy} onClick={emergencyFinish}>
                    {emergencyBusy ? "Завершаю…" : "Экстренно завершить (без нейронки)"}
                  </Button>
                </div>
              </div>
            </Notice>
          </div>
        )}

        {!ended && view.context.level === "critical" && (
          <div className="enter">
            <Notice tone="bad">
              <div className="space-y-2">
                <p>
                  Контекст урока почти достиг лимита ({formatChars(view.context.chars)} из 1 млн символов)! Скоро ответы и даже запрос на завершение не смогут дойти до репетитора.
                  Завершай урок прямо сейчас.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button small variant="danger" disabled={emergencyBusy} onClick={emergencyFinish}>
                    {emergencyBusy ? "Завершаю…" : "Экстренно завершить (без нейронки)"}
                  </Button>
                  <Button small variant="secondary" disabled={waiting || emergencyBusy} onClick={() => send({ type: "finish" })}>
                    Попробовать с итогом модели
                  </Button>
                </div>
              </div>
            </Notice>
          </div>
        )}

        {overtime && !waiting && (
          <div className="enter">
          <Notice tone="warn">
            Запланированное время вышло. Лучше закончить сейчас и вернуться завтра, чем продолжать уставшим.{" "}
            <button className="font-medium underline" onClick={() => send({ type: "finish" })}>
              Завершить и подвести итог
            </button>
          </Notice>
          </div>
        )}

        {ended && (
          <section className="enter space-y-4 rounded-md border border-border bg-surface p-4 sm:p-5">
            <h2 className="text-lg text-bright">Итог сессии</h2>
            {view.summary ? (
              <>
                <SummaryList title="Освоено" tone="ok" items={view.summary.learned} />
                <SummaryList title="Слабые места" tone="warn" items={view.summary.weak} />
                <div className="rounded-sm border border-border border-l-2 border-l-accent bg-bg/60 px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-accent">Якорь на следующий раз</h3>
                    <span className="text-[11px] text-muted">~10 мин</span>
                  </div>
                  <p className="mt-1 text-sm text-bright">{view.summary.next}</p>
                </div>
              </>
            ) : (
              <p className="text-muted">Сессия завершена.</p>
            )}
            <p className="text-xs text-muted">
              Расход: {formatTokens(view.usage.inputTokens + view.usage.cacheReadTokens)} токенов на вход, {formatTokens(view.usage.outputTokens)} на выход
              {view.usage.cost !== null && (view.usage.cost > 0 || view.usage.costKnown) ? `, ${formatCost(view.usage.cost, view.usage.costKnown)}` : ""}
            </p>
            <div className="flex flex-wrap gap-2">
              <LinkButton href={`/topics/${view.topic.id}`} variant="primary">
                Вернуться к теме
              </LinkButton>
              {cardsAdded !== null ? (
                <LinkButton href={`/review?topic=${view.topic.id}`} variant="secondary">
                  <Icon name="check" className="text-ok" /> Добавлено карточек: {cardsAdded} · В повторение →
                </LinkButton>
              ) : (
                (wrong > 0 || (view.summary?.weak?.length ?? 0) > 0 || right > 0) && (
                  <Button variant="secondary" onClick={makeSessionCardsClick} disabled={cardsBusy}>
                    <Icon name="cards" />{" "}
                    {cardsBusy
                      ? "Создаю карточки…"
                      : wrong > 0
                        ? `Сделать карточки по ошибкам (${wrong})`
                        : "Сделать карточки по слабым местам"}
                  </Button>
                )
              )}
              <LinkButton href={`/topics/${view.topic.id}?tab=notes`}>Обновить шпаргалку</LinkButton>
            </div>
          </section>
        )}
        <div ref={bottom} />
            </div>
          </div>

          {!ended && (
            <div className="safe-bottom sticky bottom-0 z-20 border-t border-border bg-surface px-3 pt-2.5 sm:pb-2">
              <div className="mx-auto flex max-w-3xl items-end gap-2 sm:px-5">
                <textarea
                  className={cx(inputClass, "max-h-32 min-h-10 flex-1 resize-none sm:min-h-[30px]")}
                  rows={1}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      sendMessage();
                    }
                  }}
                  placeholder={view.pendingAttemptId ? "Не понял вопрос? Напиши репетитору" : "Написать репетитору"}
                />
                <Button variant="primary" className="w-10 px-0 sm:w-[34px]" onClick={sendMessage} disabled={waiting || !message.trim()} aria-label="Отправить">
                  <Icon name="up" className="[stroke-width:1.6]" />
                </Button>
              </div>
              <div className="mx-auto mt-1.5 flex max-w-3xl items-center gap-1 overflow-x-auto sm:px-5">
                <Button
                  small
                  variant={sideOpen ? "secondary" : "ghost"}
                  className="shrink-0 px-2.5 whitespace-nowrap"
                  onClick={() => setSideOpen((v) => !v)}
                  title="Открыть помощника с нейронкой справа от урока (Ctrl+.)"
                >
                  <Icon name="chat" size={13} />
                  <span>
                    Помощник<span className="hidden sm:inline"> справа</span>
                  </span>
                </Button>
                {view.pendingAttemptId !== null && (
                  <Button
                    small
                    variant="ghost"
                    className="shrink-0 px-2.5 whitespace-nowrap"
                    onClick={() => send({ type: "more" })}
                    disabled={waiting}
                    title="Сначала разобрать идею подробнее, потом ответить: вопрос вернётся"
                  >
                    Подробнее
                  </Button>
                )}
                <Button small variant="ghost" className="shrink-0 px-2.5 whitespace-nowrap" onClick={() => setSheet("parking")}>
                  Парковка
                  {view.parkingOpen > 0 && <Count n={view.parkingOpen} />}
                </Button>
                <Button small variant="ghost" className="shrink-0 px-2.5 whitespace-nowrap" onClick={() => setSheet("plan")}>
                  План
                </Button>
                <Button small variant="ghost" className="ml-auto shrink-0 px-2.5 whitespace-nowrap" onClick={() => setSheet("finish")}>
                  Завершить
                </Button>
              </div>
            </div>
          )}
        </div>

        <LessonSideChat
          view={view}
          open={sideOpen}
          tab={sideTab}
          onTabChange={setSideTab}
          quote={sideQuote}
          onQuoteChange={setSideQuote}
          sandboxLang={sandboxLang}
          sandboxCode={sandboxCode}
          onSandboxLangChange={setSandboxLang}
          onSandboxCodeChange={setSandboxCode}
          onClose={() => setSideOpen(false)}
          onChanged={load}
        />
      </div>

      {selPop && (
        <button
          type="button"
          onMouseDown={(e) => {
            e.preventDefault();
            setSideQuote(selPop.text);
            setSideTab("chat");
            setSideOpen(true);
            setSelPop(null);
            window.getSelection()?.removeAllRanges();
          }}
          style={{ top: selPop.top, left: selPop.left }}
          className="fixed z-40 inline-flex items-center gap-1.5 rounded-md border border-accent bg-surface px-2.5 py-1 text-xs font-medium text-bright shadow-widget hover:bg-accent-soft"
        >
          <Icon name="chat" size={13} className="text-accent" />
          Спросить справа
        </button>
      )}

      <ParkingSheet view={view} open={sheet === "parking"} onClose={() => setSheet(null)} onChanged={load} />
      <Sheet open={!!book} onClose={() => setBook(null)} title={view.books.find((b) => b.id === book?.id)?.name ?? "Книга"} wide>
        {book && <BookViewer key={book.id} bookId={book.id} page={book.page} />}
      </Sheet>
      <Sheet open={sheet === "plan"} onClose={() => setSheet(null)} title="План обучения" wide>
        <PlanGraph plan={view.plan} />
      </Sheet>
      <Sheet open={sheet === "finish"} onClose={() => setSheet(null)} title="Завершить сессию?">
        <div className="space-y-4">
          <div className="space-y-3">
            <p className="text-sm text-muted">Репетитор подведёт итог: что освоено, где слабые места и с чего начать в следующий раз. Прогресс по узлам уже сохранён.</p>
            <p className="text-sm text-muted">
              Контекст: {formatChars(view.context.chars)} из 1 млн символов · Расход за сессию: {spent}.
            </p>
            <Button
              variant="primary"
              className="w-full"
              disabled={waiting || emergencyBusy}
              onClick={() => {
                setSheet(null);
                send({ type: "finish" });
              }}
            >
              Завершить и подвести итог
            </Button>
          </div>

          <div className="space-y-2 border-t border-border pt-3">
            <p className="text-xs text-muted">
              Если контекст переполнен или модель не отвечает, можно закрыть урок сразу без запроса к нейронке — прогресс сохранится, а краткий итог соберётся локально из базы.
            </p>
            <Button variant="danger" className="w-full" disabled={emergencyBusy} onClick={emergencyFinish}>
              {emergencyBusy ? "Завершаю…" : "Экстренно завершить без нейронки"}
            </Button>
          </div>
        </div>
      </Sheet>
    </div>
  );
}
