#!/usr/bin/env bash
# Безопасное обновление «Репетитора» на сервере:
# git pull -> зависимости -> копирование pyodide/pglite -> сборка -> перезапуск systemd -> проверка /api/health
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORKDIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$WORKDIR"

if [[ -x "$WORKDIR/.node/bin/node" ]]; then
  NODE_BIN="$WORKDIR/.node/bin/node"
  NPM_CMD=("$WORKDIR/npm.sh")
elif command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1; then
  NODE_BIN="$(command -v node)"
  NPM_CMD=(npm)
else
  echo "Ошибка: не найден Node.js/npm." >&2
  exit 1
fi

echo "==> 1/5 Получаю обновления из git…"
git pull --ff-only

echo "==> 2/5 Устанавливаю зависимости…"
"${NPM_CMD[@]}" ci

echo "==> 3/5 Обновляю ассеты Pyodide/PGlite и собираю Next.js…"
"$NODE_BIN" scripts/copy-pyodide.mjs
"$NODE_BIN" scripts/copy-pglite.mjs
"${NPM_CMD[@]}" run build

echo "==> 4/5 Перезапускаю systemd-сервис tutor…"
sudo systemctl restart tutor

echo "==> 5/5 Проверяю /api/health…"
for _ in $(seq 1 30); do
  if resp="$(curl -fsS http://127.0.0.1:3000/api/health 2>/dev/null)"; then
    echo "Готово! Сервер отвечает: $resp"
    exit 0
  fi
  sleep 1
done

echo "Сервис не ответил на /api/health за 30 секунд. Смотри логи: journalctl -u tutor -n 50" >&2
exit 1
