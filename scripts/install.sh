#!/usr/bin/env bash
set -euo pipefail
# Единое русскоязычное меню установки, обновления и полного удаления Kelvorian.
SCRIPT_DIRECTORY=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
if ! command -v python3 >/dev/null 2>&1; then
    printf '%s\n' 'Не найден Python 3. Установите пакет python3 и повторите запуск.' >&2
    exit 1
fi
exec python3 "$SCRIPT_DIRECTORY/installer.py" "$@"
