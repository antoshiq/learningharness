"use client";

import { SectionTabs } from "./ui";

/** Unified verification switcher linking Test, Oral exam, and Feynman explanation for one topic. */
export function CheckTabs({ topicId, active, hasPlan = true }: { topicId: number | null; active: "exam" | "oral" | "feynman"; hasPlan?: boolean }) {
  if (!topicId) return null;
  return (
    <SectionTabs
      items={[
        { href: `/exam?topic=${topicId}`, label: "Тест", icon: "check", active: active === "exam" },
        ...(hasPlan ? [{ href: `/oral?topic=${topicId}`, label: "Устный зачёт", icon: "chat" as const, active: active === "oral" }] : []),
        { href: `/explain?topic=${topicId}`, label: "Фейнман (1 идея)", icon: "note", active: active === "feynman" },
      ]}
    />
  );
}
