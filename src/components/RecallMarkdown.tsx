"use client";

import { useRef, useState } from "react";
import { Markdown } from "./Markdown";
import { Button, cx, Icon } from "./ui";

const RECALL_SELECTOR = ".katex, pre, :not(pre) > code, strong, blockquote";

/**
 * Markdown viewer with an optional Active Recall blur mode: hides formulas,
 * code blocks, key bold terms, and blockquotes until the learner clicks each
 * masked piece to check their memory.
 */
export function RecallMarkdown({ text, className }: { text: string; className?: string }) {
  const [recall, setRecall] = useState(false);
  const [revealedCount, setRevealedCount] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);

  const clearRevealed = () => {
    containerRef.current?.querySelectorAll(".recall-revealed").forEach((el) => el.classList.remove("recall-revealed"));
    setRevealedCount(0);
  };

  const toggleRecall = () => {
    clearRevealed();
    setRecall((v) => !v);
  };

  const revealAll = () => {
    const els = containerRef.current?.querySelectorAll(RECALL_SELECTOR);
    if (!els) return;
    els.forEach((el) => el.classList.add("recall-revealed"));
    setRevealedCount(els.length);
  };

  const onClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!recall) return;
    const target = (e.target as HTMLElement | null)?.closest(RECALL_SELECTOR);
    if (!target || !containerRef.current?.contains(target)) return;
    target.classList.toggle("recall-revealed");
    setRevealedCount(containerRef.current.querySelectorAll(".recall-revealed").length);
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <Button small variant={recall ? "primary" : "ghost"} onClick={toggleRecall} aria-pressed={recall}>
          <Icon name="contrast" size={14} />
          {recall ? "Самопроверка включена" : "Режим самопроверки"}
        </Button>
        {recall && (
          <>
            <span className="text-xs text-muted">Формулы, код и термины скрыты — нажимай на блок, чтобы проверить себя</span>
            <div className="ml-auto flex items-center gap-1.5">
              {revealedCount > 0 && (
                <Button small variant="ghost" onClick={clearRevealed}>
                  Скрыть снова
                </Button>
              )}
              <Button small variant="ghost" onClick={revealAll}>
                Открыть всё
              </Button>
            </div>
          </>
        )}
      </div>
      <div ref={containerRef} onClick={onClick} className={cx(recall && "recall-mode")}>
        <Markdown text={text} className={className} />
      </div>
    </div>
  );
}
