"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Card, Icon, Loading, Notice, Page, TopNav } from "@/components/ui";
import { api } from "@/lib/api";

/** Unified verification entry: redirects when ?mode= is given, or offers the 3 check formats. */
export default function CheckPage() {
  const router = useRouter();
  const [topic, setTopic] = useState<{ id: number; title: string; plan: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const id = Number(q.get("topic"));
    const mode = q.get("mode");
    const node = q.get("node");
    if (!id) {
      setError("Открой «Проверить себя» со страницы темы или модуля.");
      return;
    }
    if (mode === "exam") {
      router.replace(`/exam?topic=${id}`);
      return;
    }
    if (mode === "oral") {
      router.replace(`/oral?topic=${id}`);
      return;
    }
    if (mode === "feynman" || mode === "explain") {
      router.replace(`/explain?topic=${id}${node ? `&node=${encodeURIComponent(node)}` : ""}`);
      return;
    }
    api<{ topic: { id: number; title: string }; plan: unknown[] }>(`/api/topics/${id}`)
      .then((d) => setTopic({ id: d.topic.id, title: d.topic.title, plan: d.plan.length }))
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [router]);

  return (
    <>
      <TopNav tab="Проверить себя" icon="check" crumbs={topic ? [{ label: topic.title, href: `/topics/${topic.id}` }, { label: "Проверить себя" }] : [{ label: "Проверить себя" }]} />
      <Page narrow>
        <h1 className="text-[26px] leading-tight font-normal text-bright">Проверить себя{topic ? `: ${topic.title}` : ""}</h1>
        <p className="mt-1 mb-6 max-w-[64ch] text-muted">Выбери формат проверки: письменный тест на время, устный зачёт или объяснение одной идеи своими словами по методу Фейнмана.</p>
        {error && <Notice tone="bad">{error}</Notice>}
        {!topic ? (
          !error && <Loading />
        ) : (
          <div className="grid gap-3">
            <Link href={`/exam?topic=${topic.id}`} className="group block">
              <Card className="flex items-start gap-3 transition-colors group-hover:border-accent">
                <Icon name="check" size={20} className="mt-0.5 text-accent" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-bright group-hover:text-accent">Боевой тест</div>
                  <p className="mt-0.5 text-sm text-muted">10–25 вопросов по всем идеям подряд, таймер, без подсказок. В конце разбор по каждой идее и авто-запись в FSRS.</p>
                </div>
                <Icon name="chevron" size={16} className="mt-1 text-muted group-hover:text-accent" />
              </Card>
            </Link>
            {topic.plan > 0 && (
              <Link href={`/oral?topic=${topic.id}`} className="group block">
                <Card className="flex items-start gap-3 transition-colors group-hover:border-accent">
                  <Icon name="chat" size={20} className="mt-0.5 text-accent" />
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-bright group-hover:text-accent">Устный зачёт</div>
                    <p className="mt-0.5 text-sm text-muted">Экзаменатор задаёт вопросы вслух, ты отвечаешь голосом или текстом. Оценка понимания по каждой идее.</p>
                  </div>
                  <Icon name="chevron" size={16} className="mt-1 text-muted group-hover:text-accent" />
                </Card>
              </Link>
            )}
            <Link href={`/explain?topic=${topic.id}`} className="group block">
              <Card className="flex items-start gap-3 transition-colors group-hover:border-accent">
                <Icon name="note" size={20} className="mt-0.5 text-accent" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-bright group-hover:text-accent">Фильтр Фейнмана (1 идея)</div>
                  <p className="mt-0.5 text-sm text-muted">Объясни концепт своими словами (текстом или голосом) без шпаргалки — репетитор найдёт пробелы и задаст уточняющий вопрос.</p>
                </div>
                <Icon name="chevron" size={16} className="mt-1 text-muted group-hover:text-accent" />
              </Card>
            </Link>
          </div>
        )}
      </Page>
    </>
  );
}
