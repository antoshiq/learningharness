#!/usr/bin/env bash
# Запуск в многопользовательском режиме (аккаунты + инвайт-коды + админ-панель)
set -e
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export TUTOR_MULTIUSER=1
exec "$DIR/start.sh" --multiuser "$@"
