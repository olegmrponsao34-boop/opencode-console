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

## Архитектура

### Общая схема

```mermaid
flowchart TB
    subgraph Browser["Браузер (desktop / mobile)"]
        UI[React SPA<br/>index.html + main.jsx]
    end

    subgraph Server["Сервер (Ubuntu/Debian)"]
        subgraph Node["Node.js web-server.cjs"]
            API[HTTP API<br/>:8082]
            WS[WebSocket proxy<br/>terminal/mobile]
        end

        subgraph TTYD["ttyd"]
            D[Desktop ttyd<br/>127.0.0.1:8081]
            M[Mobile ttyd<br/>127.0.0.1:8083]
        end

        subgraph TMUX["tmux"]
            S[Сессии: opencode,<br/>api-dev, release ...]
        end

        subgraph VDS["SSH Fleet"]
            V1[VDS Ubuntu]
            V2[VDS Windows]
        end

        AUTH[(/etc/opencode-<br/>console-auth.json)]
        VAULT[(/var/lib/opencode-<br/>console/vault.key)]
        STORE[(/var/lib/opencode-<br/>console/vds-store.json)]
    end

    Browser -->|HTTP / WS| API
    API -->|auth check| AUTH
    API -->|proxy /terminal/*| D
    API -->|proxy /mobile/*| M
    D -->|tmux attach| S
    M -->|tmux attach| S
    API -->|SSH probe| V1
    API -->|SSH probe| V2
    API -->|encrypt/decrypt| VAULT
    API -->|store| STORE
```

### Как работает запрос

```mermaid
sequenceDiagram
    actor U as Пользователь
    participant B as React SPA
    participant N as Node.js API
    participant A as Auth File
    participant T as ttyd
    participant M as tmux

    U->>B: открывает dashboard
    B->>N: GET /api/auth (cookie)
    N->>A: проверка scrypt hash
    N-->>B: {auth: false} или {auth: true, csrfToken}

    alt Нет сессии
        U->>B: вводит PIN
        B->>N: POST /api/login {pin}
        N->>A: scrypt verify
        N-->>B: Set-Cookie + csrfToken
        B->>B: перезагрузка → Dashboard
    end

    U->>B: открыть workspace
    B->>N: GET /terminal?arg=opencode
    N->>N: проверка cookie + same-origin
    N-->>B: 302 → /terminal/?arg=opencode
    B->>N: GET /terminal/ (cookie)
    N->>N: проверка сессии
    N->>T: proxy HTTP (X-OpenCode-Auth)
    T->>M: tmux attach -t opencode
    T-->>N: HTML+JS терминала
    N-->>B: steam HTML/WS

    U->>B: ввод команды в терминале
    B->>N: WebSocket upgrade
    N->>N: проверка сессии + same-origin
    N->>T: WebSocket proxy
    T->>M: stdin → tmux
    M-->>T: stdout → ttyd
    T-->>N: WS frames
    N-->>B: WS frames
```

### Поток установки и аутентификации

```mermaid
flowchart LR
    START(( )) --> INST{Установщик}
    INST -->|guided| CODE[Печатает одноразовый код]
    CODE --> WEB[Открыть dashboard]
    WEB --> SETUP[POST /api/setup<br/>code + PIN + confirmPIN]
    SETUP -->|scrypt verify code| REPLACE[setup → pin запись]
    REPLACE --> LOGIN[Вход по PIN]
    
    INST -->|unattended| ENV[OPENCODE_PIN или stdin]
    ENV --> CREATE[scrypt hash → auth.json]
    CREATE --> LOGIN
    
    LOGIN --> SESS{POST /api/login}
    SESS -->|scrypt verify| OK[Set-Cookie:<br/>HttpOnly + SameSite]
    OK --> UI[SPA: csrfToken в память]
    UI --> APP[Полноценный dashboard]
```

### Управление VDS

```mermaid
flowchart TB
    ADD[Нажать «Добавить VDS»] --> HOST[Ввести host/IP + port]
    HOST --> SCAN[POST /api/vds/host-key-scans]
    SCAN --> SSHKEYS[ssh-keyscan без credentials]
    SSHKEYS --> FINGERPRINT{Показать fingerprint}
    FINGERPRINT --> CONFIRM[Вставить fingerprint полностью]
    CONFIRM --> AUTH{Тип авторизации}
    AUTH -->|Пароль| PASS[Ввести пароль]
    AUTH -->|PEM ключ| KEY[Загрузить private key<br/>+ passphrase если есть]
    PASS --> SAVE[POST /api/vds]
    KEY --> SAVE
    SAVE --> ENCRYPT[AES-256-GCM шифрование]
    ENCRYPT --> STORE[store в vds-store.json]
    STORE --> PROBE[POST /api/vds/:id/probe]
    PROBE --> SSH[SSH connect + метрики]
    SSH -->|Ubuntu| LINUX[CPU RAM Docker UFW tmux]
    SSH -->|Windows| WIN[CPU RAM Disk Services]
    LINUX --> DONE[Карточка VDS в dashboard]
    WIN --> DONE
```

