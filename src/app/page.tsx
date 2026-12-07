"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { GoalRing } from "@/components/Charts";
import { PlanTasks } from "@/components/PlanTasks";
import { FilePicker, type PickedFile } from "@/components/FilePicker";
import { StartSession } from "@/components/StartSession";
import { Badge, Button, Card, Cells, Count, cx, Dots, Field, Icon, inputClass, LinkButton, Loading, Notice, PanelTitle, Segmented, Sheet, StatusItem, TopNav } from "@/components/ui";
import { NEW_TOPIC_EVENT, notifyChanged, useWorkbench } from "@/components/workbench-context";
import { api, daysWord, formatAgo, formatCost, formatTokens, plural, streamPost } from "@/lib/api";
import { IMMERSION_PRESETS, PRESET_LIST, type ImmersionPreset } from "@/lib/immersion";
import { formatDrillGoal } from "@/lib/session-modes";
import type { Stats } from "@/lib/types";
import type { PlanView } from "@/server/studyplan";
import type { SemesterBrief } from "@/server/semester";
import type { TopicCard } from "@/server/sessions";

interface Scan {
  root: string;
  files: number;
  estTokens: number;
  byExt: { ext: string; files: number }[];
  skippedSecrets: number;
  skippedLarge: number;
  truncated: boolean;
  model: string;
  fullReadCost: number | null;
}

