"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { Stats } from "@/lib/types";
import { cx } from "./ui";
import { CHANGED_EVENT } from "./workbench-context";

/**
 * Compact live daily-goal ring + counter for the lesson & review top bar.
 * Silently refreshes after every graded answer via CHANGED_EVENT.
 */
export function DailyGoalPill() {
  const [goal, setGoal] = useState<{ today: number; target: number } | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () => {
      api<Stats>("/api/stats")
        .then((s) => {
          if (alive) setGoal({ today: s.goal.today, target: s.goal.target });
        })
        .catch(() => {});
    };
    load();
    window.addEventListener(CHANGED_EVENT, load);
    return () => {
      alive = false;
      window.removeEventListener(CHANGED_EVENT, load);
    };
  }, []);

  if (!goal) return null;

  const pct = Math.min(1, goal.target > 0 ? goal.today / goal.target : 0);
  const done = goal.today >= goal.target;
  const r = 6.5;
  const c = 2 * Math.PI * r;

  return (
    <Link
      href="/stats"
      title={done ? `Цель на день выполнена: ${goal.today} из ${goal.target}` : `Цель на день: ${goal.today} из ${goal.target} ответов`}
      className={cx(
        "inline-flex items-center gap-1.5 rounded px-2 py-1 text-xs whitespace-nowrap tabular-nums transition-colors",
        done ? "bg-ok-soft font-medium text-ok" : "bg-surface-2 text-muted hover:text-bright",
      )}
    >
      <svg width="16" height="16" viewBox="0 0 16 16" className="-rotate-90 shrink-0" aria-hidden>
        <circle cx="8" cy="8" r={r} fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2" />
        <circle
          cx="8"
          cy="8"
          r={r}
          fill="none"
          stroke={done ? "var(--ok)" : "var(--accent)"}
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - pct)}
        />
      </svg>
      <span>
        {goal.today}/{goal.target}
        {done ? " ✓" : ""}
      </span>
    </Link>
  );
}
