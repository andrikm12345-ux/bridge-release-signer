# bridge-release-signer

## Early pinned release requests

A separate authorized release-request.json commit on protected main may specify the exact candidate commit and worker blob with testRun set to null. The signer locates only the exact main push Bridge tooling run, polls read-only up to 36 times (5-second intervals), and refuses ambiguity, failure, timeout or mismatched metadata. Once green, publish independently rechecks the run, job and exact bytes. No signing of arbitrary target changes, new permissions, new tokens or automatic replay. Existing explicit testRun requests remain supported. A later CI retry after failure requires separate authorization. Installation is still independently verified on the phone.

## Complete release bundle candidate #183

This procedure has no automatic install. The worker-only signer refuses the #181
worker marker. Keep the release-48 tag and legacy helper request intact.

After independent review of this code and successful exact Bridge **main push**
CI, prepare a separate protected-main commit containing only
`bundle-release-request.json`. Its fields are `version: 183`, the exact main
`commit`, the worker Git `blob`, the successful `testRun`, the next `sequence`,
and `files` mapping each permitted path to its approved SHA-256. The Bridge
runbook produces this request from the reviewed checkout. Keep it out of this
implementation PR.

The owner/reviewer manually dispatches **Bridge complete bundle candidate** on
protected main and separately approves the existing release-signing
environment. The job verifies the source, CI, release-48 helper bytes and review
pins, signs the worker, cold boot, physical ADB and complete index together, then
publishes a new `bridge-bundle-release-N` tag only after all four files have
been read back. It never submits a supervisor-update issue and never updates an
existing tag. The phone still needs the independent local verified rollout.

## Защищённый выпуск этапа №6 GPT Bridge

`sign-stage6.yml` использует существующую среду `release-signing`, прежний Ed25519-ключ и запуск от имени владельца. Сборка выполняется штатным exact-main CI закрытого Bridge без ключа и токена публикации. Signer получает артефакт именно этого запуска с имеющимся кросс-репозиторным токеном. Защищённый runner не загружает код Bridge, сверяет digest и все файлы, CI обоих `main` и создаёт только новый тег `bridge-stage6-r<revision>-<source>`.

С 19.12.2026 запрос передаётся параметрами запуска `source`, `test_run`, `digest`; отдельный request-only коммит и строка `SIGN` больше не нужны (история запросов остаётся в `stage6-request.json`). Запуск допускается только от владельца (`actor_id`), на защищённом `main` Signer с успешной проверкой этого же коммита, первой попыткой и в среде `release-signing`. `source` обязан быть текущим HEAD `main` Bridge с успешными интеграционным CI (`test_run`) и Android-гейтом на этом SHA; комплект этого запуска сверяется побайтно, digest манифеста должен совпасть, тег `bridge-stage6-r1-<source>` должен отсутствовать. Единственное решение владельца — слияние PR в `main` Bridge: всё остальное (ожидание CI, воспроизведение комплекта, запуск подписи, импорт и установка) выполняет локальный конвейер Bridge. Маршрут ничего не устанавливает и не разрешает STOP или перезагрузку.