function NewTopic({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [kind, setKind] = useState<"topic" | "repo" | "course">("topic");
  const [paceMode, setPaceMode] = useState<ImmersionPreset | "standard">("evening");
  const [deadline, setDeadline] = useState("");
  const [title, setTitle] = useState("");
  const [goal, setGoal] = useState("");
  const [repoPath, setRepoPath] = useState("");
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [skipVision, setSkipVision] = useState(false);
  const [scan, setScan] = useState<Scan | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const todayMin = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  })();

  const guard = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStatus(null);
      setBusy(false);
    }
  };

  const create = () =>
    guard(async () => {
      const uploads = kind === "topic" ? files.map(({ name, content, base64 }) => ({ name, content, base64 })) : [];
      const pacePayload = {
        pace: paceMode === "standard" ? "standard" : "immersion",
        preset: paceMode === "standard" ? null : paceMode,
        deadlineAt: paceMode === "deadline" && deadline ? deadline : null,
      };
      if (uploads.length) {
        setStatus("Обрабатываю файлы…");
        let createdId: number | null = null;
        await streamPost("/api/topics", { kind, title, goal, repoPath, uploads, skipVision, stream: true, ...pacePayload }, (e) => {
          if (e.type === "status") setStatus(e.text);
          else if (e.type === "saved") createdId = e.id;
          else if (e.type === "error") throw new Error(e.message);
        });
        if (createdId !== null) router.push(`/topics/${createdId}`);
        return;
      }
      const { id } = await api<{ id: number }>("/api/topics", { body: { kind, title, goal, repoPath, uploads, ...pacePayload } });
      router.push(`/topics/${id}`);
    });

  return (
    <Sheet open={open} onClose={onClose} title="Что будем изучать?">
      <div className="space-y-4">
        <Segmented
          label="Что изучать"
          value={kind}
          onChange={setKind}
          options={
            [
              ["topic", "Тема"],
              ["repo", "Мой репозиторий"],
              ["course", "Курс / К дате"],
            ] as const
          }
        />

        {kind === "course" ? (
          <div className="space-y-2.5">
            <Link
              href="/semester"
              onClick={onClose}
              className="group flex items-start gap-3 rounded-md border border-border bg-surface-2/60 p-3.5 transition-colors hover:border-accent"
            >
              <Icon name="cap" size={18} className="mt-0.5 text-accent" />
              <div className="min-w-0 flex-1">
                <div className="font-medium text-bright group-hover:text-accent">Полный курс (Семестр)</div>
                <p className="mt-0.5 text-xs text-muted">
                  Программа по учебнику (PDF) или теме, модули с контрольными, домашние задания, ведомость и календарь по неделям.
                </p>
              </div>
              <Icon name="chevron" size={15} className="mt-1 text-muted group-hover:text-accent" />
            </Link>
            <Link
              href="/plan"
              onClick={onClose}
              className="group flex items-start gap-3 rounded-md border border-border bg-surface-2/60 p-3.5 transition-colors hover:border-accent"
            >
              <Icon name="calendar" size={18} className="mt-0.5 text-accent" />
              <div className="min-w-0 flex-1">
                <div className="font-medium text-bright group-hover:text-accent">Подготовка к дате</div>
                <p className="mt-0.5 text-xs text-muted">
                  Укажи дату экзамена и нужные темы — план разложит идеи по дням, добавит повторение и пробные экзамены.
                </p>
              </div>
              <Icon name="chevron" size={15} className="mt-1 text-muted group-hover:text-accent" />
            </Link>
          </div>
        ) : kind === "topic" ? (
          <>
            <Field label="Тема">
              <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Рекурсия в Python, производные, SQL JOIN" />
            </Field>
            <Field label="Чего хочешь достичь" hint="Что хочешь уметь в итоге и что уже знаешь. Чем конкретнее, тем точнее план.">
              <textarea className={cx(inputClass, "min-h-24 resize-y")} value={goal} onChange={(e) => setGoal(e.target.value)} />
            </Field>
            <div>
              <div className="mb-1 text-[13px] text-bright">Материалы (необязательно)</div>
              <FilePicker files={files} onChange={setFiles} skipVision={skipVision} onSkipVision={setSkipVision} />
              <p className="mt-1.5 text-xs text-muted">
                {files.length
                  ? "Репетитор будет учить по этим файлам: план, объяснения и вопросы — по их содержанию. Тему можно не называть, возьмётся имя файла."
                  : "Например, лекции к экзамену или глава учебника: репетитор построит план и вопросы по ним. Секреты (.env, ключи) не принимаются."}
              </p>
            </div>
          </>
        ) : (
          <>
            <Field label="Папка проекта на этом компьютере или ссылка на GitHub">
              <input
                className={cx(inputClass, "font-mono text-[15px]")}
                value={repoPath}
                onChange={(e) => {
                  setRepoPath(e.target.value);
                  setScan(null);
                }}
                placeholder="~/projects/my-project или https://github.com/owner/repo"
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
              />
            </Field>
            <Field label="Что хочешь понять">
              <textarea
                className={cx(inputClass, "min-h-20 resize-y")}
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                placeholder="Как устроен проект целиком, чтобы вносить изменения самому"
              />
            </Field>
            <p className="text-sm text-muted">
              Папка читается только на чтение. Зависимости, сборки, бинарные файлы и файлы с секретами (.env, ключи) пропускаются и модели не отправляются.
            </p>
            {scan && (
              <div className="space-y-1.5 rounded-md border border-border bg-surface-2 px-3.5 py-3 text-sm">
                <div>
                  Доступно для чтения: <b>{scan.files}</b> файлов, около <b>{formatTokens(scan.estTokens)}</b> токенов.
                </div>
                <div className="text-muted">
                  {scan.byExt.map((e) => `.${e.ext} — ${e.files}`).join(", ")}
                  {scan.skippedSecrets ? ` · пропущено секретов: ${scan.skippedSecrets}` : ""}
                  {scan.skippedLarge ? ` · слишком больших: ${scan.skippedLarge}` : ""}
                </div>
                <div>
                  {scan.fullReadCost !== null
                    ? `Если бы модель ${scan.model} прочла всё один раз — около ${formatCost(scan.fullReadCost, true)} на вход. Обычно она читает малую часть, но прочитанное остаётся в контексте урока и оплачивается повторно на каждом шаге (со скидкой за кэш).`
                    : `Цена для модели ${scan.model} неизвестна; ориентируйся на число токенов.`}
                </div>
                {scan.truncated && <div className="text-warn">Файлов очень много: учтены первые 6000.</div>}
              </div>
            )}
          </>
        )}

        {kind !== "course" && (
          <div>
            <div className="mb-1.5 text-[13px] text-bright">Режим и темп</div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Режим погружения">
              {PRESET_LIST.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={paceMode === p.id}
                  onClick={() => setPaceMode(p.id)}
                  className={cx(
                    "inline-flex h-8 items-center gap-1.5 rounded-sm border px-2.5 text-xs transition-colors",
                    paceMode === p.id ? "border-accent bg-accent-soft font-medium text-bright" : "border-border-strong text-muted hover:text-bright",
                  )}
                >
                  <span>{p.label}</span>
                  <span className="opacity-70">{p.short}</span>
                </button>
              ))}
              <button
                type="button"
                aria-pressed={paceMode === "standard"}
                onClick={() => setPaceMode("standard")}
                className={cx(
                  "inline-flex h-8 items-center rounded-sm border px-2.5 text-xs transition-colors",
                  paceMode === "standard" ? "border-accent bg-accent-soft font-medium text-bright" : "border-border-strong text-muted hover:text-bright",
                )}
              >
                Обычный
              </button>
            </div>
            <p className="mt-1.5 text-xs text-muted">
              {paceMode === "standard" ? "Размеренный темп без 5-фазного конвейера погружения." : IMMERSION_PRESETS[paceMode].summary}
            </p>
            {paceMode === "deadline" && (
              <div className="mt-2.5">
                <Field label="Дата экзамена или дедлайна">
                  <input type="date" className={inputClass} value={deadline} min={todayMin} onChange={(e) => setDeadline(e.target.value)} />
                </Field>
              </div>
            )}
          </div>
        )}

        {busy && status && (
          <div className="flex items-center gap-2 text-sm text-muted" aria-live="polite">
            <Dots /> {status}
          </div>
        )}
        {error && <Notice tone="bad">{error}</Notice>}
        {kind !== "course" && (
          <div className="flex gap-2">
            {kind === "repo" && !scan && (
              <Button
                className="flex-1"
                variant="primary"
                disabled={busy || !repoPath.trim()}
                onClick={() => guard(async () => setScan(await api<Scan>("/api/repo/scan", { body: { path: repoPath } })))}
              >
                {busy ? (/github\.com/i.test(repoPath) ? "Скачиваю с GitHub…" : "Сканирую…") : "Оценить объём"}
              </Button>
            )}
            {(kind === "topic" || scan) && (
              <Button className="flex-1" variant="primary" disabled={busy || (kind === "topic" && !title.trim() && !files.length)} onClick={create}>
                {busy && files.some((f) => f.base64) ? "Читаю файлы…" : "Создать тему"}
              </Button>
            )}
          </div>
        )}
      </div>
    </Sheet>
  );
}

