import { eq } from "drizzle-orm";
import { IMMERSION_PRESETS } from "@/lib/immersion";
import { getDb, schema } from "@/server/db";
import { handle, intParam, json } from "@/server/http";
import { chatAs } from "@/server/llm";
import { isText } from "@/server/llm/types";
import { materialsText } from "@/server/materials";
import { repoSnapshotForMap } from "@/server/repo/pick";

const MAP_SYSTEM = `Ты составляешь «Карту 80/20» для глубокого погружения по методу MIT (Ultralearning).
Задача — за 5 минут чтения дать ученику ясную ментальную модель всей темы сверху вниз, без воды.

Формат (строго в Markdown, по-русски):
## Зачем это нужно
2–3 предложения: какую реальную задачу решает тема и где без неё не обойтись.

## Скелет темы (правило 80/20)
5–8 самых важных опорных идей в порядке зависимостей (нумерованный список). Для каждой — 1–2 чётких предложения сути (формулы в $...$).

## Как всё связано
Короткая схема \`\`\`mermaid (flowchart LR или TD, до 8 узлов, подписи в кавычках) — как опорные идеи опираются друг на друга.

## Главные ловушки
3–4 типичные ошибки, на которых чаще всего валятся на задачах и экзаменах.

## Маршрут погружения
2–3 предложения: в каком порядке бурить эти идеи и на что сделать упор.

Не пиши длинных лекций — объём до 450 слов, только концентрированная суть. Если даны файлы репозитория или приложенные материалы — опирайся строго на их реальный стек и содержание, не выдумывай технологии, которых в них нет.`;

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/topics/[id]/map — generates Phase 1 Pareto 80/20 map and stores it on topic.brief. */
export const POST = (_req: Request, ctx: Ctx) =>
  handle(async () => {
    const id = intParam((await ctx.params).id);
    const db = getDb();
    const topic = db.select().from(schema.topics).where(eq(schema.topics.id, id)).get();
    if (!topic) return json({ error: "Тема не найдена" }, 404);

    const preset = topic.preset ? IMMERSION_PRESETS[topic.preset] : null;
    const parts = [`Тема: ${topic.title}`];
    if (topic.goal) parts.push(`Цель ученика: ${topic.goal}`);
    if (preset) parts.push(`Выбранный темп погружения: ${preset.label} (${preset.duration}, ориентир ${preset.targetNodes[0]}–${preset.targetNodes[1]} ключевых идей).`);
    if (topic.repoMap) {
      parts.push(`Карта репозитория:\n${topic.repoMap.slice(0, 6000)}`);
    } else if (topic.kind === "repo" && topic.repoPath) {
      const snap = await repoSnapshotForMap(topic.repoPath);
      if (snap) parts.push(snap);
    }
    const mat = materialsText(id);
    if (mat) parts.push(`Прикреплённые материалы:\n${mat.slice(0, 12000)}`);

    const res = await chatAs("strong", "immersion-map", null, {
      system: MAP_SYSTEM,
      messages: [{ role: "user", content: [{ type: "text", text: parts.join("\n\n") }] }],
      maxTokens: 1600,
    });
    const text = res.content
      .filter(isText)
      .map((b) => b.text)
      .join("\n")
      .trim();
    if (!text) throw new Error("Модель вернула пустую карту");

    db.update(schema.topics).set({ brief: text, updatedAt: Date.now() }).where(eq(schema.topics.id, id)).run();
    return json({ brief: text });
  });
