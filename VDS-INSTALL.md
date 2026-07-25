# OpenCode Console v3: установка на VDS

Практическое руководство по установке, первичной настройке, HTTPS, SSH-подключениям и обслуживанию OpenCode Console.

## Матрица поддержки

| Сценарий | Поддержка |
| --- | --- |
| Ubuntu/Debian как хост Console | Полная: dashboard, `tmux`, desktop/mobile `ttyd`, systemd |
| Windows Server как хост Console | Dashboard-only через Scheduled Task, без Linux terminal/SSH fleet backend |
| Ubuntu/Debian как удаленный VDS | SSH probe и метрики |
| Windows Server как удаленный VDS | SSH probe и метрики, Windows desktop отклоняется |
| SSH authentication | Пароль или PEM private key, optional passphrase |

## Требования для полной установки

- Ubuntu или Debian с `apt`.
- Root-доступ: `sudo bash install-vds.sh`.
- Node.js `20.19+`, `22.12+` или новее. Установщик проверяет версию, но использует пакеты доступного apt-репозитория.
- Рекомендуемый минимум: 1 vCPU, 1 GB RAM, 10 GB disk.
- Домен с HTTPS, VPN или строго ограниченный firewall rule для dashboard.
- Для remote VDS management: исходящий SSH, `/usr/bin/ssh`, `/usr/bin/ssh-keyscan` и `sshpass`; Linux installer ставит зависимости автоматически.

Установщик не меняет firewall и не создает публичные allow rules.

## 1. Подготовка release

Распакуйте архив в отдельный каталог:

```bash
mkdir -p /opt/opencode-release
cd /opt/opencode-release
unzip opencode-console-v3.zip
```

Если архив скачивается по URL, храните адрес в переменной, а не подставляйте неизвестные команды из сети в shell:

```bash
DOWNLOAD_URL='https://downloads.example.com/opencode-console-v3.zip'
curl -fL "$DOWNLOAD_URL" -o opencode-console-v3.zip
unzip opencode-console-v3.zip
```

Перед установкой можно проверить `RELEASE-MANIFEST.sha256`, если он присутствует в release:

```bash
sha256sum -c RELEASE-MANIFEST.sha256
```

## 2. Guided install: одноразовый код и PIN

Guided mode включен по умолчанию:

```bash
sudo bash install-vds.sh
```

Установщик:

- делает pre-install backup существующих application/auth/vault данных;
- ставит `ca-certificates`, `curl`, `git`, Node.js/npm, `tmux`, `ttyd`, `unzip`, `zip`, OpenSSL, OpenSSH client и `sshpass`;
- копирует приложение в `/opt/opencode-console`;
- создает `/etc/opencode-console.env` с mode `600`;
- создает одноразовый setup code и хранит только его `scrypt` record;
- собирает frontend;
- устанавливает и запускает три systemd unit;
- создает стартовую `tmux`-сессию `opencode`, если ее еще нет.

В конце появятся адрес dashboard и одноразовый код. Код действует 24 часа и после успешной настройки больше не принимается.

1. Откройте dashboard по напечатанному адресу.
2. Введите одноразовый setup code.
3. Создайте PIN из 4-32 цифр и повторите его.
4. После успеха browser получает dashboard-сессию, а setup record заменяется salted `scrypt` hash PIN.

PIN в plaintext не сохраняется в `/etc/opencode-console.env`. Auth state находится в `/etc/opencode-console-auth.json` с mode `600`.

Если setup code потерян или истек, его нельзя извлечь из `scrypt` record. Сначала сделайте backup, затем удалите только незавершенный auth state и повторно запустите guided installer либо создайте новый state через unattended mode. Не удаляйте рабочий auth state без необходимости.

## 3. Unattended install

PIN никогда не передается через argv: `--pin` специально отклоняется.

Безопасный интерактивный ввод в stdin:

```bash
sudo -v
read -r -s PANEL_PIN
printf '%s\n' "$PANEL_PIN" | sudo bash install-vds.sh --unattended --pin-stdin
unset PANEL_PIN
```

Для CI или secret manager разрешена переменная окружения процесса:

```bash
sudo env OPENCODE_PIN="$OPENCODE_PIN" bash install-vds.sh --unattended --host console.example.com
```

Не записывайте реальный PIN в shell history, unit-файл или репозиторий. После инициализации установщик удаляет legacy `OPENCODE_PIN` из env-файла, если такая строка там была.

Повторная установка сохраняет существующий валидный auth state и не меняет текущий PIN.

## 4. Сервисы и порты

| Компонент | Listen | Назначение |
| --- | --- | --- |
| `opencode-dashboard.service` | `8082`, по умолчанию host interfaces | UI, API, auth, terminal HTTP/WebSocket proxy |
| `opencode-terminal.service` | `127.0.0.1:8081` | Desktop `ttyd` backend |
| `opencode-mobile.service` | `127.0.0.1:8083` | Mobile `ttyd` backend |

