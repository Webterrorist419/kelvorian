#!/usr/bin/env bash
set -euo pipefail
# Полное удаление Kelvorian после ввода слова подтверждения.
SCRIPT_DIRECTORY=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
exec bash "$SCRIPT_DIRECTORY/install.sh" --удаление "$@"
