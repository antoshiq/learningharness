#!/usr/bin/env bash
# Генерирует и устанавливает systemd-сервис (tutor.service) и ежедневный бэкап (tutor-backup.timer)
# под текущего Linux-пользователя, чтобы CLI-подписки (agy / claude / codex) видели свой HOME и PATH.
#
# Использование:
#   ./deploy/install-systemd.sh           # сгенерировать и установить через sudo
#   ./deploy/install-systemd.sh --dry-run # только вывести готовый unit без установки

set -euo pipefail

DRY_RUN=0
if [[ "${1:-}" == "--dry-run" ]]; then
  DRY_RUN=1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORKDIR="$(cd "$SCRIPT_DIR/.." && pwd)"
RUN_USER="$(id -un)"
RUN_GROUP="$(id -gn)"
RUN_HOME="$HOME"

if [[ -x "$WORKDIR/.node/bin/node" ]]; then
  NODE_BIN="$WORKDIR/.node/bin/node"
elif command -v node >/dev/null 2>&1; then
  NODE_BIN="$(command -v node)"
else
  echo "Ошибка: не найден Node.js (ни $WORKDIR/.node/bin/node, ни системный node)." >&2
  exit 1
fi

# Собираем PATH так, чтобы systemd точно нашёл node, agy, claude, codex и git
PATH_PARTS=()
add_path() {
  local d="$1"
  [[ -n "$d" && -d "$d" ]] || return 0
  for existing in "${PATH_PARTS[@]:-}"; do
    [[ "$existing" == "$d" ]] && return 0
  done
  PATH_PARTS+=("$d")
}

add_path "$(dirname "$NODE_BIN")"
for bin in agy claude codex npm; do
  if p="$(command -v "$bin" 2>/dev/null || true)" && [[ -n "$p" ]]; then
    add_path "$(dirname "$p")"
  fi
done
add_path "$RUN_HOME/.local/bin"
add_path "$RUN_HOME/.npm-global/bin"
add_path "$RUN_HOME/.volta/bin"
add_path "/usr/local/bin"
add_path "/usr/bin"
add_path "/bin"

JOINED_PATH="$(IFS=:; echo "${PATH_PARTS[*]}")"

render() {
  local src="$1"
  sed \
    -e "s|__USER__|$RUN_USER|g" \
    -e "s|__GROUP__|$RUN_GROUP|g" \
    -e "s|__HOME__|$RUN_HOME|g" \
    -e "s|__WORKDIR__|$WORKDIR|g" \
    -e "s|__NODE_BIN__|$NODE_BIN|g" \
    -e "s|__PATH__|$JOINED_PATH|g" \
    "$src"
}

if [[ "$DRY_RUN" == "1" ]]; then
  echo "=== /etc/systemd/system/tutor.service ==="
  render "$SCRIPT_DIR/tutor.service"
  echo ""
  echo "=== /etc/systemd/system/tutor-backup.service ==="
  render "$SCRIPT_DIR/tutor-backup.service"
  exit 0
fi

if [[ ! -f "$WORKDIR/.next/BUILD_ID" ]]; then
  echo "Подсказка: папка .next ещё не собрана. Сначала выполни сборку:"
  echo "  cd \"$WORKDIR\" && ./npm.sh run build"
  echo ""
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

render "$SCRIPT_DIR/tutor.service" > "$TMP_DIR/tutor.service"
render "$SCRIPT_DIR/tutor-backup.service" > "$TMP_DIR/tutor-backup.service"
cp "$SCRIPT_DIR/tutor-backup.timer" "$TMP_DIR/tutor-backup.timer"

echo "Устанавливаю systemd-юниты для пользователя $RUN_USER ($WORKDIR)…"
sudo install -m 644 "$TMP_DIR/tutor.service" /etc/systemd/system/tutor.service
sudo install -m 644 "$TMP_DIR/tutor-backup.service" /etc/systemd/system/tutor-backup.service
sudo install -m 644 "$TMP_DIR/tutor-backup.timer" /etc/systemd/system/tutor-backup.timer
sudo systemctl daemon-reload
sudo systemctl enable --now tutor.service
sudo systemctl enable --now tutor-backup.timer

echo ""
echo "Готово! Статус сервиса:"
sudo systemctl --no-pager -l status tutor.service | head -n 18
echo ""
echo "Полезные команды:"
echo "  Логи:        journalctl -u tutor -f"
echo "  Перезапуск:  sudo systemctl restart tutor"
echo "  Данные админа (после первого запроса к сайту): cat \"$WORKDIR/data/admin.txt\""
