# OpenCode Console v3

[![Release](https://img.shields.io/github/v/release/olegmrponsao34-boop/opencode-console)](https://github.com/olegmrponsao34-boop/opencode-console/releases/latest)
[![Tests](https://img.shields.io/badge/tests-51%20passing-d5ff5f)](#разработка-и-тесты)
[![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**GitHub:** https://github.com/olegmrponsao34-boop/opencode-console

Русскоязычная self-hosted панель для локальных `tmux`-сессий OpenCode и контролируемого SSH-мониторинга VDS. React/Vite отвечает за интерфейс, Node.js API - за аутентификацию и операции, `ttyd` - за браузерный терминал.

> English summary: a self-hosted dashboard for OpenCode `tmux` workspaces, authenticated browser terminals, and SSH-based Ubuntu/Debian or Windows Server inventory.

## Возможности

- Адаптивный dashboard для desktop и mobile, PWA metadata и command palette по `Ctrl/Cmd + K`.
- CPU, RAM, disk, uptime, kernel, `tmux`, Docker, UFW и Fail2ban для локального Linux-сервера.
- Создание, открытие и удаление валидированных `tmux` workspace.
- Desktop- и mobile-терминалы с `Tab`, стрелками, `Esc` и `Enter` на телефоне.
- Guided first run: одноразовый код установщика и создание PIN в браузере.
- Unattended install: PIN поступает из `OPENCODE_PIN` или stdin, но не из аргументов процесса.
- PIN длиной 4-32 цифры хранится как salted `scrypt` hash, а не в открытом виде.
- SSH-подключения к VDS по паролю или PEM private key, включая ключ с passphrase.
- Обязательное ручное подтверждение SSH fingerprint перед сохранением подключения.
- Автоопределение Ubuntu/Debian и Windows Server с чтением ограниченного набора системных метрик.
- Credentials VDS шифруются локально с помощью AES-256-GCM.
- 50+ автоматизированных тестов, включая integration test с реальным OpenSSH server.

## Как устроен терминал

Пользователь входит в dashboard по PIN и получает `HttpOnly`, `SameSite=Strict` cookie. Эта же dashboard-сессия разрешает HTTP и WebSocket запросы к `/terminal/` и `/mobile/`.

`ttyd` не публикуется наружу:

- desktop `ttyd` слушает только `127.0.0.1:8081`;
- mobile `ttyd` слушает только `127.0.0.1:8083`;
- Node.js проксирует терминал на loopback только после проверки dashboard-сессии и same-origin;
- upstream получает служебный `X-OpenCode-Auth`, а cookie пользователя в `ttyd` не передается;
- Basic Auth и стандартные логин/пароль для `ttyd` не задаются.

Открытая из карточки workspace ссылка передает имя `tmux`-сессии. `ttyd-menu.sh` подключается к существующей сессии или создает ее, поэтому dashboard и терминал работают с одним и тем же workspace.

## Установка на Ubuntu/Debian

Полная Linux-установка включает dashboard, `tmux`, desktop/mobile `ttyd`, systemd units и стартовую сессию `opencode`.

```bash
mkdir -p opencode-console-v3
unzip -q opencode-console-v3.zip -d opencode-console-v3
cd opencode-console-v3
sudo bash install-vds.sh
```

Guided mode используется по умолчанию. Установщик печатает одноразовый setup code, действующий 24 часа. Откройте dashboard, введите этот код и создайте PIN из 4-32 цифр. После успеха setup record заменяется `scrypt`-записью PIN.

Для автоматизации передайте PIN через stdin:

```bash
sudo -v
read -r -s PANEL_PIN
printf '%s\n' "$PANEL_PIN" | sudo bash install-vds.sh --unattended --pin-stdin
unset PANEL_PIN
```

Установщик намеренно отклоняет `--pin`: секрет не должен попадать в argv. Альтернатива для secret manager или CI - переменная `OPENCODE_PIN` в окружении процесса установки. После создания auth state plaintext PIN не записывается в env-файл.

Полная инструкция: [VDS-INSTALL.md](VDS-INSTALL.md) или автономная [VDS-INSTALL.html](VDS-INSTALL.html).

## Установка на Windows Server

Windows installer ставит **только dashboard** как Scheduled Task. На Windows отсутствуют `ttyd`, `tmux`, Linux terminal/session actions и поддерживаемый Linux SSH fleet backend; управление удаленными VDS выполняйте из полной Ubuntu/Debian-инсталляции.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install-windows.ps1
```

Установщик требует elevated Windows PowerShell и Node.js `20.19+`, `22.12+` или новее. В интерактивном режиме PIN вводится через secure prompt; для unattended доступны `OPENCODE_PIN` и `-PinFromStdin`.

## Добавление VDS по SSH

Раздел **Мои серверы** выполняет реальное SSH-подключение с управляющего Linux-сервера:

1. Введите hostname/IP, SSH port и ожидаемую платформу или выберите auto detection.
2. Панель выполнит `ssh-keyscan` без отправки credentials.
3. Сверьте показанный fingerprint с консолью хостинга или другим доверенным каналом.
4. Вставьте fingerprint полностью и выберите пароль либо PEM private key.
5. Панель выполнит probe, определит Ubuntu/Debian или Windows Server и только после успеха сохранит подключение.

По умолчанию private, loopback, link-local и reserved targets запрещены. Для осознанной работы во внутренней сети администратор может задать `VDS_ALLOW_PRIVATE=1`.

Сохраненные пароль, private key и passphrase находятся в `/var/lib/opencode-console/vds-store.json` только в зашифрованном виде. Отдельный 32-byte vault key хранится в `/var/lib/opencode-console/vault/vault.key`; оба файла создаются с закрытыми правами. Для восстановления нужны и store, и vault key.

## Безопасное развертывание

- Публикуйте только HTTPS/VPN endpoint dashboard.
- Не открывайте `8081` и `8083`: это внутренние loopback-порты.
- За reverse proxy направляйте весь трафик, включая `/terminal/` и `/mobile/`, на Node.js dashboard `127.0.0.1:8082` с WebSocket upgrade headers.
- Не проксируйте terminal paths напрямую в `ttyd`, иначе будет обойден единый session gate dashboard.
- Ограничьте прямой доступ к `8082` firewall-правилами; установщик сам public allow rules не создает.
- Сохраняйте резервную копию `/etc/opencode-console-auth.json`, `/var/lib/opencode-console` и vault key.

Подробнее: [SECURITY.md](SECURITY.md).

## Разработка и тесты

Требуется Node.js `20.19+`, `22.12+` или более новая поддерживаемая major-версия.

```bash
npm ci
npm test
npm run build
```

Текущий набор содержит 51 тест: auth и `scrypt`, CSRF/cookie/security headers, terminal proxy contracts, VDS validation, AES-256-GCM vault, Ubuntu/Windows probes и real OpenSSH integration. OpenSSH test автоматически пропускается, если окружение не предоставляет root и `sshd`.

Для локального запуска dashboard без записи в `/etc`:

```bash
mkdir -p .local/state .local/vault
OPENCODE_AUTH_FILE="$PWD/.local/auth.json" \
OPENCODE_STATE_DIR="$PWD/.local/state" \
OPENCODE_VAULT_DIR="$PWD/.local/vault" \
LISTEN_HOST=127.0.0.1 \
node web-server.cjs
```

Для локального first-run заранее создайте setup state командой `printf '%s\n' CODE | node web-server.cjs --init-setup`. Полный terminal stack проще проверять через Linux installer, поскольку wrappers ожидают системные `tmux` и `/usr/bin/ttyd`.

## Скриншоты

![Desktop dashboard](screenshots/desktop.png)

![Mobile dashboard](screenshots/mobile.png)

Дополнительные экраны:

- `screenshots/desktop.png` - desktop dashboard;
- `screenshots/mobile.png` - mobile dashboard/terminal controls.
- `screenshots/setup.png` - first-run setup;
- `screenshots/vds-dialog.png` - secure SSH VDS onboarding.

## Документы

- [VDS-INSTALL.md](VDS-INSTALL.md) - установка и эксплуатация.
- [README-TELEGRAM.md](README-TELEGRAM.md) - материалы для публикации.
- [TELEGRAM-POST.md](TELEGRAM-POST.md) - готовый пост для VibeCoder.
- [SECURITY.md](SECURITY.md) - модель безопасности и disclosure.
- [CONTRIBUTING.md](CONTRIBUTING.md) - правила участия.
- [CHANGELOG.md](CHANGELOG.md) - журнал изменений.

## Лицензия

[MIT](LICENSE)
