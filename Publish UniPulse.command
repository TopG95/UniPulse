#!/bin/zsh
set -eu
set -o pipefail
echo "UniPulse • Начинаем публикацию сайта…"
logfile=''
finish_unipulse_publish() {
  local result=$?
  if [[ -n "$logfile" ]]; then
    rm -f -- "$logfile"
  fi
  if (( result != 0 )); then
    echo "Не удалось завершить публикацию. Ошибка показана выше."
    if [[ -t 0 ]]; then
      read -r "?Нажмите Enter, чтобы закрыть окно…" || true
    fi
  fi
  return "$result"
}
trap finish_unipulse_publish EXIT

cd -- "${0:A:h}"
export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"
if ! command -v npx >/dev/null; then
  echo "Не удалось найти npx. Проверьте установку Node.js."
  exit 1
fi
project=tsakaev-projects
url="https://${project}.web.app/?v=$(date +%s)"
logfile=$(mktemp "${TMPDIR:-/tmp}/unipulse-publish.XXXXXXXX")

publish_unipulse_hosting() {
  npx --yes firebase-tools@latest deploy --only hosting --project "$project" 2>&1 | tee "$logfile"
}

echo "Обновляем $project.web.app. Обращения сохранятся."
if ! publish_unipulse_hosting; then
  if grep -Eqi 'firebase login|credentials are no longer valid|failed to authenticate' "$logfile"; then
    echo "Войдите в свой аккаунт Firebase в браузере. После входа публикация продолжится."
    npx --yes firebase-tools@latest login --reauth || exit 1
    publish_unipulse_hosting || exit 1
  else
    exit 1
  fi
fi
if curl -fsS --max-time 15 "$url" -o "$logfile" && grep -q 'campus-memory-20261212' "$logfile"; then
  echo "Готово. На сайте доступна «Память кампуса»."
else
  echo "Публикация завершена. Автоматическая проверка страницы не удалась."
fi
echo "$url"
open -a "Google Chrome" "$url" || open "$url" || echo "Откройте ссылку выше в браузере."
