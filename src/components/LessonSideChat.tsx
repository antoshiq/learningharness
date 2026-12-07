"use client";

import { useEffect, useRef, useState } from "react";
import { api, streamPost } from "@/lib/api";
import type { Language } from "@/lib/types";
import type { SessionView } from "@/server/sessions";
import { Markdown } from "./Markdown";
import { MiniSandbox } from "./MiniSandbox";
import { Badge, Button, cx, Dots, Icon, inputClass, Notice, Sheet } from "./ui";

export type SidePanelTab = "chat" | "sandbox";

const QUICK_CHIPS = [
  { label: "Объясни проще", prompt: "Объясни этот момент простыми словами, как новичку." },
  { label: "Аналогия", prompt: "Приведи понятную аналогию из реальной жизни." },
  { label: "Пример в проде", prompt: "Покажи, как это используется на практике в реальных задачах." },
  { label: "Почему так?", prompt: "Почему это устроено именно так, а не иначе? Какая проблема решается?" },
] as const;

function SideChatBody({
  view,
  quote,
  onClearQuote,
  onChanged,
  inputRef,
}: {
  view: SessionView;
  quote: string;
  onClearQuote: () => void;
  onChanged: () => Promise<unknown> | void;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const [text, setText] = useState("");
  const [reply, setReply] = useState<string | null>(null);
  const [asked, setAsked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [parkedIdx, setParkedIdx] = useState<Set<number>>(new Set());
  const scrollEnd = useRef<HTMLDivElement>(null);
  const busy = reply !== null;
  const spoilerShield = view.pendingAttemptId !== null;

  useEffect(() => {
    scrollEnd.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [view.side.length, reply, asked]);

  const ask = async (overrideText?: string) => {
    const q = (overrideText ?? text).trim();
    const activeQuote = quote.trim();
    if ((!q && !activeQuote) || busy) return;
    const displayUser = activeQuote
      ? `${activeQuote
          .split(/\r?\n/)
          .map((l) => `> ${l}`)
          .join("\n")}\n\n${q || "Объясни этот фрагмент подробнее."}`
      : q;
    if (!overrideText) setText("");
    onClearQuote();
    setAsked(displayUser);
    setReply("");
    setError(null);
    try {
      await streamPost(`/api/sessions/${view.id}/side`, { text: q, quote: activeQuote || undefined }, (e) => {
        if (e.type === "text") setReply((r) => (r ?? "") + e.delta);
        if (e.type === "error") setError(e.message);
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    await onChanged();
    setReply(null);
    setAsked(null);
  };

  const parkReply = async (idx: number, content: string) => {
    const snippet = content.replace(/\s+/g, " ").trim().slice(0, 260);
    if (!snippet) return;
    try {
      await api("/api/parking", { body: { topicId: view.topic.id, sessionId: view.id, text: snippet } });
      setParkedIdx((prev) => new Set(prev).add(idx));
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Context & spoiler-shield strip */}
      <div className="flex items-center justify-between gap-2 border-b border-border bg-bg/40 px-3.5 py-2 text-xs text-muted">
        <span className="min-w-0 truncate">Не сбивает ход урока</span>
        {spoilerShield ? (
          <Badge tone="warn">Без спойлеров</Badge>
        ) : (
          <Badge tone="ok">Свободный разбор</Badge>
        )}
      </div>

      {/* Message stream */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 py-3">
        {view.side.length === 0 && !asked && (
          <div className="rounded-md border border-dashed border-border-strong bg-bg/50 p-3 text-xs leading-relaxed text-muted">
            <div className="font-medium text-bright">Задавай любые вопросы прямо во время урока</div>
            <p className="mt-1">
              Ассистент видит текущий фрагмент урока, но не трогает план репетитора. Можно также{" "}
              <span className="text-bright">выделить любой текст или код в уроке</span> и нажать «Спросить справа».
            </p>
            {spoilerShield && (
              <p className="mt-1.5 text-warn">
                Пока на экране открыт вопрос, ассистент объяснит термины и идею, но не выдаст готовый ответ.
              </p>
            )}
          </div>
        )}

        {view.side.map((m, i) =>
          m.role === "user" ? (
            <div key={i} className="enter ml-auto max-w-[90%] rounded-md bg-accent-soft px-3 py-2 text-sm text-bright">
              <Markdown text={m.text} className="text-sm [&_blockquote]:my-1 [&_blockquote]:border-accent/50 [&_blockquote]:text-xs [&_p]:my-1" />
            </div>
          ) : (
            <div key={i} className="enter space-y-1">
              <div className="rounded-md border border-border bg-bg/70 px-3 py-2">
                <Markdown text={m.text} className="text-[14px] leading-relaxed" />
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={parkedIdx.has(i)}
                  onClick={() => parkReply(i, m.text)}
                  className="rounded-sm px-1.5 py-0.5 text-[11px] text-muted hover:bg-surface-2 hover:text-bright disabled:text-ok"
                >
                  {parkedIdx.has(i) ? "✓ Сохранено на парковку" : "На парковку"}
                </button>
              </div>
            </div>
          ),
        )}

        {asked && (
          <div className="enter ml-auto max-w-[90%] rounded-md bg-accent-soft px-3 py-2 text-sm text-bright">
            <Markdown text={asked} className="text-sm [&_blockquote]:my-1 [&_blockquote]:border-accent/50 [&_blockquote]:text-xs [&_p]:my-1" />
          </div>
        )}
        {reply !== null && (
          <div className="enter rounded-md border border-border bg-bg/70 px-3 py-2">
            {reply ? <Markdown text={reply} className="streaming text-[14px] leading-relaxed" /> : <Dots />}
          </div>
        )}
        {error && <Notice tone="bad">{error}</Notice>}
        <div ref={scrollEnd} />
      </div>

      {/* Composer with quick chips & optional quote */}
      <div className="border-t border-border bg-surface p-3 space-y-2">
        {quote && (
          <div className="flex items-start gap-2 rounded-sm border border-accent/40 bg-accent-soft/50 px-2.5 py-1.5 text-xs">
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-medium text-accent">Фрагмент из урока</div>
              <div className="mt-0.5 line-clamp-3 whitespace-pre-wrap text-text">{quote}</div>
            </div>
            <button
              type="button"
              onClick={onClearQuote}
              aria-label="Убрать цитату"
              className="grid size-5 shrink-0 place-items-center rounded-sm text-muted hover:bg-surface-2 hover:text-bright"
            >
              <Icon name="cross" size={12} />
            </button>
          </div>
        )}

        <div className="flex flex-wrap gap-1.5">
          {QUICK_CHIPS.map((c) => (
            <button
              key={c.label}
              type="button"
              disabled={busy}
              onClick={() => ask(c.prompt)}
              className="rounded-sm border border-border bg-bg/70 px-2 py-1 text-[11px] text-muted transition-colors hover:border-accent hover:text-bright disabled:opacity-50"
            >
              {c.label}
            </button>
          ))}
        </div>

        <div className="flex items-end gap-1.5">
          <textarea
            ref={inputRef}
            className={cx(inputClass, "max-h-28 min-h-9 flex-1 resize-none text-sm")}
            rows={2}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                ask();
              }
            }}
            placeholder={quote ? "Спроси про выделенный фрагмент (или Enter)…" : "Задай вопрос по уроку…"}
          />
          <Button variant="primary" className="h-9 w-9 shrink-0 px-0" onClick={() => ask()} disabled={busy || (!text.trim() && !quote.trim())} aria-label="Спросить помощника">
            <Icon name="up" size={15} />
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * Dockable right-hand workspace beside the lesson:
 * - Tab 1 ("Помощник"): AI chat with automatic spoiler shield & selection quotes.
 * - Tab 2 ("Песочница"): inline Python/JS/SQL runner so learners stay in flow.
 * - On desktop (`lg:`): sits cleanly beside the lesson without covering it.
 * - On smaller viewports: opens as a standard slide-over Sheet.
 */
export function LessonSideChat({
  view,
  open,
  tab,
  onTabChange,
  quote,
  onQuoteChange,
  sandboxLang,
  sandboxCode,
  onSandboxLangChange,
  onSandboxCodeChange,
  onClose,
  onChanged,
}: {
  view: SessionView;
  open: boolean;
  tab: SidePanelTab;
  onTabChange: (t: SidePanelTab) => void;
  quote: string;
  onQuoteChange: (q: string) => void;
  sandboxLang: Language;
  sandboxCode: string;
  onSandboxLangChange: (l: Language) => void;
  onSandboxCodeChange: (c: string) => void;
  onClose: () => void;
  onChanged: () => Promise<unknown> | void;
}) {
  const desktopInput = useRef<HTMLTextAreaElement>(null);
  const mobileInput = useRef<HTMLTextAreaElement>(null);
  const [isDesktop, setIsDesktop] = useState(true);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const sync = () => setIsDesktop(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (!open || tab !== "chat") return;
    const t = setTimeout(() => {
      (isDesktop ? desktopInput : mobileInput).current?.focus();
    }, 40);
    return () => clearTimeout(t);
  }, [open, tab, quote, isDesktop]);

  if (!open) return null;

  const tabsBar = (
    <div className="flex items-center gap-1" role="tablist" aria-label="Правая панель урока">
      <button
        type="button"
        role="tab"
        aria-selected={tab === "chat"}
        onClick={() => onTabChange("chat")}
        className={cx(
          "inline-flex items-center gap-1.5 rounded-sm px-2 py-1 text-xs font-medium transition-colors",
          tab === "chat" ? "bg-accent-soft text-bright" : "text-muted hover:bg-surface-2 hover:text-bright",
        )}
      >
        <Icon name="chat" size={13} className={tab === "chat" ? "text-accent" : undefined} />
        Помощник
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={tab === "sandbox"}
        onClick={() => onTabChange("sandbox")}
        className={cx(
          "inline-flex items-center gap-1.5 rounded-sm px-2 py-1 text-xs font-medium transition-colors",
          tab === "sandbox" ? "bg-accent-soft text-bright" : "text-muted hover:bg-surface-2 hover:text-bright",
        )}
      >
        <Icon name="play" size={12} className={tab === "sandbox" ? "text-accent" : undefined} />
        Песочница
      </button>
    </div>
  );

  const body =
    tab === "chat" ? (
      <SideChatBody
        view={view}
        quote={quote}
        onClearQuote={() => onQuoteChange("")}
        onChanged={onChanged}
        inputRef={isDesktop ? desktopInput : mobileInput}
      />
    ) : (
      <MiniSandbox
        language={sandboxLang}
        code={sandboxCode}
        onLanguageChange={onSandboxLangChange}
        onCodeChange={onSandboxCodeChange}
        onAskAssistant={(snippet) => {
          onQuoteChange(snippet);
          onTabChange("chat");
        }}
      />
    );

  if (!isDesktop) {
    return (
      <Sheet open={open} onClose={onClose} title={tab === "chat" ? "Помощник по уроку" : "Песочница"}>
        <div className="-mx-4 -my-3 flex h-[74dvh] flex-col">
          <div className="border-b border-border px-3.5 py-2">{tabsBar}</div>
          {body}
        </div>
      </Sheet>
    );
  }

  return (
    <aside
      aria-label="Помощник по уроку"
      className="enter sticky top-9 flex h-[calc(100dvh-2.25rem)] w-[380px] shrink-0 flex-col border-l border-border bg-surface xl:w-[430px]"
    >
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        {tabsBar}
        <div className="flex items-center gap-1.5">
          <span className="hidden rounded-sm border border-border px-1 py-px font-mono text-[10px] text-muted xl:inline">Ctrl+.</span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть помощника"
            title="Закрыть (Ctrl+.)"
            className="grid size-7 place-items-center rounded-sm text-muted hover:bg-surface-2 hover:text-bright"
          >
            <Icon name="cross" size={14} />
          </button>
        </div>
      </div>
      {body}
    </aside>
  );
}
