"use client";

import { useState } from "react";
import { runCode, type RunOutcome } from "@/lib/runner";
import { openInSandboxNewTab } from "@/lib/sandbox";
import type { Language } from "@/lib/types";
import { CodeEditor } from "./CodeEditor";
import { Button, cx, Icon, Segmented } from "./ui";

const DEFAULTS: Record<Language, string> = {
  python: "# Быстрая проверка идеи прямо рядом с уроком\nprint('ok')\n",
  javascript: "// Быстрая проверка идеи прямо рядом с уроком\nconsole.log('ok');\n",
  sql: "-- Настоящий PostgreSQL прямо в браузере\nSELECT 1 + 1 AS sum;\n",
};

const LANGS: [Language, string][] = [
  ["python", "Python"],
  ["javascript", "JS"],
  ["sql", "SQL"],
];

/**
 * Compact runnable code/SQL scratchpad docked right beside the active lesson.
 * Keeps learners in flow instead of switching tabs to /sandbox.
 */
export function MiniSandbox({
  language,
  code,
  onLanguageChange,
  onCodeChange,
  onAskAssistant,
}: {
  language: Language;
  code: string;
  onLanguageChange: (l: Language) => void;
  onCodeChange: (c: string) => void;
  onAskAssistant: (snippet: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<RunOutcome | null>(null);
  const [ranCode, setRanCode] = useState("");

  const activeCode = code || DEFAULTS[language];

  const run = async () => {
    if (busy) return;
    setBusy(true);
    const snap = activeCode;
    const res = await runCode(language, snap);
    setOut(res);
    setRanCode(snap);
    setBusy(false);
  };

  const ask = () => {
    const parts = [`\`\`\`${language}\n${activeCode.trim()}\n\`\`\``];
    if (out?.stdout?.trim()) parts.push(`Вывод:\n\`\`\`\n${out.stdout.trim().slice(0, 400)}\n\`\`\``);
    if (out?.error?.trim()) parts.push(`Ошибка:\n\`\`\`\n${out.error.trim().slice(0, 400)}\n\`\`\``);
    onAskAssistant(parts.join("\n"));
  };

  const errorLine = out?.errorAt && ranCode === activeCode ? out.errorAt.line : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-border bg-bg/40 px-3 py-2">
        <Segmented
          label="Язык песочницы"
          value={language}
          onChange={(l) => {
            onLanguageChange(l);
            if (!code.trim() || Object.values(DEFAULTS).includes(code)) {
              onCodeChange(DEFAULTS[l]);
            }
            setOut(null);
          }}
          options={LANGS}
        />
        <button
          type="button"
          onClick={() => openInSandboxNewTab(language, activeCode)}
          title="Открыть в полной песочнице в новой вкладке"
          className="rounded-sm px-1.5 py-1 text-[11px] text-muted hover:bg-surface-2 hover:text-bright"
        >
          На весь экран ↗
        </button>
      </div>

      <div
        className="min-h-0 flex-1 overflow-y-auto p-3 space-y-3"
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
            e.preventDefault();
            run();
          }
        }}
      >
        <div className="overflow-hidden rounded-sm border border-border-strong bg-bg">
          <CodeEditor
            value={activeCode}
            onChange={onCodeChange}
            language={language}
            minHeight="210px"
            errorLine={errorLine}
            errorMessage={out?.error?.split("\n").filter(Boolean).at(-1)}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button small variant="primary" onClick={run} disabled={busy}>
            <Icon name="play" size={13} /> {busy ? "Запускаю…" : "Запустить"}
          </Button>
          <Button small variant="ghost" onClick={ask} title="Передать этот код и вывод помощнику">
            <Icon name="chat" size={13} /> Спросить про код
          </Button>
          <span className="ml-auto text-[11px] text-muted">Ctrl+Enter</span>
        </div>

        {out && (
          <div className="space-y-2">
            {out.stdout && (
              <div>
                <div className="mb-1 text-[11px] font-medium text-muted">Вывод</div>
                <pre className="max-h-48 overflow-auto rounded-sm border border-border bg-bg px-2.5 py-2 font-mono text-xs whitespace-pre-wrap text-text">
                  {out.stdout}
                </pre>
              </div>
            )}
            {out.error && (
              <div>
                <div className="mb-1 text-[11px] font-medium text-bad">Ошибка</div>
                <pre className={cx("max-h-48 overflow-auto rounded-sm border border-bad/50 bg-bad-soft px-2.5 py-2 font-mono text-xs whitespace-pre-wrap text-bad")}>
                  {out.error}
                </pre>
              </div>
            )}
            {!out.stdout && !out.error && (
              <p className="text-xs text-muted">Готово, вывод пустой.</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