### Структура проекта

```
opencode-console/
├── web-server.cjs              # HTTP/WS сервер: auth, API, terminal proxy
├── index.html                  # entry point Vite/SVG
├── vite.config.js              # сборка фронтенда
├── package.json
│
├── src/
│   ├── main.jsx                # React SPA: Login, SetupWizard, Dashboard
│   └── styles.css              # вся стилизация (desktop + mobile)
│
├── lib/
│   ├── vds-service.cjs         # ssh-keyscan, probe, create/delete VDS
│   ├── vds-ssh.cjs             # SSH connect, командный executor
│   ├── vds-validation.cjs      # host/port/DNS/reserved IP валидация
│   ├── vds-vault.cjs           # AES-256-GCM encrypt/decrypt/store
│   └── vds-probes.cjs          # Linux и Windows parsers метрик
│
├── test/
│   ├── web-server.test.cjs     # контракты production сборки
│   ├── web-server-security.test.cjs  # 27 security тестов
│   ├── http-smoke.cjs          # user/attacker e2e smoke
│   ├── source-contract.test.cjs      # внутренние контракты
│   ├── vds-validation.test.cjs       # host/port/DNS/резервация
│   ├── vds-vault.test.cjs            # AES-256-GCM encrypt/decrypt
│   ├── vds-probes.test.cjs           # Linux/Windows парсинг
│   ├── vds-service-security.test.cjs # VDS изоляция и проверки
│   ├── vds-openssh.integration.test.cjs  # real sshd fingerprint
│   └── capture-screenshots.cjs       # Playwright скриншоты
│
├── deploy/
│   ├── opencode-dashboard.service    # systemd unit :8082
│   ├── opencode-terminal.service     # systemd unit :8081
│   ├── opencode-mobile.service       # systemd unit :8083
│   └── nginx-opencode.conf.example   # reverse proxy config
│
├── ttyd-run.sh                # desktop ttyd wrapper
├── ttyd-run-mobile.sh          # mobile ttyd wrapper
├── ttyd-menu.sh               # tmux attach/create wrapper
├── ttyd-terminal.html          # HTML кастомизация ttyd
├── mobile-terminal.html        # mobile-адаптированный ttyd
│
├── install-vds.sh              # Ubuntu/Debian установщик
├── install-windows.ps1         # Windows установщик
├── uninstall-vds.sh            # полное удаление
├── update-vds.sh               # обновление с сохранением auth
├── backup-vds.sh               # бэкап auth + vault + store
├── build-release.sh            # сборка ZIP + secret scan
│
├── screenshots/
│   ├── desktop.png             # панель управления desktop
│   ├── login.png               # экран входа с PIN
│   ├── setup.png               # мастер первого запуска
│   └── vds-dialog.png          # диалог добавления VDS
│
├── .env.example                # переменные окружения
├── .gitignore
├── LICENSE                     # MIT
├── CHANGELOG.md
├── SECURITY.md                 # модель безопасности
├── CONTRIBUTING.md
├── VDS-INSTALL.md              # полная инструкция
├── README-TELEGRAM.md
└── TELEGRAM-POST.md
```

### Ключевые решения

| Компонент | Технология | Зачем |
|-----------|-----------|-------|
| Хэш PIN | scrypt (N=32768, r=8, p=1) | Медленный хэш — атака перебором требует >100ms на попытку |
| Сессия | crypto.randomBytes(32) → base64url + UUID + csrf | Непредсказуемый токен, отдельный CSRF-токен для mutation |
| Хранилище credentials | AES-256-GCM, ключ 32 байта из `/dev/urandom` | Каждый пароль/key хранится зашифрованным, vault key отдельно |
| SSH fingerprint | ssh-keyscan → ручное подтверждение | MITM-атака требует подмены и ключа, и внимания администратора |
| Terminal proxy | loopback ttyd → Node.js WS proxy | ttyd изолирован от сети, доступ только через сессию dashboard |
| setup code | scrypt + expiresAt 24h | Одноразовый код установщика не хранится в открытом виде |

### Как устроен терминал (детали)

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

![Вход по PIN](screenshots/login.png)

Дополнительные экраны:

- `screenshots/desktop.png` - desktop dashboard;
- `screenshots/login.png` - вход с заполненным PIN;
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

---

## 💛 Support

If you find this project useful, consider supporting:

```
USDT TRC-20: TYVN7HLcb5nrLVee9k8DBMZofxJur7ZgLB
USDT TON:    UQD4mGTxZsIWXx1bNXJ1fsyN0XKvogr34TGSxB7D4nPzOozF
USDT ERC-20: 0xa79f0713ab132eae54002c9c34fbb837272590c0
```
