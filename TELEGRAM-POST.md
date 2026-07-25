OpenCode Console v3: OpenCode, tmux и VDS в одной self-hosted панели

Собрал русскоязычный dashboard для тех, кто работает с OpenCode на своем сервере и хочет открывать долгоживущие terminal workspace из браузера.

Что внутри:

• responsive UI для desktop и mobile;
• локальные tmux workspace: создать, открыть, найти, добавить в избранное или удалить;
• browser terminal на ttyd с отдельными mobile-кнопками Tab, стрелок, Esc и Enter;
• одна PIN-сессия для dashboard и terminal HTTP/WebSocket;
• ttyd слушает только loopback, без Basic Auth defaults;
• guided first run: одноразовый setup code + создание PIN в браузере;
• unattended install: PIN через secret environment или stdin, но не через argv;
• PIN хранится как salted scrypt hash;
• CPU, RAM, disk, uptime, kernel, UFW, Fail2ban и tmux metrics;
• SSH-подключение VDS по password или PEM private key, включая passphrase;
• обязательная ручная сверка SSH fingerprint;
• auto detection Ubuntu/Debian и Windows Server;
• credentials VDS шифруются AES-256-GCM отдельным vault key;
• 51 automated test, включая integration test с реальным OpenSSH server.

На Ubuntu/Debian ставится полный stack: dashboard, tmux, desktop/mobile ttyd и systemd services.

На Windows Server доступен dashboard-only installer. ttyd, tmux, Linux session actions и поддерживаемый SSH fleet backend там не устанавливаются.

Быстрый старт:

```bash
mkdir -p opencode-console-v3
unzip -q opencode-console-v3.zip -d opencode-console-v3
cd opencode-console-v3
sudo bash install-vds.sh
```

После установки откройте dashboard, введите одноразовый code из terminal и создайте PIN из 4-32 цифр.

Важно: наружу публикуется только dashboard через HTTPS/VPN. Terminal paths проходят через ту же авторизованную dashboard-сессию; loopback-порты ttyd открывать не нужно.

GitHub:
https://github.com/olegmrponsao34-boop/opencode-console

Release notes:
https://github.com/olegmrponsao34-boop/opencode-console/releases/tag/v3.0.0

Скачать:
https://github.com/olegmrponsao34-boop/opencode-console/releases/download/v3.0.0/opencode-console-v3.zip

Скриншоты для публикации:
• `screenshots/desktop.png`
• `screenshots/mobile.png`

#OpenCode #VDS #SelfHosted #DevTools #Linux #WindowsServer