export default function Home() {
  const router = useRouter();
  const [topics, setTopics] = useState<TopicCard[] | null>(null);
  const [modelProblem, setModelProblem] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [start, setStart] = useState<{ topicId: number; kind: "lesson" | "review"; immersion?: boolean } | null>(null);
  const [retentionBusy, setRetentionBusy] = useState(false);
  const [quickBusy, setQuickBusy] = useState(false);
  const [stats, setStats] = useState<Stats | null>(null);
  const [plans, setPlans] = useState<PlanView[]>([]);
  const [semesters, setSemesters] = useState<SemesterBrief[]>([]);
  const [showSemModules, setShowSemModules] = useState(false);
  const [now] = useState(() => Date.now());

  const load = useCallback(async () => {
    try {
      const d = await api<{ topics: TopicCard[]; modelProblem: string | null }>("/api/topics");
      setTopics(d.topics);
      setModelProblem(d.modelProblem);
      notifyChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => {
    load();
    api<Stats>("/api/stats")
      .then(setStats)
      .catch(() => {});
    api<{ plans: PlanView[] }>("/api/plans")
      .then((r) => setPlans(r.plans.filter((p) => p.daysLeft >= 0)))
      .catch(() => {});
    api<{ semesters: SemesterBrief[] }>("/api/semesters/active")
      .then((r) => setSemesters(r.semesters))
      .catch(() => {});
  }, [load]);

  const all = topics ?? [];
  const standaloneTopics = all.filter((t) => !t.semester);
  const semesterTopics = all.filter((t) => !!t.semester);
  const dueTotal = all.reduce((s, t) => s + t.due, 0);
  const ideasAll = all.reduce((s, t) => s + t.total, 0);
  const masteredAll = all.reduce((s, t) => s + t.mastered, 0);
  const learningAll = all.reduce((s, t) => s + t.learning, 0);
  const openLessons = all.filter((t) => t.openSessionId);
  const { model, mock } = useWorkbench();

  // The command palette can ask for the new-topic form: by event on this page, by ?new=1 from another.
  useEffect(() => {
    const open = () => setCreating(true);
    if (new URLSearchParams(window.location.search).has("new")) {
      open();
      window.history.replaceState(null, "", "/");
    }
    window.addEventListener(NEW_TOPIC_EVENT, open);
    return () => window.removeEventListener(NEW_TOPIC_EVENT, open);
  }, []);

  const reviewMinutes = Math.max(2, Math.min(20, Math.ceil(dueTotal * 0.7)));
  const firstOpen = openLessons[0] ?? null;
  const firstSemWithTask = semesters.find((s) => s.today.length > 0) ?? null;
  const firstPlanWithTask = plans.find((p) => p.days[0]?.tasks.some((t) => !t.done)) ?? null;
  // Auto-surface topics with an explicit MIT deadline (so no separate /plan setup is needed).
  const firstDeadlineTopic =
    standaloneTopics
      .filter((t) => t.deadlineAt && t.deadlineAt >= now && (t.total === 0 || t.mastered < t.total))
      .sort((a, b) => (a.deadlineAt ?? 0) - (b.deadlineAt ?? 0))[0] ?? null;
  // Anti-cramming 24h retention check: an immersion topic mostly mastered >20h ago.
  const retentionTopic =
    standaloneTopics.find(
      (t) =>
        t.pace === "immersion" &&
        t.total > 0 &&
        t.mastered / t.total >= 0.7 &&
        now - t.updatedAt >= 20 * 3_600_000 &&
        now - t.updatedAt <= 14 * 86_400_000,
    ) ?? null;
  const firstTopic = standaloneTopics[0] ?? all[0] ?? null;

  const startRetentionCheck = async (t: TopicCard) => {
    setRetentionBusy(true);
    setError(null);
    try {
      const { id } = await api<{ id: number }>("/api/sessions", {
        body: {
          topicId: t.id,
          kind: "practice",
          goal: formatDrillGoal({ count: 5, target: `закрепление через 24 ч после погружения: ${t.title}` }),
          plannedMinutes: 10,
        },
      });
      router.push(`/session/${id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setRetentionBusy(false);
    }
  };

  const startQuickThreeMin = async () => {
    if (quickBusy) return;
    if (dueTotal > 0) {
      router.push("/review?quick=1");
      return;
    }
    if (firstOpen) {
      router.push(`/session/${firstOpen.openSessionId}`);
      return;
    }
    const target = firstDeadlineTopic ?? firstTopic;
    if (!target) {
      setCreating(true);
      return;
    }
    setQuickBusy(true);
    setError(null);
    try {
      const useDrill = target.total > 0;
      const { id } = await api<{ id: number }>("/api/sessions", {
        body: {
          topicId: target.id,
          kind: useDrill ? "practice" : "lesson",
          goal: useDrill
            ? formatDrillGoal({ count: 3, target: `быстрый старт по «${target.title}»` })
            : target.nextStep
              ? `Быстрый старт на 3–5 минут: ${target.nextStep}`
              : "Быстрый старт на 3–5 минут: один короткий шаг для входа в ритм",
          plannedMinutes: 5,
        },
      });
      router.push(`/session/${id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setQuickBusy(false);
    }
  };

  type HeroKind = "open" | "review" | "retention" | "semester" | "deadline" | "plan" | "topic" | "empty";
  const heroKind: HeroKind = firstOpen
    ? "open"
    : dueTotal > 0
      ? "review"
      : retentionTopic
        ? "retention"
        : firstSemWithTask
          ? "semester"
          : firstDeadlineTopic
            ? "deadline"
            : firstPlanWithTask
              ? "plan"
              : firstTopic
                ? "topic"
                : "empty";

  return (
    <>
      <TopNav
        tab="Сегодня"
        icon="home"
        status={
          topics && (
            <>
              <StatusItem icon="files">
                {standaloneTopics.length} {plural(standaloneTopics.length, "тема", "темы", "тем")}
              </StatusItem>
              <StatusItem icon="check" title="Освоено идей по всем темам">
                {masteredAll} из {ideasAll}
              </StatusItem>
              {dueTotal > 0 && <StatusItem icon="clock">Повторить: {dueTotal}</StatusItem>}
              {modelProblem && <StatusItem icon="info">Модель не настроена</StatusItem>}
            </>
          )
        }
      />
      <main className="enter mx-auto w-full max-w-6xl px-4 pt-5 pb-16 sm:px-6">
        {(error || modelProblem) && (
          <div className="mb-5 space-y-2">
            {error && <Notice tone="bad">{error}</Notice>}
            {modelProblem && (
              <Notice tone="warn">
                {modelProblem}. Без этого уроки не запустятся.{" "}
                <Link href="/settings" className="text-accent hover:underline">
                  Открыть настройки
                </Link>
              </Notice>
            )}
          </div>
        )}

        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-[22px] leading-tight font-normal text-bright">Сегодня</h1>
            <p className="text-[13px] text-muted">Программирование и математика, шаг за шагом</p>
          </div>
          <div className="flex items-center gap-2">
            <LinkButton href="/semester" variant="ghost">
              <Icon name="cap" /> Курс
            </LinkButton>
            <Button variant="secondary" onClick={() => setCreating(true)}>
              <Icon name="plus" /> Новая тема
            </Button>
          </div>
        </div>

        {topics === null ? (
          !error && <Loading />
        ) : (
          <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_272px]">
            <div className="min-w-0 space-y-4">
              {/* Primary focus card: Next Best Action */}
              {heroKind === "empty" ? (
                <Card className="sm:p-7">
                  <Badge tone="accent">Погружение MIT</Badge>
                  <h2 className="mt-2.5 text-lg font-medium text-bright">С чего начнём?</h2>
                  <p className="mt-1.5 max-w-[60ch] text-muted">
                    Назови тему, загрузи конспект или репозиторий и выбери темп — «за вечер», «за ночь», к дате или полный курс по учебнику. Система проведёт от карты 80/20 до зачёта и FSRS.
                  </p>
                  <div className="mt-5 flex flex-wrap items-center gap-2">
                    <Button variant="primary" onClick={() => setCreating(true)}>
                      <Icon name="plus" /> Начать первую тему
                    </Button>
                    <LinkButton href="/semester" variant="ghost">
                      <Icon name="cap" /> Полный курс по учебнику
                    </LinkButton>
                    <LinkButton href="/brief" variant="ghost">
                      <Icon name="compass" /> Быстрый разбор
                    </LinkButton>
                  </div>
                </Card>
              ) : (
                <section className="enter overflow-hidden rounded-md border border-border-strong bg-surface p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium tracking-wide text-accent uppercase">Что сделать сейчас</span>
                    <span className="inline-flex items-center gap-1 rounded-sm bg-surface-2 px-2 py-0.5 text-xs text-muted tabular-nums">
                      <Icon name="clock" size={12} />
                      {heroKind === "review" ? `~${reviewMinutes} мин` : heroKind === "retention" ? "~5 мин" : heroKind === "semester" ? "~20 мин" : "~15 мин"}
                    </span>
                  </div>

                  {heroKind === "open" && firstOpen && (
                    <>
                      <h2 className="mt-2 text-lg leading-snug font-medium text-bright">{firstOpen.title}</h2>
                      <p className="mt-1 text-sm text-muted">
                        Незавершённый урок — можно продолжить прямо с места, где остановился.
                        {firstOpen.total > 0 ? ` Освоено ${firstOpen.mastered} из ${firstOpen.total}.` : ""}
                      </p>
                      <div className="mt-4 flex flex-wrap items-center gap-2">
                        <LinkButton href={`/session/${firstOpen.openSessionId}`} variant="primary">
                          <Icon name="play" /> Продолжить урок
                        </LinkButton>
                        <LinkButton href={`/topics/${firstOpen.id}`} variant="ghost">
                          Обзор темы
                        </LinkButton>
                      </div>
                    </>
                  )}

                  {heroKind === "review" && (
                    <>
                      <h2 className="mt-2 text-lg leading-snug font-medium text-bright">
                        Повторить {dueTotal} {plural(dueTotal, "идею", "идеи", "идей")}
                      </h2>
                      <p className="mt-1 text-sm text-muted">Вопросы из прошлых уроков и карточки. Без репетитора, быстро и без расхода токенов.</p>
                      <div className="mt-4 flex flex-wrap items-center gap-2">
                        <LinkButton href="/review" variant="primary">
                          <Icon name="play" /> Повторение на сегодня
                        </LinkButton>
                        <Button variant="secondary" disabled={quickBusy} onClick={startQuickThreeMin} title="Без лишних кликов — сразу 3 быстрых вопроса">
                          <Icon name="flame" size={14} /> Просто начну (3 мин)
                        </Button>
                        <LinkButton href="/mistakes" variant="ghost">
                          Работа над ошибками
                        </LinkButton>
                      </div>
                    </>
                  )}

                  {heroKind === "retention" && retentionTopic && (
                    <>
                      <h2 className="mt-2 text-lg leading-snug font-medium text-bright">Закрепление после погружения: {retentionTopic.title}</h2>
                      <p className="mt-1 text-sm text-muted">
                        Прошло больше суток после интенсива — 5 быстрых задач переведут знания из кратковременной памяти в долговременную.
                      </p>
                      <div className="mt-4 flex flex-wrap items-center gap-2">
                        <Button variant="primary" disabled={retentionBusy} onClick={() => startRetentionCheck(retentionTopic)}>
                          <Icon name="target" /> {retentionBusy ? "Запускаю…" : "Пройти 5-минутный чек"}
                        </Button>
                        <LinkButton href={`/topics/${retentionTopic.id}`} variant="ghost">
                          Открыть тему
                        </LinkButton>
                      </div>
                    </>
                  )}

                  {heroKind === "semester" && firstSemWithTask && (
                    <>
                      <h2 className="mt-2 text-lg leading-snug font-medium text-bright">{firstSemWithTask.today[0].title}</h2>
                      <p className="mt-1 text-sm text-muted">
                        {firstSemWithTask.title}
                        {firstSemWithTask.week >= 1 && firstSemWithTask.week <= firstSemWithTask.weeks ? ` · неделя ${firstSemWithTask.week} из ${firstSemWithTask.weeks}` : ""}
                        {` · освоено ${firstSemWithTask.progress}%`}
                        {firstSemWithTask.pace === "behind" ? " · отстаёшь" : ""}
                      </p>
                      <div className="mt-4 flex flex-wrap items-center gap-2">
                        <LinkButton href={firstSemWithTask.today[0].href ?? `/semester/${firstSemWithTask.id}`} variant="primary">
                          <Icon name="play" /> Перейти к задаче
                        </LinkButton>
                        <LinkButton href={`/semester/${firstSemWithTask.id}`} variant="ghost">
                          Открыть семестр
                        </LinkButton>
                      </div>
                    </>
                  )}

                  {heroKind === "deadline" && firstDeadlineTopic && (() => {
                    const daysLeft = Math.max(1, Math.ceil((firstDeadlineTopic.deadlineAt! - now) / 86_400_000));
                    const remaining = firstDeadlineTopic.total > 0 ? Math.max(1, firstDeadlineTopic.total - firstDeadlineTopic.mastered) : null;
                    const perDay = remaining ? Math.max(1, Math.ceil(remaining / daysLeft)) : null;
                    return (
                      <>
                        <h2 className="mt-2 text-lg leading-snug font-medium text-bright">{firstDeadlineTopic.title}</h2>
                        <p className="mt-1 text-sm text-muted">
                          Дедлайн: {daysWord(daysLeft)}
                          {perDay ? ` · сегодня нужно ~${perDay} ${plural(perDay, "идея", "идеи", "идей")}` : " · пора пройти холодный срез и построить план"}.
                        </p>
                        <div className="mt-4 flex flex-wrap items-center gap-2">
                          <Button variant="primary" onClick={() => setStart({ topicId: firstDeadlineTopic.id, kind: "lesson", immersion: firstDeadlineTopic.pace === "immersion" })}>
                            <Icon name="play" /> Продолжить к дедлайну
                          </Button>
                          <Button variant="secondary" disabled={quickBusy} onClick={startQuickThreeMin} title="Правило 2 минут: сразу 1 короткий шаг без диалогов">
                            <Icon name="flame" size={14} /> {quickBusy ? "Запускаю…" : "Просто начну (3 мин)"}
                          </Button>
                          <LinkButton href={`/topics/${firstDeadlineTopic.id}`} variant="ghost">
                            Открыть тему
                          </LinkButton>
                        </div>
                      </>
                    );
                  })()}

                  {heroKind === "plan" && firstPlanWithTask && (() => {
                    const task = firstPlanWithTask.days[0]!.tasks.find((t) => !t.done)!;
                    return (
                      <>
                        <h2 className="mt-2 text-lg leading-snug font-medium text-bright">{task.title}</h2>
                        <p className="mt-1 text-sm text-muted">
                          План «{firstPlanWithTask.title}» · {daysWord(firstPlanWithTask.daysLeft)}
                        </p>
                        <div className="mt-4 flex flex-wrap items-center gap-2">
                          <LinkButton href={task.href} variant="primary">
                            <Icon name="play" /> Начать задачу
                          </LinkButton>
                          <LinkButton href={`/plan/${firstPlanWithTask.id}`} variant="ghost">
                            Весь план
                          </LinkButton>
                        </div>
                      </>
                    );
                  })()}

                  {heroKind === "topic" && firstTopic && (
                    <>
                      <h2 className="mt-2 text-lg leading-snug font-medium text-bright">{firstTopic.title}</h2>
                      <p className="mt-1 text-sm text-muted">
                        {firstTopic.total > 0
                          ? `Освоено ${firstTopic.mastered} из ${firstTopic.total}${firstTopic.learning ? `, в процессе ${firstTopic.learning}` : ""}. Следующий шаг по плану.`
                          : "Диагностика и построение плана на первом уроке."}
                      </p>
                      <div className="mt-4 flex flex-wrap items-center gap-2">
                        <Button variant="primary" onClick={() => setStart({ topicId: firstTopic.id, kind: "lesson", immersion: firstTopic.pace === "immersion" })}>
                          <Icon name="play" /> {firstTopic.total ? (firstTopic.pace === "immersion" ? "Продолжить погружение" : "Новый урок") : "Начать"}
                        </Button>
                        <Button variant="secondary" disabled={quickBusy} onClick={startQuickThreeMin} title="Правило 2 минут: без настроек и диалогов — сразу 1 короткий шаг">
                          <Icon name="flame" size={14} /> {quickBusy ? "Запускаю…" : "Просто начну (3 мин)"}
                        </Button>
                        <LinkButton href={`/topics/${firstTopic.id}`} variant="ghost">
                          Обзор темы
                        </LinkButton>
                      </div>
                      {firstTopic.nextStep && (
                        <p className="mt-2.5 rounded-sm border border-border border-l-2 border-l-accent bg-bg/50 px-2.5 py-1.5 text-xs text-muted">
                          <span className="font-medium text-bright">Следующий шаг:</span> {firstTopic.nextStep}
                        </p>
                      )}
                    </>
                  )}
                </section>
              )}

              {/* Compact review bar when an open lesson took the hero slot */}
              {dueTotal > 0 && heroKind !== "review" && (
                <div className="enter flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface px-3.5 py-2.5">
                  <div className="flex min-w-0 items-center gap-2 text-sm">
                    <Icon name="clock" className="text-accent" />
                    <span className="text-bright">
                      Пора повторить: <b>{dueTotal}</b> {plural(dueTotal, "идея", "идеи", "идей")}
                    </span>
                    <span className="text-xs text-muted">~{reviewMinutes} мин</span>
                  </div>
                  <LinkButton small href="/review">
                    Повторение на сегодня
                  </LinkButton>
                </div>
              )}

              {semesters.map((s) => (
                <section key={`sem-${s.id}`} className="enter overflow-hidden rounded-md border border-border bg-surface">
                  <PanelTitle
                    right={
                      <Link href={`/semester/${s.id}`} className="text-xs text-accent hover:underline">
                        {s.week >= 1 && s.week <= s.weeks ? `неделя ${s.week} из ${s.weeks}` : "семестр"} · освоено {s.progress}%{s.pace === "behind" ? " · отстаёшь" : ""}
                      </Link>
                    }
                  >
                    <span className="flex items-center gap-1.5">
                      <Icon name="cap" className="text-accent" /> {s.title}: сегодня
                    </span>
                  </PanelTitle>
                  <ul className="divide-y divide-border">
                    {s.today.slice(0, 4).map((t) => (
                      <li key={t.kind + t.title}>
                        <Link href={t.href ?? `/semester/${s.id}`} className="group flex items-center gap-2.5 px-3 py-1.5 text-sm hover:bg-surface-2/60">
                          <Icon name={t.kind === "review" ? "clock" : t.kind === "learn" ? "play" : t.kind.includes("homework") ? "note" : "check"} className="text-muted" />
                          <span className="min-w-0 flex-1 truncate group-hover:text-accent">{t.title}</span>
                        </Link>
                      </li>
                    ))}
                    {!s.today.length && <li className="px-3 py-1.5 text-sm text-muted">На сегодня всё сделано.</li>}
                  </ul>
                </section>
              ))}

              {plans.map((p) => (
                <section key={p.id} className="enter overflow-hidden rounded-md border border-border bg-surface">
                  <PanelTitle
                    right={
                      <Link href={`/plan/${p.id}`} className="text-xs text-accent hover:underline">
                        {p.title}: {daysWord(p.daysLeft)}
                      </Link>
                    }
                  >
                    План на сегодня
                  </PanelTitle>
                  <div className="px-1 py-1.5">{p.days[0] && <PlanTasks tasks={p.days[0].tasks} today />}</div>
                </section>
              ))}

              {standaloneTopics.length > 0 && (
                <section className="overflow-hidden rounded-md border border-border bg-surface">
                  <PanelTitle right={<span className="text-xs text-muted tabular-nums">{standaloneTopics.length}</span>}>Темы</PanelTitle>
                  <ul className="divide-y divide-border">
                    {standaloneTopics.map((t, i) => (
                      <li
                        key={t.id}
                        style={{ "--i": Math.min(i + 2, 10) } as React.CSSProperties}
                        className="enter flex flex-col gap-2.5 px-3 py-2.5 transition-colors hover:bg-surface-2/50 md:flex-row md:items-center md:gap-4 md:py-2"
                      >
                        <Link href={`/topics/${t.id}`} className="group flex min-w-0 flex-1 items-start gap-2">
                          <Icon name={t.kind === "repo" ? "repo" : "file"} className="mt-[3px] text-accent" />
                          <span className="min-w-0">
                            <span className="flex items-center gap-2">
                              <span className="truncate text-bright group-hover:text-accent">{t.title}</span>
                              {t.pace === "immersion" && <Badge tone="accent">{t.preset ? IMMERSION_PRESETS[t.preset].label : "MIT"}</Badge>}
                              {t.due > 0 && <Count n={t.due} active />}
                            </span>
                            <span className="block truncate text-xs text-muted">
                              {t.nextStep ? `Дальше: ${t.nextStep}` : t.kind === "repo" ? t.repoPath : t.goal || "Без описания цели"}
                            </span>
                          </span>
                        </Link>
                        <div className="shrink-0 md:w-40">
                          {t.total > 0 ? (
                            <>
                              <Cells total={t.total} mastered={t.mastered} learning={t.learning} />
                              <div className="mt-1 text-xs text-muted tabular-nums">
                                {t.mastered} из {t.total}
                                {t.learning ? `, в процессе ${t.learning}` : ""}
                              </div>
                            </>
                          ) : (
                            <span className="text-xs text-muted">План на первом уроке</span>
                          )}
                        </div>
                        <div className="hidden w-24 shrink-0 text-xs text-muted md:block">{formatAgo(t.updatedAt)}</div>
                        <div className="flex shrink-0 gap-2 md:w-[208px] md:justify-end">
                          {t.openSessionId ? (
                            <LinkButton small href={`/session/${t.openSessionId}`} className="flex-1 md:flex-none">
                              <Icon name="play" /> Продолжить урок
                            </LinkButton>
                          ) : (
                            <Button small className="flex-1 md:flex-none" onClick={() => setStart({ topicId: t.id, kind: "lesson", immersion: t.pace === "immersion" })}>
                              <Icon name="play" /> {t.total ? "Урок" : "Начать"}
                            </Button>
                          )}
                          <LinkButton small variant="ghost" href={`/topics/${t.id}`}>
                            Обзор
                          </LinkButton>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {semesterTopics.length > 0 && (
                <section className="overflow-hidden rounded-md border border-border bg-surface">
                  <button
                    type="button"
                    onClick={() => setShowSemModules((v) => !v)}
                    aria-expanded={showSemModules}
                    className="flex h-9 w-full items-center gap-1.5 px-3 text-left text-[13px] font-medium text-muted transition-colors hover:bg-surface-2/50 hover:text-bright"
                  >
                    <Icon name="chevron" size={14} className={cx("transition-transform", showSemModules && "rotate-90")} />
                    <span className="flex-1">Модули семестров</span>
                    <span className="text-xs tabular-nums">{semesterTopics.length}</span>
                  </button>
                  {showSemModules && (
                    <ul className="divide-y divide-border border-t border-border">
                      {semesterTopics.map((t) => (
                        <li key={t.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm hover:bg-surface-2/40">
                          <Icon name="cap" className="text-muted" />
                          <div className="min-w-0 flex-1">
                            <Link href={`/topics/${t.id}`} className="block truncate text-bright hover:text-accent">
                              {t.title}
                            </Link>
                            {t.semester && (
                              <Link href={`/semester/${t.semester.id}`} className="block truncate text-xs text-muted hover:text-accent">
                                {t.semester.title}
                              </Link>
                            )}
                          </div>
                          {t.total > 0 && (
                            <span className="text-xs text-muted tabular-nums">
                              {t.mastered}/{t.total}
                            </span>
                          )}
                          {t.openSessionId ? (
                            <LinkButton small href={`/session/${t.openSessionId}`}>
                              Продолжить урок
                            </LinkButton>
                          ) : (
                            <LinkButton small variant="ghost" href={`/topics/${t.id}`}>
                              Обзор
                            </LinkButton>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}
            </div>

            <aside className="space-y-4">
              {stats && (
                <Link href="/stats" className="group block overflow-hidden rounded-md border border-border bg-surface hover:border-border-strong">
                  <PanelTitle right={<span className="text-xs text-accent group-hover:underline">Прогресс</span>}>Активность</PanelTitle>
                  <div className="flex items-center gap-3 px-3 py-2.5">
                    <GoalRing done={stats.goal.today} target={stats.goal.target} size={48} />
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] text-bright">
                        {stats.goal.today >= stats.goal.target ? "Цель на сегодня выполнена" : `Цель: ${stats.goal.today} из ${stats.goal.target} ответов`}
                      </div>
                      <div className="flex items-center gap-1 text-xs text-muted tabular-nums">
                        <Icon name="flame" size={13} className={stats.streak.current ? "text-warn" : ""} />
                        {stats.streak.current} {plural(stats.streak.current, "день", "дня", "дней")} подряд
                        {(stats.streak.freezesAvailable ?? 0) > 0 && (
                          <span className="text-[11px] text-accent" title="Автоматическая заморозка защитит серию, если пропустишь 1 день">
                            · ❄ {stats.streak.freezesAvailable}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-muted">
                        сегодня {stats.goal.today} {plural(stats.goal.today, "ответ", "ответа", "ответов")}
                        {stats.streak.longest > stats.streak.current ? ` · рекорд ${stats.streak.longest}` : ""}
                      </div>
                    </div>
                  </div>
                  <div className="flex gap-[3px] px-3 pb-2.5" aria-hidden>
                    {Array.from({ length: 21 }, (_, i) => {
                      const d = new Date();
                      d.setDate(d.getDate() - 20 + i);
                      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
                      const n = stats.days.find((x) => x.date === key)?.answers ?? 0;
                      return <span key={i} style={{ "--i": i } as React.CSSProperties} className={cx("cell-in h-2.5 flex-1 rounded-[2px]", `heat-${n === 0 ? 0 : n < 3 ? 1 : n < 6 ? 2 : n < 12 ? 3 : 4}`)} />;
                    })}
                  </div>
                  <div className="border-t border-border bg-bg/40 px-3 py-2 text-[11px] text-muted">
                    {stats.goal.today < 2 ? (
                      <span>Тяжёлый день? Достаточно 2 ответов, чтобы серия жила.</span>
                    ) : stats.week && stats.week.answers > 0 ? (
                      <span>
                        За 7 дней: <b className="font-medium text-bright">{stats.week.answers}</b> {plural(stats.week.answers, "ответ", "ответа", "ответов")} ·{" "}
                        {stats.week.activeDays} {plural(stats.week.activeDays, "активный день", "активных дня", "активных дней")}
                      </span>
                    ) : (
                      <span>Серия защищена на сегодня ✓</span>
                    )}
                  </div>
                </Link>
              )}

              {(ideasAll > 0 || dueTotal > 0) && (
                <section className="overflow-hidden rounded-md border border-border bg-surface">
                  <PanelTitle>Итоги</PanelTitle>
                  <dl className="divide-y divide-border text-[13px]">
                    <div className="flex items-center justify-between px-3 py-2">
                      <dt className="text-muted">Освоено идей</dt>
                      <dd className="text-ok tabular-nums">
                        {masteredAll} из {ideasAll}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between px-3 py-2">
                      <dt className="text-muted">В процессе</dt>
                      <dd className="text-warn tabular-nums">{learningAll}</dd>
                    </div>
                    <div className="flex items-center justify-between px-3 py-2">
                      <dt className="text-muted">Пора повторить</dt>
                      <dd className={cx("tabular-nums", dueTotal ? "text-accent" : "text-bright")}>{dueTotal}</dd>
                    </div>
                  </dl>
                </section>
              )}

              <section className="overflow-hidden rounded-md border border-border bg-surface minimal:hidden">
                <PanelTitle>Модель</PanelTitle>
                <div className="px-3 py-2.5 text-[13px]">
                  <div className="truncate font-mono text-xs text-bright">{mock ? "тестовая заглушка" : (model ?? "не выбрана")}</div>
                  <p className="mt-1 text-xs text-muted">Ведёт уроки, практику и повторение. Сменить можно в настройках.</p>
                </div>
              </section>
            </aside>
          </div>
        )}
      </main>
      <NewTopic open={creating} onClose={() => setCreating(false)} />
      <StartSession topicId={start?.topicId ?? 0} kind={start?.kind ?? null} immersion={!!start?.immersion} onClose={() => setStart(null)} />
    </>
  );
}
