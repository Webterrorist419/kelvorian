#!/usr/bin/env bash
set -euo pipefail
# Загрузка актуального Kelvorian и запуск русского меню управления.
REPOSITORY='Webterrorist419/kelvorian'
if [[ "${1:-}" == '--помощь' || "${1:-}" == '--help' || "${1:-}" == '-h' ]]; then
    printf '%s\n' 'Kelvorian — управление сайтом' \
        'Установка: Ubuntu 24.04 или 26.04, amd64 или arm64.' \
        'Без параметров открывается меню установки, обновления, удаления и смены пароля.' \
        'Действия: --установка, --обновление, --удаление, --сброс-пароля.' \
        'Nginx устанавливается из официального репозитория nginx.org.'
    exit 0
fi
fail() { printf '\nОшибка: %s\n' "$1" >&2; exit 1; }
run_root() {
    if [[ "$EUID" -eq 0 ]]; then "$@"; else sudo -- "$@"; fi
}
if [[ "$EUID" -ne 0 ]] && ! command -v sudo >/dev/null 2>&1; then
    fail 'Нужны права администратора. Войдите под root и повторите запуск.'
fi
missing=()
for dependency in curl tar python3; do
    if ! command -v "$dependency" >/dev/null 2>&1; then missing+=("$dependency"); fi
done
if [[ ${#missing[@]} -gt 0 ]]; then
    printf '%s\n' 'Подготавливаю программы для загрузки установщика…'
    run_root apt-get update -qq >/dev/null 2>&1 || fail 'Не удалось обновить список системных пакетов.'
    run_root apt-get install -y --no-install-recommends "${missing[@]}" ca-certificates >/dev/null 2>&1 || fail 'Не удалось установить программы для загрузки.'
fi
TEMPORARY_DIRECTORY=$(mktemp -d -t kelvorian-download-XXXXXXXX)
trap 'rm -rf -- "$TEMPORARY_DIRECTORY"' EXIT
printf '%s\n' 'Загружаю актуальные файлы Kelvorian с GitHub…'
curl --proto '=https' --tlsv1.2 --fail --silent --show-error --location \
    "https://codeload.github.com/$REPOSITORY/tar.gz/refs/heads/main" \
    --output "$TEMPORARY_DIRECTORY/source.tar.gz" 2>"$TEMPORARY_DIRECTORY/download.log" || fail 'Не удалось скачать проект. Проверьте доступ к GitHub.'
mkdir -- "$TEMPORARY_DIRECTORY/source"
tar --extract --gzip --file "$TEMPORARY_DIRECTORY/source.tar.gz" --strip-components=1 \
    --no-same-owner --directory "$TEMPORARY_DIRECTORY/source" 2>/dev/null || fail 'Не удалось распаковать файлы проекта.'
[[ -f "$TEMPORARY_DIRECTORY/source/scripts/installer.py" ]] || fail 'В архиве отсутствует установщик.'
if [[ -t 0 ]]; then
    run_root bash "$TEMPORARY_DIRECTORY/source/scripts/install.sh" "$@"
elif [[ -r /dev/tty ]]; then
    run_root bash "$TEMPORARY_DIRECTORY/source/scripts/install.sh" "$@" </dev/tty
else
    fail 'Откройте интерактивный терминал: установщик запрашивает настройки и подтверждение удаления.'
fi
