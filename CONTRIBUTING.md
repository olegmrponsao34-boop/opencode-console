# Участие в разработке

Спасибо за вклад в OpenCode Console. Проект принимает небольшие, проверяемые изменения, которые сохраняют текущую security model и не добавляют скрытых deployment assumptions.

## Перед началом

- Для существенного изменения сначала создайте issue с problem statement и ожидаемым поведением.
- Для security issue используйте приватный процесс из [SECURITY.md](SECURITY.md).
- Не добавляйте реальные IP, hostname, usernames, PIN, passwords, private keys, tokens или fingerprints в code, fixtures, screenshots и logs.
- Документация ведется в первую очередь на русском; короткое English summary допустимо.

## Локальная проверка

Требуется Node.js `20.19+`, `22.12+` или более новая поддерживаемая major-версия.

```bash
npm ci
npm test
npm run build
```

Текущий suite содержит 50+ tests. Real OpenSSH integration test требует Linux, root и установленный `sshd`; в другом окружении он корректно пропускается.

## Принципы изменений

- Предпочитайте минимальное исправление без необязательной совместимости и новых abstractions.
- Не меняйте terminal boundary: public request проходит через dashboard session proxy, а `ttyd` остается loopback-only.
- Не добавляйте default PIN, Basic credentials или другие известные secrets.
- Не передавайте SSH secrets через argv или shell interpolation.
- Сохраняйте strict host-key checking и ручное подтверждение fingerprint.
- Сохраняйте AES-256-GCM authenticated encryption и раздельное хранение store/key.
- Любой новый mutating API должен проверять auth, same-origin и CSRF.
- User-controlled values должны валидироваться до filesystem, process или SSH operations.
- Не расширяйте remote probe произвольными shell-командами без отдельного threat review.

## Tests

Изменение должно сопровождаться подходящей проверкой, если меняется behavior:

- auth/setup/cookie/CSRF - `test/web-server-security.test.cjs`;
- terminal proxy/source contracts - `test/source-contract.test.cjs`;
- SSH input validation - `test/vds-validation.test.cjs`;
- host key, target policy и parsers - `test/vds-service-security.test.cjs`;
- encrypted store - `test/vds-vault.test.cjs`;
- probes - `test/vds-probes.test.cjs`;
- real SSH flow - `test/vds-openssh.integration.test.cjs`.

Тесты не должны зависеть от реальных external servers или production credentials.

## Pull request

Хороший PR содержит:

- краткое описание проблемы;
- выбранное минимальное решение;
- security impact;
- команды и результат проверки;
- screenshots для UI change по путям без sensitive data;
- migration/rollback notes, если меняется persisted state.

Не включайте generated `node_modules`, локальные env/state files, vault keys, release archives и editor metadata.

## Стиль документации

- Используйте конкретные команды и реальные имена файлов проекта.
- Примеры host используйте только из безопасных доменов вроде `console.example.com`.
- Не обещайте функции, которых нет в текущем source.
- Явно разделяйте full Ubuntu/Debian install и Windows dashboard-only.
- Для terminal всегда описывайте same-dashboard-session proxy и loopback `ttyd`.

## Лицензирование

Отправляя contribution, вы соглашаетесь лицензировать его на условиях [MIT License](LICENSE).