Пользователь не должен открывать `8081` или `8083` напрямую. `ttyd` запускается без Basic credentials, слушает loopback и требует служебный header. Этот header добавляет только dashboard proxy после проверки той же PIN-сессии, которая открыла UI.

Пути пользователя:

```text
https://console.example.com/
https://console.example.com/terminal/
https://console.example.com/mobile/
```

Все три URL должны идти на dashboard port `8082`.

## 5. HTTPS reverse proxy

Для production установите Nginx и Certbot:

```bash
sudo apt-get install -y nginx certbot python3-certbot-nginx
sudo certbot --nginx -d console.example.com
```

За reverse proxy полезно ограничить Node.js loopback-интерфейсом. Добавьте в `/etc/opencode-console.env`:

```env
LISTEN_HOST=127.0.0.1
PUBLIC_HOST=console.example.com
```

Используйте единый proxy target для dashboard, API и terminal WebSocket:

```nginx
server {
    listen 443 ssl http2;
    server_name console.example.com;

    ssl_certificate /etc/letsencrypt/live/console.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/console.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:8082;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 1h;
    }
}
```

Не направляйте `/terminal/` или `/mobile/` напрямую на `8081`/`8083`. В текущей архитектуре session gate, same-origin check и служебный auth header реализованы Node.js dashboard proxy.

Проверьте конфигурацию и перезапустите сервисы:

```bash
sudo nginx -t
sudo systemctl reload nginx
sudo systemctl restart opencode-dashboard
```

При HTTPS Node.js выставляет `Secure` cookie, когда reverse proxy передает `X-Forwarded-Proto: https`.

## 6. Firewall

Рекомендуемая внешняя поверхность:

```bash
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

Порты `8081` и `8083` уже loopback-only. Порт `8082` не открывайте публично, если используется reverse proxy. Для временного прямого доступа разрешайте его только от доверенного адреса:

```bash
sudo ufw allow from YOUR_TRUSTED_CIDR to any port 8082 proto tcp
```

Замените placeholder своей доверенной сетью.

## 7. Dashboard auth

- PIN: только 4-32 цифр.
- Хранение: salted `scrypt`, параметры записаны рядом с hash.
- Сравнение: timing-safe.
- Cookie: `HttpOnly`, `SameSite=Strict`, `Secure` за корректно настроенным HTTPS proxy.
- Session lifetime: 1 час по умолчанию, sliding last-seen в памяти процесса.
- Restart dashboard завершает текущие in-memory sessions.
- Login/setup: rate limit до 8 попыток на 10 минут для одного remote address.
- State-changing API: same-origin и CSRF token.

## 8. Терминал и workspace

Dashboard показывает локальные `tmux`-сессии. Допустимое имя содержит 1-32 символа: латинские буквы, цифры, `_` и `-`.

При открытии workspace dashboard перенаправляет запрос на `/terminal/?arg=<session>` или `/mobile/?arg=<session>`. `ttyd-menu.sh` подключается к указанной существующей `tmux`-сессии либо создает ее. Поэтому terminal использует тот же workspace, который показан в dashboard.

Mobile mode добавляет toolbar для `Tab`, стрелок, `Esc` и `Enter`.

## 9. Добавление удаленного VDS по SSH

Раздел **Мои серверы** хранится на сервере Console, а не в browser `localStorage`.

### Шаг 1. Host key scan

Введите hostname/IP, port и ожидаемую ОС. Credentials на этом шаге не отправляются. Backend разрешает hostname/IP, выполняет DNS lookup и `ssh-keyscan` для `ed25519`, ECDSA и RSA host keys.

По умолчанию private/reserved targets запрещены для снижения SSRF-риска. Для доверенной внутренней сети администратор может явно добавить в env:

```env
VDS_ALLOW_PRIVATE=1
```

### Шаг 2. Ручная проверка fingerprint

Панель показывает алгоритм, resolved address и fingerprint `SHA256:...`. Сверьте его через независимый канал: console провайдера, заранее полученный fingerprint или локальную команду на целевом сервере.

Вставьте fingerprint полностью. Scan принадлежит текущей dashboard-сессии, действует 5 минут и не может быть использован другой сессией.

### Шаг 3. Authentication

Поддерживается ровно один метод:

- SSH password;
- PEM private key;
- PEM private key и passphrase.

При password/passphrase секрет передается `sshpass` через отдельный file descriptor, а не как SSH argument. Для private key создается временный файл mode `600`, который удаляется после probe. SSH использует pinned host key и `StrictHostKeyChecking=yes`.

### Шаг 4. Определение ОС

Auto detection сначала запускает фиксированный read-only Linux probe. Он принимает только `/etc/os-release` с `ID=ubuntu` или `ID=debian`. Если Linux probe не прошел, выполняется PowerShell probe Windows.

Windows probe принимает только Windows Server (`ProductType` 2 или 3). Desktop Windows (`ProductType` 1) не поддерживается.

Собираются hostname, версия ОС, uptime, logical CPU, memory и system disk. Для Linux дополнительно доступны kernel и load average.

### Шаг 5. Vault

После успешной аутентификации credentials шифруются AES-256-GCM со случайным 12-byte IV. `serverId` аутентифицируется как AAD, поэтому ciphertext нельзя безопасно переставить между записями.

Файлы по умолчанию:

```text
/var/lib/opencode-console/vds-store.json
/var/lib/opencode-console/vault/vault.key
```

Store и 32-byte key создаются с mode `600`; каталоги - `700`. Потеря vault key делает сохраненные credentials невосстановимыми. Компрометация одновременно store и key раскрывает credentials, поэтому защищайте backup как секрет.

Удаление VDS из панели удаляет его encrypted credential record. Health и latency хранятся только в памяти процесса.

## 10. Windows Server dashboard-only

Запустите elevated Windows PowerShell из распакованного release:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install-windows.ps1
```

