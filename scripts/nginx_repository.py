"""Установка Nginx только из подписанного официального репозитория nginx.org."""
import re
import shlex
import tarfile
import tempfile
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

FINGERPRINTS = {
    '8540A6F18833A80E9C1653A42FD21310B49F6B46',
    '573BFD6B3D8FBC641079A6ABABF5BD827BD9BF62',
    '9E9BE90EACBCDE69FE9B204CBCDCD8A38D88A2B3',
}
MARKER = '# Kelvorian: официальный репозиторий nginx.org'

class NginxRepositoryError(Exception):
    pass

def signing_key():
    try:
        with urllib.request.urlopen('https://nginx.org/keys/nginx_signing.key', timeout=30) as response:
            data = response.read(1024 * 1024 + 1)
        if not data or len(data) > 1024 * 1024: raise ValueError()
        return data
    except (OSError, ValueError):
        raise NginxRepositoryError('Не удалось получить ключ с nginx.org. Проверьте сеть и повторите запуск.') from None

def primary_fingerprints(output):
    fingerprints, primary = set(), False
    for line in output.splitlines():
        fields = line.split(':')
        if fields[0] == 'pub': primary = True
        elif fields[0] == 'sub': primary = False
        elif fields[0] == 'fpr' and primary:
            if len(fields) > 9: fingerprints.add(fields[9])
            primary = False
    return fingerprints

def official_version(output):
    for line in output.splitlines():
        fields = [part.strip() for part in line.split('|')]
        if len(fields) == 3 and fields[0] == 'nginx' and re.match(r'^https://nginx\.org/packages/ubuntu\s', fields[2]):
            if re.fullmatch(r'[A-Za-z0-9.+:~_-]+', fields[1]): return fields[1]
    raise NginxRepositoryError('Пакет Nginx не найден в официальном репозитории. Установка пакета Ubuntu не выполнялась.')

def install_official_nginx(paths, runner, say, *, write, fetch=signing_key):
    os_release = paths.at('etc/os-release')
    release = {}
    if os_release.is_file():
        for line in os_release.read_text('utf-8').splitlines():
            key, separator, value = line.partition('=')
            if separator:
                parsed = shlex.split(value)
                release[key] = parsed[0] if parsed else ''
    codename = release.get('VERSION_CODENAME', '')
    if release.get('ID') != 'ubuntu' or codename not in ('noble', 'resolute'):
        raise NginxRepositoryError('Поддерживается Ubuntu 24.04 или 26.04. Другие системы не изменены.')
    architecture = runner.run(['dpkg', '--print-architecture'], capture=True)
    if architecture not in ('amd64', 'arm64'):
        raise NginxRepositoryError('Официальные пакеты Nginx поддерживаются здесь для amd64 и arm64.')
    # Сначала устанавливаются программы проверки. Сам Nginx устанавливается ниже по точной официальной версии.
    say('Подключаю официальный репозиторий Nginx и проверяю ключ подписи.')
    runner.run(['apt-get', 'update', '-qq'])
    runner.run(['apt-get', 'install', '-y', '--no-install-recommends', 'ca-certificates', 'gnupg'])
    keyring = paths.at('usr/share/keyrings/nginx-archive-keyring.gpg')
    source = paths.at('etc/apt/sources.list.d/kelvorian-nginx.list')
    pin = paths.at('etc/apt/preferences.d/kelvorian-nginx')
    for path in (source, pin):
        if path.exists() and MARKER not in path.read_text('utf-8'):
            raise NginxRepositoryError(f'Файл {path} уже занят другой конфигурацией. Он не был заменён.')
    with tempfile.TemporaryDirectory(prefix='kelvorian-nginx-') as directory:
        directory = Path(directory)
        key = directory / 'signing.asc'
        key.write_bytes(fetch())
        output = runner.run(['gpg', '--batch', '--homedir', str(directory), '--with-colons', '--show-keys', str(key)], capture=True)
        fingerprints = primary_fingerprints(output)
        if not fingerprints or not fingerprints <= FINGERPRINTS:
            raise NginxRepositoryError('Отпечаток ключа Nginx не совпал с опубликованными на nginx.org. Установка остановлена.')
        binary = directory / 'signing.gpg'
        runner.run(['gpg', '--batch', '--yes', '--homedir', str(directory), '--dearmor', '--output', str(binary), str(key)])
        write(keyring, binary.read_bytes(), 0o644)
    write(source, f'{MARKER}\ndeb [arch={architecture} signed-by=/usr/share/keyrings/nginx-archive-keyring.gpg] https://nginx.org/packages/ubuntu {codename} nginx\n')
    write(pin, f'{MARKER}\nPackage: nginx nginx-module-*\nPin: origin nginx.org\nPin-Priority: 1001\n')
    runner.run(['apt-get', 'update', '-qq'])
    version = official_version(runner.run(['apt-cache', 'madison', 'nginx'], capture=True))
    nginx_directory = paths.at('etc/nginx')
    modules = nginx_directory / 'modules-enabled'
    if modules.exists() and any(modules.iterdir()):
        raise NginxRepositoryError('В Nginx подключены дополнительные модули Ubuntu. Сначала перенесите их на совместимые официальные модули Nginx и повторите установку.')
    nginx_conf = nginx_directory / 'nginx.conf'
    if nginx_conf.is_file() and not re.search(r'include\s+/etc/nginx/conf\.d/\*\.conf\s*;', nginx_conf.read_text('utf-8')):
        raise NginxRepositoryError('Существующий nginx.conf не подключает /etc/nginx/conf.d/*.conf. Добавьте include в блок http и повторите запуск.')
    simulation = runner.run(['apt-get', '-s', 'install', '--allow-downgrades', 'nginx=' + version], capture=True)
    for package in re.findall(r'^Remv\s+(\S+)', simulation, re.M):
        if not re.fullmatch(r'(?:nginx(?:-[a-z0-9-]+)?|libnginx-mod-[a-z0-9-]+)(?::[a-z0-9]+)?', package):
            raise NginxRepositoryError('Переход на официальный Nginx требует удаления стороннего пакета. Проверьте зависимости вручную: ' + package)
    if nginx_conf.is_file():
        backup_dir = paths.at('var/backups/kelvorian')
        backup_dir.mkdir(parents=True, mode=0o700, exist_ok=True)
        backup = backup_dir / ('nginx-before-official-' + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ') + '.tar.gz')
        with tarfile.open(backup, 'x:gz') as archive: archive.add(nginx_directory, arcname='nginx')
        backup.chmod(0o600)
    runner.run(['apt-get', '-o', 'Dpkg::Options::=--force-confold', 'install', '-y', '--allow-downgrades', '--no-install-recommends', 'nginx=' + version])
    installed = runner.run(['dpkg-query', '-W', '-f=${Version}', 'nginx'], capture=True)
    if installed != version:
        raise NginxRepositoryError('Версия установленного Nginx не совпала с пакетом nginx.org. Проверьте журнал установки.')
    say('Nginx установлен из официального репозитория: ' + version)
