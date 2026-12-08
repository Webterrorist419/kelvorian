#!/usr/bin/env bash
set -euo pipefail
# Обновление через общий установщик с сохранением настроек.
SCRIPT_DIRECTORY=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
exec bash "$SCRIPT_DIRECTORY/install.sh" --обновление "$@"
