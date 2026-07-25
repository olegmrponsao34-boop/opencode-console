# Политика безопасности

## Поддерживаемая версия

Security fixes предназначены для текущей версии в основной ветке и последнего опубликованного release. Старые архивы могут не получать исправления.

## Как сообщить об уязвимости

Не публикуйте рабочий exploit, credentials, private key, vault key, auth state, реальные hostname/IP или SSH fingerprint в открытом issue.

Предпочтительный канал - private vulnerability report / Security Advisory в GitHub repository, если функция включена. Если private reporting недоступен, свяжитесь с владельцем repository через указанный в профиле приватный канал и передайте минимальный воспроизводимый отчет.

Полезный отчет содержит:

- затронутую версию или commit;
- условия эксплуатации;
- минимальные шаги воспроизведения;
- ожидаемое и фактическое поведение;
- оценку impact;
- sanitized logs без operational secrets.

Не сканируйте чужие публичные инсталляции без явного разрешения владельца.

## Модель безопасности

### Dashboard auth

- PIN содержит 4-32 цифры. Для публичного deployment рекомендуется 8+ цифр и дополнительная защита reverse proxy/VPN.
- Guided setup code и PIN хранятся как salted `scrypt` records.
- Успешный guided setup удаляет возможность повторного использования setup code, заменяя setup record PIN record.
- Сравнение secret выполняется timing-safe.
- Session cookie имеет `HttpOnly` и `SameSite=Strict`; `Secure` добавляется при `X-Forwarded-Proto: https`.
- Sessions находятся в памяти процесса и имеют абсолютный lifetime 1 час по умолчанию.
- Mutating API требует same-origin и CSRF token.
- Login/setup имеют in-memory rate limit.

PIN защищает web interface, но не заменяет HTTPS, network access control и безопасное администрирование host.

### Terminal boundary

- Desktop/mobile `ttyd` слушают только `127.0.0.1`.
- Basic Auth credentials по умолчанию не создаются.
- Dashboard проверяет собственную session cookie для terminal HTTP/WebSocket.
- Dashboard proxy удаляет user cookie перед upstream и добавляет служебный `X-OpenCode-Auth`.
- `ttyd` принимает terminal traffic только через этот proxy contract.

Reverse proxy должен направлять `/terminal/` и `/mobile/` на dashboard `8082`. Direct proxy к `8081`/`8083` ломает единый auth boundary и не поддерживается.

### SSH VDS boundary

- Credentials не отправляются во время host-key scan.
- Пользователь вручную подтверждает fingerprint, полученный через независимый доверенный канал.
- Scan ограничен текущей dashboard-сессией и коротким сроком действия.
- SSH использует pinned known-host key и `StrictHostKeyChecking=yes`.
- Поддерживается password либо PEM private key; passphrase допустим только с private key.
- Private/reserved targets запрещены по умолчанию для снижения SSRF risk.
- Linux probe принимает только Ubuntu/Debian; Windows probe принимает только Windows Server.

### Credential vault

- VDS credentials шифруются AES-256-GCM.
- Для каждой записи используется новый random IV.
- `serverId` включен как authenticated additional data.
- Store и vault key находятся в отдельных private files.
- Компрометация одновременно store и key раскрывает credentials.
- Потеря vault key делает существующие encrypted records невосстановимыми.

Backup auth state, store и vault key должен рассматриваться как секрет высокого уровня.

## Рекомендации по deployment

- Используйте VPN или HTTPS reverse proxy.
- Передавайте `X-Forwarded-Proto: https`, чтобы session cookie получила `Secure`.
- Ограничьте dashboard `LISTEN_HOST=127.0.0.1` при локальном reverse proxy.
- Не открывайте `8081` и `8083` во внешнюю сеть.
- Не публикуйте `8082` без firewall restriction или reverse proxy.
- Не храните PIN в argv, shell history, repository или systemd unit.
- Регулярно обновляйте ОС, Node.js и зависимости.
- Проверяйте backup restore и защищайте архивы mode `600` или эквивалентными ACL.
- Сверяйте SSH fingerprint вне dashboard до ввода credentials.
- Не включайте `VDS_ALLOW_PRIVATE=1`, если внутренние SSH targets не являются осознанной частью deployment.

## Не является security boundary

- Labels окружения и заметки VDS.
- Browser favorites/recent workspace preferences.
- Показанные dashboard health indicators.
- Сам факт использования PIN без TLS/network restriction.

## Secret rotation

При подозрении на компрометацию:

1. Ограничьте сетевой доступ к Console.
2. Смените SSH passwords/keys на затронутых VDS.
3. Удалите и заново добавьте VDS после проверки нового fingerprint/credentials.
4. Создайте новый согласованный vault store/key либо переустановите подключения.
5. Пересоздайте dashboard auth state и PIN после backup.
6. Завершите активные sessions перезапуском dashboard.
7. Проверьте logs, system packages и целостность host.
