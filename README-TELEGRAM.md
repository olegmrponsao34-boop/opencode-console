# OpenCode Console v3: медиакит для Telegram

Короткое русскоязычное описание проекта, проверенные формулировки и материалы для публикации.

## Коротко

OpenCode Console - self-hosted панель для локальных `tmux` workspace, браузерного терминала и SSH-мониторинга VDS. Полная установка работает на Ubuntu/Debian; Windows Server поддерживается как dashboard-only host и как удаленная серверная платформа для SSH probe.

## Основные тезисы

- React/Vite dashboard для desktop и mobile.
- Браузерный terminal через `ttyd` + `tmux`.
- Одна PIN-сессия для dashboard и terminal HTTP/WebSocket.
- `ttyd` слушает только loopback; Basic Auth defaults отсутствуют.
- Guided setup: одноразовый code, затем PIN в browser.
- Unattended setup: PIN через environment или stdin, не через argv.
- PIN хранится только как salted `scrypt` hash.
- SSH VDS: password или PEM private key, optional passphrase.
- Fingerprint нужно вручную сверить и подтвердить.
- Auto detection Ubuntu/Debian и Windows Server; desktop Windows отклоняется.
- SSH credentials шифруются AES-256-GCM отдельным vault key.
- Local metrics, tmux workspace, mobile keys и command palette.
- 51 automated test, включая real OpenSSH integration.

## Что важно не исказить

- На Ubuntu/Debian ставится полный stack: dashboard, `tmux`, desktop/mobile `ttyd`, systemd.
- На Windows Server installer ставит только dashboard; ttyd/tmux, Linux session actions и поддерживаемый SSH fleet backend недоступны.
- Удаленные VDS действительно подключаются по SSH; это не список URL в `localStorage`.
- Password/private key сохраняются на сервере Console в encrypted vault, а не в browser.
- `8081` и `8083` не предназначены для публикации: `ttyd` loopback-only.
- Reverse proxy должен вести `/terminal/` и `/mobile/` через dashboard `8082`, а не прямо в `ttyd`.

## Быстрый старт для публикации

```bash
mkdir -p opencode-console-v3
unzip -q opencode-console-v3.zip -d opencode-console-v3
cd opencode-console-v3
sudo bash install-vds.sh
```

После установки пользователь открывает dashboard, вводит одноразовый setup code из terminal и создает PIN. Для automation доступен `--unattended --pin-stdin`.

## Ссылки для поста

- Репозиторий: `https://github.com/olegmrponsao34-boop/opencode-console`
- Release: `https://github.com/olegmrponsao34-boop/opencode-console/releases/tag/v3.0.0`
- Download: `https://github.com/olegmrponsao34-boop/opencode-console/releases/download/v3.0.0/opencode-console-v3.zip`
- Полный текст поста: `TELEGRAM-POST.md`
- Инструкция: `VDS-INSTALL.md` и `VDS-INSTALL.html`

## Скриншоты

- `screenshots/desktop.png` - desktop dashboard.
- `screenshots/mobile.png` - mobile dashboard и terminal controls.

Перед публикацией убедитесь, что изображения не показывают реальные IP, hostname, usernames, fingerprints, session names или другие operational data.
