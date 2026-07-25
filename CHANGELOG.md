# Журнал изменений

Все заметные изменения проекта документируются в этом файле. Формат ориентирован на Keep a Changelog, версия проекта следует `package.json`.

## [Unreleased]

### Документация

- Подготовлена Russian-first GitHub документация.
- Добавлены installation guide в Markdown и standalone HTML.
- Добавлены security policy, contribution guide, MIT license и `.gitignore`.
- Подготовлен Telegram/VibeCoder post с release placeholders.

## [3.0.0]

Первый зафиксированный changelog для текущей реализации.

### Добавлено

- Responsive React/Vite dashboard и PWA metadata.
- Guided first-run setup через одноразовый code и browser PIN.
- Unattended PIN initialization через environment или stdin.
- Salted `scrypt` records для setup code и PIN.
- In-memory dashboard sessions, HttpOnly/SameSite cookie, CSRF и login rate limiting.
- Локальные system metrics и управление валидированными `tmux` workspace.
- Desktop/mobile `ttyd` wrappers с loopback binding.
- Authenticated HTTP/WebSocket terminal proxy через dashboard session.
- SSH VDS manager с password/private-key authentication.
- Ручное подтверждение SSH host-key fingerprint.
- Ubuntu/Debian и Windows Server probes.
- AES-256-GCM vault для SSH credentials.
- Linux installer, update, backup, uninstall и systemd units.
- Windows Server dashboard-only installer через Scheduled Task.
- 50+ automated tests, включая optional real OpenSSH integration.

### Безопасность

- Удалено хранение plaintext PIN после auth-state initialization.
- Terminal backends ограничены `127.0.0.1` и не используют Basic Auth defaults.
- SSH соединения используют pinned host key и strict checking.
- Private/reserved VDS targets запрещены по умолчанию.
- Auth, state и vault files создаются с закрытыми permissions/ACL.
