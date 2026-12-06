"use client";

import { useCallback, useEffect, useState } from "react";
import { api, formatCost, formatDate, formatTokens } from "@/lib/api";
import { Badge, Button, Card, cx, inputClass, Loading, Notice, Sheet } from "./ui";

interface InviteItem {
  id: number;
  code: string;
  label: string;
  maxUses: number;
  usedCount: number;
  revoked: boolean;
  createdAt: number;
  expiresAt: number | null;
}

interface UserItem {
  id: number;
  username: string;
  role: "admin" | "user";
  canUseSharedModel: boolean;
  sharedDailyTokenLimit: number | null;
  sharedDailyUsdLimit: number | null;
  disabled: boolean;
  createdAt: number;
  lastLoginAt: number | null;
  stats: {
    topics: number;
    sessions: number;
    tokens: number;
    tokensToday: number;
    cost: number;
    spentToday: number;
    diskBytes: number;
  };
}

function formatBytes(n: number): string {
  if (n >= 1024 * 1024 * 1024) return `${(n / 1024 / 1024 / 1024).toFixed(2)} ГБ`;
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} МБ`;
  if (n >= 1024) return `${Math.round(n / 1024)} КБ`;
  return `${n} Б`;
}

export function AdminPanel() {
  const [invites, setInvites] = useState<InviteItem[] | null>(null);
  const [users, setUsers] = useState<UserItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  // New invite form
  const [code, setCode] = useState("");
  const [label, setLabel] = useState("");
  const [maxUses, setMaxUses] = useState("1");
  const [expiresDays, setExpiresDays] = useState("");
  const [creating, setCreating] = useState(false);
  const [copiedId, setCopiedId] = useState<number | null>(null);

  // Reset password, daily quota & delete user sheets
  const [resetTarget, setResetTarget] = useState<UserItem | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [quotaTarget, setQuotaTarget] = useState<UserItem | null>(null);
  const [tokenLimitInput, setTokenLimitInput] = useState("");
  const [usdLimitInput, setUsdLimitInput] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<UserItem | null>(null);
  const [savingUser, setSavingUser] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    try {
      const [inv, usr] = await Promise.all([
        api<{ invites: InviteItem[] }>("/api/admin/invites"),
        api<{ users: UserItem[] }>("/api/admin/users"),
      ]);
      setInvites(inv.invites);
      setUsers(usr.users);
      setNow(Date.now());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const createInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setMsg(null);
    try {
      const r = await api<{ invite: InviteItem }>("/api/admin/invites", {
        body: {
          code: code.trim() || undefined,
          label: label.trim() || undefined,
          maxUses: Number(maxUses),
          expiresInDays: expiresDays ? Number(expiresDays) : null,
        },
      });
      setCode("");
      setLabel("");
      setMsg({ tone: "ok", text: `Инвайт-код создан: ${r.invite.code}` });
      await load();
    } catch (e) {
      setMsg({ tone: "bad", text: e instanceof Error ? e.message : String(e) });
    }
    setCreating(false);
  };

  const revokeInvite = async (inv: InviteItem) => {
    setMsg(null);
    try {
      await api(`/api/admin/invites/${inv.id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      setMsg({ tone: "bad", text: e instanceof Error ? e.message : String(e) });
    }
  };

  const copyCode = async (inv: InviteItem) => {
    try {
      await navigator.clipboard.writeText(inv.code);
      setCopiedId(inv.id);
      setTimeout(() => setCopiedId((cur) => (cur === inv.id ? null : cur)), 1800);
    } catch {}
  };

  const patchUser = async (
    u: UserItem,
    patch: {
      canUseSharedModel?: boolean;
      sharedDailyTokenLimit?: number | null;
      sharedDailyUsdLimit?: number | null;
      disabled?: boolean;
      newPassword?: string;
    },
  ) => {
    setSavingUser(u.id);
    setMsg(null);
    try {
      const r = await api<{ user: UserItem }>(`/api/admin/users/${u.id}`, { method: "PATCH", body: patch });
      setUsers((prev) => prev?.map((x) => (x.id === u.id ? r.user : x)) ?? null);
      if (patch.newPassword) {
        setMsg({ tone: "ok", text: `Пароль пользователя @${u.username} обновлён.` });
        setResetTarget(null);
        setNewPassword("");
      } else if (patch.sharedDailyTokenLimit !== undefined || patch.sharedDailyUsdLimit !== undefined) {
        setMsg({ tone: "ok", text: `Дневной лимит для @${u.username} сохранён.` });
        setQuotaTarget(null);
      }
    } catch (e) {
      setMsg({ tone: "bad", text: e instanceof Error ? e.message : String(e) });
    }
    setSavingUser(null);
  };

  const openQuota = (u: UserItem) => {
    setQuotaTarget(u);
    setTokenLimitInput(u.sharedDailyTokenLimit !== null ? String(u.sharedDailyTokenLimit) : "");
    setUsdLimitInput(u.sharedDailyUsdLimit !== null ? String(u.sharedDailyUsdLimit) : "");
  };

  const saveQuota = () => {
    if (!quotaTarget) return;
    const tok = tokenLimitInput.trim() === "" ? null : Number(tokenLimitInput.replace(/\s+/g, ""));
    const usd = usdLimitInput.trim() === "" ? null : Number(usdLimitInput.replace(",", "."));
    patchUser(quotaTarget, { sharedDailyTokenLimit: tok, sharedDailyUsdLimit: usd });
  };

  const confirmDeleteUser = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setSavingUser(target.id);
    setMsg(null);
    try {
      await api(`/api/admin/users/${target.id}`, { method: "DELETE" });
      setUsers((prev) => prev?.filter((x) => x.id !== target.id) ?? null);
      setDeleteTarget(null);
      setMsg({ tone: "ok", text: `Аккаунт @${target.username} и все его данные удалены.` });
    } catch (e) {
      setMsg({ tone: "bad", text: e instanceof Error ? e.message : String(e) });
    }
    setSavingUser(null);
  };

  if (error) return <Notice tone="bad">{error}</Notice>;
  if (!invites || !users) return <Loading />;

  return (
    <div className="space-y-6">
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}

      <Card className="space-y-4">
        <div>
          <h2 className="text-[15px] font-semibold text-bright">Инвайт-коды</h2>
          <p className="mt-1 text-sm text-muted">
            Без кода зарегистрироваться нельзя. Можно задать свой код (например, <code className="rounded-sm bg-code px-1 py-px font-mono text-xs">FRIENDS-2026</code>) или оставить поле пустым — код сгенерируется сам.
          </p>
        </div>

        <form onSubmit={createInvite} className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_130px_130px_auto]">
          <input
            className={cx(inputClass, "font-mono uppercase")}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="Свой код (или пусто)"
            aria-label="Инвайт-код"
            spellCheck={false}
          />
          <input
            className={inputClass}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Подпись (кому выдан)"
            aria-label="Подпись"
          />
          <select className={inputClass} value={maxUses} onChange={(e) => setMaxUses(e.target.value)} aria-label="Число регистраций">
            <option value="1">1 регистрация</option>
            <option value="3">До 3 человек</option>
            <option value="5">До 5 человек</option>
            <option value="10">До 10 человек</option>
            <option value="0">Без лимита</option>
          </select>
          <select className={inputClass} value={expiresDays} onChange={(e) => setExpiresDays(e.target.value)} aria-label="Срок действия">
            <option value="">Бессрочно</option>
            <option value="1">На 1 день</option>
            <option value="7">На 7 дней</option>
            <option value="30">На 30 дней</option>
          </select>
          <Button variant="primary" disabled={creating} onClick={(e) => createInvite(e)}>
            {creating ? "Создаю…" : "Создать"}
          </Button>
          <button type="submit" className="hidden" />
        </form>

        {invites.length === 0 ? (
          <p className="text-sm text-muted">Кодов пока нет. Создай первый выше, чтобы пригласить друзей.</p>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border">
            {invites.map((inv) => {
              const expired = inv.expiresAt !== null && inv.expiresAt <= now;
              const exhausted = inv.maxUses > 0 && inv.usedCount >= inv.maxUses;
              const active = !inv.revoked && !expired && !exhausted;
              return (
                <li key={inv.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 text-[13px]">
                  <code className={cx("rounded-sm bg-code px-2 py-0.5 font-mono text-xs", active ? "text-bright" : "text-muted line-through")}>
                    {inv.code}
                  </code>
                  {inv.label && <span className="text-text">{inv.label}</span>}
                  <span className="text-xs text-muted tabular-nums">
                    исп. {inv.usedCount}/{inv.maxUses === 0 ? "∞" : inv.maxUses}
                  </span>
                  {inv.expiresAt && <span className="text-xs text-muted">до {formatDate(inv.expiresAt)}</span>}
                  {inv.revoked ? (
                    <Badge tone="bad">отозван</Badge>
                  ) : exhausted ? (
                    <Badge>исчерпан</Badge>
                  ) : expired ? (
                    <Badge tone="warn">истёк</Badge>
                  ) : (
                    <Badge tone="ok">активен</Badge>
                  )}
                  <div className="ml-auto flex items-center gap-1.5">
                    {active && (
                      <>
                        <Button small variant="ghost" onClick={() => copyCode(inv)}>
                          {copiedId === inv.id ? "Скопировано" : "Копировать"}
                        </Button>
                        <Button small variant="ghost" onClick={() => revokeInvite(inv)}>
                          Отозвать
                        </Button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card className="space-y-4">
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[15px] font-semibold text-bright">Пользователи ({users.length})</h2>
            <span className="text-xs text-muted tabular-nums">
              Всего на диске: {formatBytes(users.reduce((s, u) => s + u.stats.diskBytes, 0))}
            </span>
          </div>
          <p className="mt-1 text-sm text-muted">
            У каждого аккаунта своя отдельная база тем, уроков, книг и карточек. «Общая модель» разрешает пользоваться моделью, настроенной в твоих «Настройках»; если её отключить, пользователь сможет учиться только на своём API-ключе или GitHub Copilot.
          </p>
        </div>

        <ul className="divide-y divide-border rounded-md border border-border">
          {users.map((u) => {
            const busy = savingUser === u.id;
            return (
              <li key={u.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 text-[13px]">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-medium text-bright">@{u.username}</span>
                    {u.role === "admin" ? <Badge tone="accent">админ</Badge> : <Badge>пользователь</Badge>}
                    {u.disabled && <Badge tone="bad">заблокирован</Badge>}
                    {u.role === "user" && (u.canUseSharedModel ? <Badge tone="ok">общая модель</Badge> : <Badge tone="warn">только свой ключ</Badge>)}
                    {u.role === "user" && u.sharedDailyTokenLimit !== null && (
                      <Badge>лимит {formatTokens(u.sharedDailyTokenLimit)}/день</Badge>
                    )}
                    {u.role === "user" && u.sharedDailyUsdLimit !== null && <Badge>лимит ${u.sharedDailyUsdLimit.toFixed(2)}/день</Badge>}
                  </div>
                  <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted tabular-nums">
                    <span>тем: {u.stats.topics}</span>
                    <span>сессий: {u.stats.sessions}</span>
                    <span>сегодня: {formatTokens(u.stats.tokensToday)} ток.</span>
                    <span>всего: {formatTokens(u.stats.tokens)}</span>
                    {u.stats.cost > 0 && <span>расход: {formatCost(u.stats.cost, true)}</span>}
                    <span>диск: {formatBytes(u.stats.diskBytes)}</span>
                    <span>вход: {u.lastLoginAt ? formatDate(u.lastLoginAt) : "ещё не входил"}</span>
                  </div>
                </div>

                {u.role === "user" && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      small
                      variant="ghost"
                      disabled={busy}
                      onClick={() => patchUser(u, { canUseSharedModel: !u.canUseSharedModel })}
                    >
                      {u.canUseSharedModel ? "Откл. общую модель" : "Вкл. общую модель"}
                    </Button>
                    <Button small variant="ghost" disabled={busy} onClick={() => openQuota(u)}>
                      Лимит
                    </Button>
                    <Button
                      small
                      variant="ghost"
                      disabled={busy}
                      onClick={() => {
                        setResetTarget(u);
                        setNewPassword("");
                      }}
                    >
                      Сбросить пароль
                    </Button>
                    <Button
                      small
                      variant={u.disabled ? "primary" : "ghost"}
                      disabled={busy}
                      onClick={() => patchUser(u, { disabled: !u.disabled })}
                    >
                      {u.disabled ? "Разблокировать" : "Заблокировать"}
                    </Button>
                    <Button small variant="danger" disabled={busy} onClick={() => setDeleteTarget(u)}>
                      Удалить
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </Card>

      <Sheet
        open={!!quotaTarget}
        onClose={() => setQuotaTarget(null)}
        title={quotaTarget ? `Дневной лимит для @${quotaTarget.username}` : ""}
      >
        {quotaTarget && (
          <div className="space-y-4">
            <p className="text-sm text-muted">
              Ограничивает использование общей модели сервера в сутки (обновляется в полночь). На личный API-ключ пользователя лимит не влияет.
            </p>
            <div className="space-y-1.5">
              <label className="block text-xs text-muted" htmlFor="quota-tokens">
                Лимит токенов в день (подходит для CLI-подписок agy / claude / codex)
              </label>
              <input
                id="quota-tokens"
                className={cx(inputClass, "font-mono tabular-nums")}
                inputMode="numeric"
                value={tokenLimitInput}
                onChange={(e) => setTokenLimitInput(e.target.value)}
                placeholder="без лимита"
              />
              <div className="flex flex-wrap gap-1.5">
                {[
                  ["", "Без лимита"],
                  ["100000", "100 тыс."],
                  ["300000", "300 тыс."],
                  ["500000", "500 тыс."],
                  ["1000000", "1 млн"],
                ].map(([val, lbl]) => (
                  <Button key={lbl} small variant="ghost" onClick={() => setTokenLimitInput(val)}>
                    {lbl}
                  </Button>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs text-muted" htmlFor="quota-usd">
                Лимит расходов в долларах в день (для API-ключей, необязательно)
              </label>
              <input
                id="quota-usd"
                className={cx(inputClass, "font-mono tabular-nums")}
                inputMode="decimal"
                value={usdLimitInput}
                onChange={(e) => setUsdLimitInput(e.target.value)}
                placeholder="без лимита"
              />
              <div className="flex flex-wrap gap-1.5">
                {[
                  ["", "Без лимита"],
                  ["0.5", "$0.50"],
                  ["1", "$1"],
                  ["2", "$2"],
                  ["5", "$5"],
                ].map(([val, lbl]) => (
                  <Button key={lbl} small variant="ghost" onClick={() => setUsdLimitInput(val)}>
                    {lbl}
                  </Button>
                ))}
              </div>
            </div>
            <Button variant="primary" className="w-full" disabled={savingUser === quotaTarget.id} onClick={saveQuota}>
              Сохранить лимиты
            </Button>
          </div>
        )}
      </Sheet>

      <Sheet
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        title={deleteTarget ? `Удалить аккаунт @${deleteTarget.username}?` : ""}
      >
        {deleteTarget && (
          <div className="space-y-3">
            <p className="text-sm text-muted">
              Аккаунт <code className="rounded-sm bg-code px-1 py-px font-mono text-xs text-bright">@{deleteTarget.username}</code> и все его данные
              ({deleteTarget.stats.topics} тем, {deleteTarget.stats.sessions} сессий, {formatBytes(deleteTarget.stats.diskBytes)} на диске) будут удалены
              без возможности восстановления.
            </p>
            <Button
              variant="danger"
              className="w-full"
              disabled={savingUser === deleteTarget.id}
              onClick={confirmDeleteUser}
            >
              {savingUser === deleteTarget.id ? "Удаляю…" : "Удалить навсегда"}
            </Button>
          </div>
        )}
      </Sheet>

      <Sheet
        open={!!resetTarget}
        onClose={() => setResetTarget(null)}
        title={resetTarget ? `Новый пароль для @${resetTarget.username}` : ""}
      >
        {resetTarget && (
          <div className="space-y-3">
            <p className="text-sm text-muted">
              Текущие сессии пользователя будут завершены — ему нужно будет войти с новым паролем.
            </p>
            <input
              type="text"
              className={cx(inputClass, "font-mono")}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Новый пароль (минимум 6 символов)"
              autoFocus
              spellCheck={false}
            />
            <Button
              variant="primary"
              className="w-full"
              disabled={newPassword.length < 6 || savingUser === resetTarget.id}
              onClick={() => patchUser(resetTarget, { newPassword })}
            >
              Сохранить новый пароль
            </Button>
          </div>
        )}
      </Sheet>
    </div>
  );
}
