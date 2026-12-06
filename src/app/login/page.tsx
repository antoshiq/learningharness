"use client";

import { useEffect, useState } from "react";
import { Button, Card, inputClass, Logo, Notice, Segmented } from "@/components/ui";
import { api } from "@/lib/api";

interface MeResponse {
  multiUser: boolean;
  lanPassword: boolean;
  user: { id: number; username: string; role: "admin" | "user" } | null;
}

export default function LoginPage() {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<MeResponse>("/api/auth/me")
      .then((r) => {
        if (r.user) {
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.href = "/";
          return;
        }
        setMe(r);
      })
      .catch(() => setMe({ multiUser: false, lanPassword: true, user: null }));
  }, []);

  const submitLan = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/login", { body: { password } });
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = "/";
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  const submitMulti = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (mode === "register" && password !== password2) {
      setError("Пароли не совпадают.");
      return;
    }
    setBusy(true);
    try {
      if (mode === "login") {
        await api("/api/login", { body: { username, password } });
      } else {
        await api("/api/auth/register", { body: { username, password, inviteCode } });
      }
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = "/";
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  if (!me) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4">
        <Card className="sm:p-7">
          <Logo size={32} />
          <p className="mt-3 text-sm text-muted">Загрузка…</p>
        </Card>
      </main>
    );
  }

  if (!me.multiUser) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4">
        <Card className="sm:p-7">
          <form onSubmit={submitLan} className="space-y-4">
            <div>
              <Logo size={32} />
              <h1 className="mt-3 text-[22px] leading-tight font-normal text-bright">Репетитор</h1>
              <p className="mt-1.5 text-sm text-muted">
                Пароль показан в окне запуска на компьютере, там, где открыт <code className="rounded-sm bg-code px-1 py-px font-mono text-xs">start-lan.sh</code> /{" "}
                <code className="rounded-sm bg-code px-1 py-px font-mono text-xs">start-lan.cmd</code>.
              </p>
            </div>
            <input
              type="password"
              className={inputClass}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Пароль"
              autoFocus
              autoCapitalize="off"
              autoCorrect="off"
              aria-label="Пароль"
            />
            {error && <Notice tone="bad">{error}</Notice>}
            <button type="submit" className="hidden" />
            <Button variant="primary" className="w-full" disabled={busy || !password} onClick={(e) => submitLan(e)}>
              {busy ? "Вхожу…" : "Войти"}
            </Button>
          </form>
        </Card>
      </main>
    );
  }

  const canSubmit =
    mode === "login"
      ? Boolean(username.trim() && password)
      : Boolean(username.trim() && password.length >= 6 && password2 && inviteCode.trim());

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4 py-8">
      <Card className="sm:p-7">
        <form onSubmit={submitMulti} className="space-y-4">
          <div className="space-y-3">
            <div className="flex items-center gap-2.5">
              <Logo size={30} />
              <h1 className="text-[22px] leading-tight font-normal text-bright">Репетитор</h1>
            </div>
            <Segmented
              label="Вход или регистрация"
              value={mode}
              onChange={(v) => {
                setMode(v);
                setError(null);
              }}
              options={[
                ["login", "Вход"],
                ["register", "Регистрация"],
              ]}
            />
            <p className="text-sm text-muted">
              {mode === "login"
                ? "Войди в свой аккаунт, чтобы открыть свои темы и прогресс."
                : "Для регистрации нужен код-приглашение от владельца сервера."}
            </p>
          </div>

          <div className="space-y-2.5">
            <div>
              <label className="mb-1 block text-xs text-muted" htmlFor="auth-user">
                Логин
              </label>
              <input
                id="auth-user"
                className={inputClass}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="например, alex"
                autoFocus
                autoComplete="username"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs text-muted" htmlFor="auth-pass">
                Пароль {mode === "register" && "(минимум 6 символов)"}
              </label>
              <input
                id="auth-pass"
                type="password"
                className={inputClass}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                autoCapitalize="off"
                autoCorrect="off"
              />
            </div>

            {mode === "register" && (
              <>
                <div>
                  <label className="mb-1 block text-xs text-muted" htmlFor="auth-pass2">
                    Повтори пароль
                  </label>
                  <input
                    id="auth-pass2"
                    type="password"
                    className={inputClass}
                    value={password2}
                    onChange={(e) => setPassword2(e.target.value)}
                    placeholder="••••••••"
                    autoComplete="new-password"
                    autoCapitalize="off"
                    autoCorrect="off"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-muted" htmlFor="auth-invite">
                    Код-приглашение
                  </label>
                  <input
                    id="auth-invite"
                    className={`${inputClass} font-mono uppercase`}
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value)}
                    placeholder="TUTOR-XXXX-XXXX"
                    autoComplete="off"
                    autoCapitalize="characters"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                </div>
              </>
            )}
          </div>

          {error && <Notice tone="bad">{error}</Notice>}
          <button type="submit" className="hidden" />
          <Button variant="primary" className="w-full" disabled={busy || !canSubmit} onClick={(e) => submitMulti(e)}>
            {busy ? (mode === "login" ? "Вхожу…" : "Создаю аккаунт…") : mode === "login" ? "Войти" : "Зарегистрироваться"}
          </Button>
        </form>
      </Card>
    </main>
  );
}
