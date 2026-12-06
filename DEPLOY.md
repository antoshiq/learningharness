# Деплой «Репетитора» на Linux-сервер (systemd + Caddy HTTPS + аккаунты)

Пошаговая инструкция для развёртывания многопользовательской версии с доступом с телефона и ПК по HTTPS, автобэкапом всех аккаунтов и поддержкой CLI-подписок (`agy`, `claude`, `codex`).

---

## 1. Подготовка проекта на сервере

Зайди на сервер под **обычным (не root) пользователем** (например, `ubuntu` или `anton`) — под этим же пользователем будут работать `systemd` и CLI-подписки:

```bash
git clone <url-твоего-репозитория> ~/tutor
cd ~/tutor
```

Установи зависимости и собери production-версию:

- Если на сервере уже есть **Node.js 22+**:
  ```bash
  npm ci
  npm run build
  ```
- Или используй переносимый Node в `.node/` (как на локальном ПК) и `./npm.sh ci && ./npm.sh run build`.

> Проверь, что `scripts/copy-pyodide.mjs` и `scripts/copy-pglite.mjs` скопировали ассеты (они запускаются при `npm run build` / `start.sh`). Чтобы точно скопировать их до старта `systemd`, выполни один раз:
> ```bash
> node scripts/copy-pyodide.mjs && node scripts/copy-pglite.mjs
> ```

---

## 2. Вход в CLI-подписку (если используешь `agy` / `claude` / `codex`)

Выполни вход под **тем же Linux-пользователем**, который запускает сервис:

- **Antigravity (Google):** `agy` → войти через Google (и выбрать модель командой `/model`).
- **Claude Code:** `claude` → `/login`.
- **Codex (ChatGPT):** `codex login`.

Скрипт `deploy/install-systemd.sh` сам найдёт пути к `agy`/`claude`/`codex` и пропишет их в `PATH` и `HOME` внутри `tutor.service`.

---

## 3. Установка systemd-сервиса и ежедневного автобэкапа

```bash
chmod +x deploy/install-systemd.sh
./deploy/install-systemd.sh
```

Что делает скрипт:
- генерирует `/etc/systemd/system/tutor.service` с твоим `User`, `HOME`, `PATH` и `TUTOR_MULTIUSER=1`;
- привязывает Next.js к `127.0.0.1:3000` (наружу порт 3000 не торчит — весь трафик идёт через Caddy по HTTPS);
- перед каждым запуском и **каждый день в 04:00** (`tutor-backup.timer`) делает онлайн-бэкап `data/auth.db` и всех `data/users/<id>/tutor.db` (хранятся последние 5 копий каждого файла);
- запускает и добавляет сервис в автозагрузку.

Проверить, что сервис поднялся:
```bash
curl -s http://127.0.0.1:3000/api/auth/me
```

После этого первого запроса автоматически создастся аккаунт администратора и файл с паролем:
```bash
cat data/admin.txt
```

---

## 4. Настройка HTTPS через Caddy

1. В DNS-панели своего домена создай **A-запись**:
   `tutor.твой-домен.ru` → `<IP сервера>`.
2. Установи Caddy (Ubuntu / Debian):
   ```bash
   sudo apt update
   sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
   curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
   curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
   sudo apt update && sudo apt install -y caddy
   ```
3. Открой фаервол (если включён `ufw`):
   ```bash
   sudo ufw allow 80/tcp
   sudo ufw allow 443/tcp
   ```
4. Скопируй [deploy/Caddyfile](deploy/Caddyfile) в `/etc/caddy/Caddyfile`, замени `tutor.example.com` на свой домен и перезагрузи Caddy:
   ```bash
   sudo cp deploy/Caddyfile /etc/caddy/Caddyfile
   sudo nano /etc/caddy/Caddyfile
   sudo systemctl reload caddy
   ```

Через 10–30 секунд сайт откроется по `https://tutor.твой-домен.ru` с валидным HTTPS-сертификатом на ПК и телефоне!

---

## 5. Первичная настройка в браузере

1. Открой сайт → войди под логином и паролем из `data/admin.txt`.
2. Перейди в **Настройки → Аккаунт** → смени пароль и удали файл `rm data/admin.txt`.
3. В **Настройки → Модели** выбери общую модель сервера (например, `Аккаунт Google (Antigravity)` → `default`) и нажми **«Проверить»**.
4. Открой **Админ** в шапке (или `/admin`):
   - создай инвайт-коды для друзей и отправь им ссылку + код;
   - при необходимости задай каждому другу дневной лимит токенов/расходов кнопкой **«Лимит»** или отключи общую модель, чтобы друг пользовался своим ключом.

---

## Полезные команды

```bash
# Смотреть логи в реальном времени
journalctl -u tutor -f

# Обновить приложение одной командой (git pull + build + restart + проверка /api/health)
./deploy/update.sh

# Проверить, что сервер жив
curl -s http://127.0.0.1:3000/api/health

# Если несколько друзей одновременно учатся на CLI-подписке (agy/claude/codex),
# параллельные вызовы автоматически ставятся в очередь (по умолчанию до 2 одновременно).
# Изменить лимит можно в /etc/default/tutor: TUTOR_CLI_CONCURRENCY=1

# Сделать бэкап вручную прямо сейчас
node scripts/backup.mjs

# Проверить расписание автобэкапа
systemctl list-timers tutor-backup.timer
```