Installer:

- проверяет права Administrator;
- использует установленный Node.js или ставит Node.js LTS через `winget`/официальный MSI с SHA-256 verification;
- собирает frontend;
- создает auth state с `scrypt` PIN hash;
- ограничивает ACL data-каталогов для SYSTEM и Administrators;
- регистрирует startup Scheduled Task;
- не создает firewall rule.

В интерактивном режиме PIN запрашивается secure prompt. Для автоматизации:

```powershell
$env:OPENCODE_PIN = $env:OPENCODE_PIN_FROM_SECRET_STORE
.\install-windows.ps1 -Unattended
$env:OPENCODE_PIN = $null
```

Windows host запускает только dashboard на `8082`. `ttyd`, `tmux`, локальные terminal links, Linux session actions и поддерживаемый SSH fleet backend недоступны. Полная Console с terminal plane и управлением удаленными VDS устанавливается на Ubuntu/Debian.

## 11. Проверка состояния

```bash
sudo systemctl status opencode-dashboard opencode-terminal opencode-mobile
sudo journalctl -u opencode-dashboard -n 100 --no-pager
sudo journalctl -u opencode-terminal -n 100 --no-pager
sudo ss -ltnp
curl -sS http://127.0.0.1:8082/api/auth
tmux list-sessions
```

Ожидается, что `8081` и `8083` слушают только `127.0.0.1`. Для `8082` interface зависит от `LISTEN_HOST`.

## 12. Обновление и backup

Обновление сначала вызывает backup, затем копирует release, выполняет `npm ci --omit=dev`, build и restart трех сервисов:

```bash
sudo bash update-vds.sh
```

Ручной backup:

```bash
sudo bash backup-vds.sh
sudo ls -lh /var/backups/opencode-console
```

Хранятся пять последних `opencode-console-*.tgz`. Backup включает приложение, env, auth state, VDS store/vault, данные OpenCode и systemd units. Архив создается с mode `600`.

Для rollback остановите сервисы, восстановите выбранный архив с учетом absolute paths и снова запустите units. Проверяйте содержимое и дату архива до распаковки.

## 13. Удаление

```bash
sudo bash uninstall-vds.sh
```

Скрипт отключает и удаляет systemd units, но намеренно сохраняет проект, `/etc/opencode-console.env`, auth state и state/vault для ручного backup и удаления.

## 14. Troubleshooting

### Dashboard не принимает PIN

```bash
sudo systemctl status opencode-dashboard
sudo journalctl -u opencode-dashboard -n 100 --no-pager
sudo stat /etc/opencode-console-auth.json
```

Не пытайтесь искать plaintext PIN в env: его там быть не должно. После серии ошибок подождите окончания rate-limit window.

### Setup code просрочен

Сделайте backup. Если настройка действительно не завершена, удалите незавершенный `/etc/opencode-console-auth.json` и повторно выполните guided install. Существующий рабочий PIN state не удаляйте.

### Dashboard работает, терминал недоступен

```bash
sudo systemctl status opencode-terminal opencode-mobile
sudo journalctl -u opencode-terminal -n 100 --no-pager
sudo ss -ltnp
```

Проверьте, что reverse proxy отправляет `/terminal/` и `/mobile/` на `8082`, передает WebSocket upgrade headers и не проксирует эти пути напрямую к `ttyd`.

### VDS fingerprint не появляется

Проверьте DNS, SSH port, исходящий доступ и наличие `ssh-keyscan`. Private/reserved address по умолчанию будет отклонен.

### VDS authentication failed

Проверьте username, выбранный метод, формат PEM key и разрешенные методы на целевом SSH server. Fingerprint и credentials проверяются до сохранения.

### Vault key отсутствует

Не создавайте новый key поверх существующего store: старые records не расшифруются. Восстановите согласованную пару `vds-store.json` и `vault.key` из одной резервной копии.

## 15. Тесты

```bash
npm ci
npm test
npm run build
```

В проекте 51 автоматизированный тест, включая real OpenSSH integration. Он проверяет fingerprint pinning, Linux probe и сохранение encrypted credentials; без root/`sshd` этот конкретный test будет пропущен.

## Скриншоты

- `screenshots/desktop.png` - desktop dashboard.
- `screenshots/mobile.png` - mobile dashboard и terminal controls.
