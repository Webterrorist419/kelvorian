#!/usr/bin/env python3
"""Русскоязычное управление установкой Kelvorian на Ubuntu."""
from __future__ import annotations

import json
import secrets
import os
import re
import shlex
import shutil
import ssl
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

SOURCE = Path(__file__).resolve().parents[1]
OWNER = 'kelvorian-installer-v2'
SERVICE_NAMES = ('kelvorian-api.service', 'kelvorian-bot.service')
BOT_SERVICE = 'kelvorian-bot.service'
sys.path.insert(0, str(SOURCE))
from backend.security.passwords import hash_password
from scripts.nginx_repository import install_official_nginx, NginxRepositoryError
from scripts.nginx_config import preserve_listens, NginxConfigError


class InstallerError(Exception):
    """Сообщение, которое можно безопасно показать пользователю."""


@dataclass
class Paths:
    root: Path = Path('/')

    def at(self, relative): return self.root / relative
    @property
    def prefix(self): return self.at('opt/kelvorian')
    @property
    def releases(self): return self.prefix / 'releases'
    @property
    def current(self): return self.prefix / 'current'
    @property
    def previous(self): return self.prefix / 'previous'
    @property
    def state(self): return self.prefix / '.installation.json'
    @property
    def config_dir(self): return self.at('etc/kelvorian')
    @property
    def config(self): return self.config_dir / 'site.config.json'
    @property
    def env(self): return self.config_dir / 'kelvorian.env'
    @property
    def available(self): return self.at('etc/nginx/conf.d/kelvorian.conf')
    @property
    def legacy_available(self): return self.at('etc/nginx/sites-available/kelvorian.conf')
    @property
    def data(self): return self.at('var/lib/kelvorian')
    @property
    def proxy(self): return self.at('etc/nginx/snippets/kelvorian-proxy.conf')
    @property
    def enabled(self): return self.at('etc/nginx/sites-enabled/kelvorian.conf')
    @property
    def snippet(self): return self.at('etc/nginx/snippets/kelvorian-security.conf')
    @property
    def log(self): return self.at('var/log/kelvorian-installer.log')
    @property
    def nginx_log(self): return self.at('var/log/nginx/kelvorian-error.log')
    def unit(self, name): return self.at('etc/systemd/system') / name


@dataclass
class Settings:
    domain: str
    cert: str
    key: str
    password_hash: str = field(default='', repr=False)
    username: str = 'admin'
    feedback: str = ''
    telegram_token: str = field(default='', repr=False)
    telegram_admin_id: str = ''
    telegram_username: str = ''

    def public(self):
        return {'domain': self.domain, 'cert': self.cert, 'key': self.key,
                'username': self.username, 'feedback': self.feedback}


def atomic_write(path: Path, content: str | bytes, mode=0o644):
    if path.is_symlink(): raise InstallerError(f'Отказ записи через символическую ссылку: {path}')
    path.parent.mkdir(parents=True, exist_ok=True)
    data = content.encode('utf-8') if isinstance(content, str) else content
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as handle:
            temporary = Path(handle.name)
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(temporary, mode)
        os.replace(temporary, path)
    finally:
        if temporary and temporary.exists(): temporary.unlink()


def read_env(path: Path):
    values = {}
    if not path.exists(): return values
    for line in path.read_text('utf-8').splitlines():
        if not line.strip() or line.lstrip().startswith('#'): continue
        key, separator, value = line.partition('=')
        if not separator or not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]*', key.strip()):
            raise InstallerError('Некорректная строка в серверном файле настроек.')
        try: parsed = shlex.split(value, comments=False, posix=True)
        except ValueError:
            raise InstallerError('Некорректные кавычки в серверном файле настроек.') from None
        if len(parsed) > 1:
            raise InstallerError('Значения с пробелами в серверном файле должны быть заключены в кавычки.')
        values[key.strip()] = parsed[0] if parsed else ''
    return values


def env_text(values):
    lines = ['# Серверные настройки Kelvorian. Доступ к файлу разрешён только администратору.']
    for key, value in values.items():
        if not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]*', key):
            raise InstallerError('Недопустимое имя переменной окружения.')
        if any(ord(char) < 32 for char in str(value)):
            raise InstallerError('Значение настройки содержит недопустимые управляющие символы.')
        lines.append(key + '=' + json.dumps(str(value), ensure_ascii=False))
    return '\n'.join(lines) + '\n'


def normalize_domain(value):
    value = value.strip()
    if value.startswith('https://'):
        try:
            url = urllib.parse.urlsplit(value)
            if url.path not in ('', '/') or url.query or url.fragment or url.username or url.password or url.port: raise ValueError()
            value = url.hostname or ''
        except ValueError:
            raise InstallerError('Укажите только домен, без пути, порта и параметров.') from None
    try: value = value.rstrip('.').encode('idna').decode('ascii').lower()
    except UnicodeError:
        raise InstallerError('Доменное имя указано некорректно.') from None
    labels = value.split('.')
    if len(value) > 253 or len(labels) < 2 or not re.search(r'[a-z]', labels[-1]):
        raise InstallerError('Укажите полноценное доменное имя, например tools.example.com.')
    if any(not re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', label) for label in labels):
        raise InstallerError('Доменное имя содержит недопустимые символы.')
    return value


def valid_feedback(value):
    try:
        parsed = urllib.parse.urlsplit(value)
        valid = parsed.scheme == 'https' and parsed.hostname and not parsed.username and not parsed.password
    except ValueError: valid = False
    if not valid or any(char.isspace() or ord(char) < 32 for char in value):
        raise InstallerError('Введите действующую ссылку HTTPS для обратной связи.')
    return value


def validate_certificates(cert, key):
    for name in (cert, key):
        if not Path(name).is_absolute() or not Path(name).is_file() or any(ord(c) < 32 or c == '$' for c in name):
            raise InstallerError('Укажите существующие файлы сертификата и ключа абсолютными путями без управляющих символов и знака $.')
    try: ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER).load_cert_chain(cert, key, password='')
    except (OSError, ssl.SSLError):
        raise InstallerError('Не удалось прочитать сертификат и ключ: проверьте формат PEM, соответствие пары и отсутствие пароля на ключе.') from None


def lookup_bot(token):
    if not re.fullmatch(r'\d+:[A-Za-z0-9_-]{20,200}', token):
        raise InstallerError('Формат токена неверен. Скопируйте токен целиком из BotFather.')
    request = urllib.request.Request('https://api.telegram.org/bot' + token + '/getMe', data=b'{}', headers={'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(request, timeout=15) as response: result = json.loads(response.read(65536))
        bot = result.get('result', {})
        if not result.get('ok') or not bot.get('is_bot') or not re.fullmatch(r'[A-Za-z0-9_]{5,32}', bot.get('username', '')): raise ValueError()
        return bot['username']
    except (OSError, ValueError):
        raise InstallerError('Не удалось проверить токен через Telegram. Проверьте токен и доступ сервера к api.telegram.org.') from None


class Runner:
    def __init__(self, path): self.path = path

    def run(self, args, *, cwd=None, env=None, check=True, capture=False):
        if self.path.is_symlink(): raise InstallerError('Файл журнала не должен быть символической ссылкой.')
        self.path.parent.mkdir(parents=True, exist_ok=True)
        descriptor = os.open(self.path, os.O_CREAT | os.O_APPEND | os.O_WRONLY, 0o600)
        with os.fdopen(descriptor, 'a', encoding='utf-8') as log:
            os.chmod(self.path, 0o600)
            log.write('\nКоманда: ' + shlex.join(map(str, args)) + '\n')
            log.flush()
            result = subprocess.run(list(map(str, args)), cwd=cwd, env={**os.environ, **(env or {}), 'LC_ALL':'C'},
                                    stdout=subprocess.PIPE if capture else log, stderr=log, text=True)
        if check and result.returncode:
            raise InstallerError(f'Не удалось выполнить команду {Path(args[0]).name}. Подробности: {self.path}')
        return result.stdout.strip() if capture and result.returncode == 0 else result.returncode

    def ok(self, args): return self.run(args, check=False) == 0


def wait_health():
    for _ in range(12):
        try:
            with urllib.request.urlopen('http://127.0.0.1:8081/api/health', timeout=2) as response:
                if response.status == 200 and json.load(response).get('status') == 'ok': return True
        except (OSError, ValueError): pass
        time.sleep(1)
    return False


class Installer:
    def __init__(self, paths=None, *, source=SOURCE, runner=None, ask=input, say=print,
                 health=wait_health, which=shutil.which, secret=None, bot_lookup=lookup_bot):
        self.paths = paths or Paths()
        self.source = Path(source).resolve()
        self.runner = runner or Runner(self.paths.log)
        self.ask, self.say = ask, say
        self.health, self.which = health, which
        self.secret = secret or (lambda label: self.ask(label))
        self.bot_lookup = bot_lookup

    def state(self):
        if not self.paths.state.exists(): return {}
        try:
            state = json.loads(self.paths.state.read_text('utf-8'))
            if state.get('owner') != OWNER: raise ValueError()
            return state
        except (OSError, ValueError):
            raise InstallerError('Маркер установки Kelvorian повреждён или принадлежит другой программе.') from None

    def saved_settings(self):
        state = self.state()
        public = state.get('settings', {})
        env = read_env(self.paths.env)
        config = json.loads(self.paths.config.read_text('utf-8')) if self.paths.config.exists() else {}
        domain = public.get('domain', '')
        if not domain:
            domain = urllib.parse.urlsplit(config.get('origin', '')).hostname or ''
        cert, key = public.get('cert', ''), public.get('key', '')
        nginx_file = self.paths.available if self.paths.available.is_file() else self.paths.legacy_available
        if nginx_file.is_file():
            text = nginx_file.read_text('utf-8')
            for name in ('ssl_certificate', 'ssl_certificate_key'):
                match = re.search(r'\b' + name + r'\s+("[^"\n]+"|[^;\n]+);', text)
                if match:
                    value = match[1].strip().strip('"')
                    if name == 'ssl_certificate' and not cert: cert = value
                    if name == 'ssl_certificate_key' and not key: key = value
        return Settings(domain, cert, key, env.get('ADMIN_PASSWORD_HASH', ''), env.get('ADMIN_USERNAME', 'admin'),
                        public.get('feedback') or config.get('feedbackUrl', ''), env.get('TELEGRAM_BOT_TOKEN', ''),
                        env.get('TELEGRAM_ADMIN_ID', ''), env.get('TELEGRAM_BOT_USERNAME', ''))

    def prompt(self, label, default=''):
        suffix = f' [{default}]' if default else ''
        return self.ask(label + suffix + ': ').strip() or default

    def collect_settings(self, previous=None):
        old = previous or Settings('', '', '')
        self.say('\nНастройка Kelvorian')
        while True:
            try:
                domain = normalize_domain(self.prompt('Домен сайта', old.domain))
                break
            except InstallerError as error: self.say(str(error))
        while True:
            cert = self.prompt('Полный путь к SSL-сертификату или цепочке сертификатов', old.cert)
            key = self.prompt('Полный путь к закрытому SSL-ключу', old.key)
            try:
                validate_certificates(cert, key)
                break
            except InstallerError as error: self.say(str(error))
        while True:
            username = self.prompt('Логин администратора', old.username)
            if re.fullmatch(r'[A-Za-z0-9._-]{3,64}', username): break
            self.say('Логин должен содержать 3–64 латинских буквы, цифры или знаки . _ - .')
        password_hash = old.password_hash
        if not password_hash or self.ask('Сменить пароль администратора? [д/Н]: ').strip().lower() in ('д', 'да'):
            password_hash = self.collect_password()
        return Settings(domain, cert, key, password_hash, username, old.feedback, old.telegram_token, old.telegram_admin_id, old.telegram_username)

    def collect_telegram(self, settings):
        self.say('\nАдминистраторский Telegram-бот. Ввод токена отображается.')
        hint = 'Ввод — сохранить; «нет» — отключить' if settings.telegram_token else 'Ввод — пока не подключать'
        while True:
            entered = self.ask('Токен бота (' + hint + '): ').strip()
            token = '' if entered.lower() == 'нет' else entered or settings.telegram_token
            if not token:
                settings.telegram_token = settings.telegram_admin_id = settings.telegram_username = ''
                return settings
            try: username = self.bot_lookup(token); break
            except InstallerError as error: self.say(str(error))
        while True:
            identifier = self.prompt('Ваш числовой Telegram ID — доступ к боту получит только этот аккаунт', settings.telegram_admin_id)
            if re.fullmatch(r'[1-9][0-9]{0,18}', identifier) and int(identifier) < 2 ** 63 and identifier != token.split(':', 1)[0]: break
            self.say('Укажите положительный числовой ID своего личного Telegram-аккаунта. Имя @username и ID самого бота не подходят.')
        settings.telegram_token, settings.telegram_admin_id, settings.telegram_username = token, identifier, username
        self.say('Бот подтверждён: @' + username)
        return settings

    def collect_password(self):
        self.say('Задайте пароль администратора: от 12 до 256 символов. Ввод пароля отображается.')
        while True:
            password = self.secret('Пароль администратора: ')
            if not 12 <= len(password) <= 256:
                self.say('Пароль должен содержать от 12 до 256 символов.')
                continue
            if password != self.secret('Повторите пароль: '):
                self.say('Пароли не совпадают. Повторите ввод.')
                continue
            return hash_password(password)

    def reset_password(self):
        self.validate_owned_files()
        if not self.paths.config.is_file() or not self.paths.env.is_file():
            raise InstallerError('Kelvorian ещё не установлен.')
        values = read_env(self.paths.env)
        values['ADMIN_PASSWORD_HASH'] = self.collect_password()
        values.setdefault('ADMIN_USERNAME', 'admin')
        atomic_write(self.paths.env, env_text(values), 0o600)
        self.runner.run(['systemctl', 'restart', 'kelvorian-api.service'])
        self.say('Пароль администратора изменён. Все прежние сессии завершены.')

    def safe_directory(self, path):
        if path not in (self.paths.prefix, self.paths.config_dir, self.paths.data) or path.is_symlink():
            raise InstallerError('Небезопасный путь установки. Операция остановлена.')
        root, resolved = self.paths.root.resolve(), path.resolve()
        if resolved == root or not resolved.is_relative_to(root):
            raise InstallerError('Путь установки выходит за допустимые границы.')
        for parent in path.parents:
            if parent == self.paths.root: break
            if parent.is_symlink(): raise InstallerError('Операция через символическую ссылку в пути установки запрещена.')

    def current_release(self):
        path = self.paths.current
        if not path.exists() and not path.is_symlink(): return None
        if not path.is_symlink(): raise InstallerError('Путь current не является символической ссылкой. Существующий каталог не будет заменён.')
        resolved = path.resolve()
        if not resolved.is_relative_to(self.paths.releases.resolve()) or resolved == self.paths.releases.resolve():
            raise InstallerError('Ссылка текущего релиза выходит за каталог релизов Kelvorian.')
        return resolved

    def prune_releases(self, current, previous):
        """Keep both symlink targets and remove only completed installer releases."""
        root = self.paths.releases
        if not previous or root.is_symlink() or previous.parent != root or current.parent != root:
            return
        if self.current_release() != current or self.paths.previous.resolve() != previous:
            return
        mounts = {Path(line.split()[4]) for line in Path('/proc/self/mountinfo').read_text().splitlines()}
        for old in root.iterdir():
            if old in (current, previous) or old.is_symlink() or not old.is_dir():
                continue
            if not re.fullmatch(r'\d{8}T\d{6}Z-(?:rust\d+|\d+(?:-[a-zA-Z0-9_]+)?)', old.name):
                continue
            if any(path.is_relative_to(old) for path in mounts):
                continue
            marker = old / '.kelvorian-release'
            managed = marker.is_file() and not marker.is_symlink() and marker.read_text().strip() == OWNER
            legacy = (old / '.site-build.json').is_file() or all(
                (old / name).is_file() for name in ('bin/kelvorian-api', 'bin/kelvorian-bot', 'rust/Cargo.lock'))
            if not managed and not (legacy and (old / 'dist/sw.js').is_file() and (old / 'dist/en/index.html').is_file()):
                continue
            if any((old / name).exists() for name in ('.env', '.local-data', 'analytics.sqlite3', 'advertisements.json')):
                continue
            if old.stat().st_mtime_ns >= current.stat().st_mtime_ns:
                continue
            shutil.rmtree(old)
            self.say(f'Удалён старый релиз {old.name}')

    def validate_owned_files(self):
        for directory in (self.paths.prefix, self.paths.config_dir, self.paths.data): self.safe_directory(directory)
        state = self.state()
        if not state and self.paths.prefix.exists() and any(self.paths.prefix.iterdir()) and not self.paths.current.is_symlink():
            raise InstallerError('Каталог /opt/kelvorian уже содержит посторонние файлы. Установка остановлена.')
        if not state and not self.paths.current.is_symlink() and self.paths.data.exists() and any(self.paths.data.iterdir()):
            raise InstallerError('Каталог рекламных данных уже занят. Существующие файлы не изменены.')
        self.current_release()
        if self.paths.enabled.exists() or self.paths.enabled.is_symlink():
            if not self.paths.enabled.is_symlink() or self.paths.enabled.resolve() != self.paths.legacy_available.resolve():
                raise InstallerError('Имя включённого сайта Kelvorian занято другим файлом. Другие сайты не изменены.')
        signatures = [(path, 'root /opt/kelvorian/current/dist;') for path in (self.paths.available, self.paths.legacy_available)]
        signatures += [(self.paths.snippet, 'add_header Content-Security-Policy'), (self.paths.proxy, 'proxy_pass')]
        signatures += [(self.paths.unit(name), '/opt/kelvorian/current/.venv/bin/python') for name in SERVICE_NAMES]
        for path, signature in signatures:
            if path.exists() and signature not in path.read_text('utf-8') and OWNER not in path.read_text('utf-8'):
                raise InstallerError(f'Файл {path} не принадлежит Kelvorian. Изменение или удаление отменено.')

    def ensure_dependencies(self):
        try: install_official_nginx(self.paths, self.runner, self.say, write=atomic_write)
        except NginxRepositoryError as error: raise InstallerError(str(error)) from None
        needed = []
        for command, package in (('rsync', 'rsync'), ('node', 'nodejs'), ('npm', 'npm'), ('curl', 'curl'), ('cc', 'gcc'), ('pkg-config', 'pkg-config')):
            if not self.which(command): needed.append(package)
        if not self.runner.ok(['dpkg-query', '-W', '-f=${Status}', 'python3-venv']): needed.append('python3-venv')
        for package in ('libssl-dev', 'libc6-dev'):
            if not self.runner.ok(['dpkg-query', '-W', '-f=${Status}', package]): needed.append(package)
        if needed:
            self.say('Устанавливаю необходимые системные пакеты: ' + ', '.join(needed))
            self.runner.run(['apt-get', 'update', '-qq'])
            self.runner.run(['apt-get', 'install', '-y', '--no-install-recommends', *needed, 'ca-certificates'])
        version = self.runner.run(['node', '--version'], capture=True)
        if not isinstance(version, str) or not re.match(r'^v(?:1[89]|[2-9]\d)\.', version):
            raise InstallerError('Требуется Node.js версии 18 или новее. Обновите Node.js и повторите запуск.')

    def save_state(self, state):
        atomic_write(self.paths.state, json.dumps(state, ensure_ascii=False, indent=2) + '\n', 0o600)

    def prepare_state(self):
        state = self.state()
        if state: return state
        # Поддерживается переход с предыдущего установщика при проверенной структуре каталогов.
        if self.paths.prefix.exists() and any(self.paths.prefix.iterdir()) and not self.paths.current.is_symlink():
            raise InstallerError('Каталог /opt/kelvorian уже содержит посторонние файлы. Установка остановлена.')
        created_user = not self.runner.ok(['id', 'kelvorian'])
        created_group = not self.runner.ok(['getent', 'group', 'kelvorian'])
        if created_group: self.runner.run(['groupadd', '--system', 'kelvorian'])
        if created_user:
            self.runner.run(['useradd', '--system', '--gid', 'kelvorian', '--no-user-group', '--home-dir', '/opt/kelvorian', '--shell', '/usr/sbin/nologin', 'kelvorian'])
        state = {'owner': OWNER, 'created_user': created_user, 'created_group': created_group, 'phase': 'подготовка', 'settings': {}}
        self.paths.prefix.mkdir(parents=True, exist_ok=True)
        self.save_state(state)
        return state

    def render_nginx(self, settings):
        text = (self.source / 'deploy/nginx/kelvorian.conf.template').read_text('utf-8')
        config_path = self.paths.config if self.paths.config.exists() else self.source / 'site.config.json'
        language = json.loads(config_path.read_text('utf-8')).get('defaultLanguage', 'en')
        if not isinstance(language, str) or not re.fullmatch('[a-z]{2}', language):
            raise InstallerError('Некорректный код языка по умолчанию.')
        values = {'__DEFAULT_LANGUAGE__': language, '__DOMAIN__': settings.domain, '__CERT__': json.dumps(settings.cert, ensure_ascii=False), '__KEY__': json.dumps(settings.key, ensure_ascii=False)}
        for key, value in values.items(): text = text.replace(key, value)
        existing = self.paths.available if self.paths.available.is_file() else self.paths.legacy_available
        if existing.is_file():
            try:
                text = preserve_listens(text, existing.read_text('utf-8'))
            except NginxConfigError as error:
                raise InstallerError(str(error)) from error
        return '# ' + OWNER + '\n' + text

    @staticmethod
    def replace_link(link, target):
        temporary = link.with_name(link.name + '.новая')
        if temporary.is_symlink(): temporary.unlink()
        elif temporary.exists(): raise InstallerError('Временное имя ссылки занято другим файлом.')
        temporary.symlink_to(target, target_is_directory=True)
        os.replace(temporary, link)

    def install(self, settings):
        self.validate_owned_files()
        settings.domain = normalize_domain(settings.domain)
        validate_certificates(settings.cert, settings.key)
        certificates = {Path(settings.cert).resolve(), Path(settings.key).resolve()}
        for certificate in certificates:
            if any(certificate.is_relative_to(directory.resolve()) for directory in (self.paths.prefix, self.paths.config_dir, self.paths.data)):
                raise InstallerError('Храните общие SSL-сертификаты и ключи вне каталогов Kelvorian, например в /etc/ssl.')
        if not re.fullmatch(r'[A-Za-z0-9._-]{3,64}', settings.username):
            raise InstallerError('Логин администратора указан некорректно.')
        if settings.telegram_token and (not re.fullmatch(r'\d+:[A-Za-z0-9_-]{20,200}', settings.telegram_token) or not re.fullmatch(r'[1-9][0-9]{0,18}', settings.telegram_admin_id) or int(settings.telegram_admin_id) >= 2 ** 63):
            raise InstallerError('Задайте токен и числовой Telegram ID администратора через установщик.')
        if not re.fullmatch(r'pbkdf2_sha256\$600000\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+', settings.password_hash):
            raise InstallerError('Задайте пароль администратора через меню установки.')
        # Не начинаем обновление системы, если сокеты нельзя сохранить однозначно.
        self.render_nginx(settings)
        self.ensure_dependencies()
        state = self.prepare_state()
        self.paths.releases.mkdir(parents=True, exist_ok=True)
        release = self.paths.releases / (datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '-' + str(os.getpid()))
        if release.is_relative_to(self.source):
            raise InstallerError('Исходники нельзя размещать в родительском каталоге нового релиза. Используйте отдельную папку или current.')
        if release.exists(): release = Path(tempfile.mkdtemp(prefix=release.name + '-', dir=self.paths.releases))
        old_release = self.current_release()
        self.say('Подготавливаю новый релиз. Предыдущий сайт продолжает работать.')
        patterns = shutil.ignore_patterns('.git', '.venv', 'node_modules', '.env', '.qa', '.asset-cache', 'dist', '__pycache__', '.pytest_cache', '.local-data', 'telegram', 'target', 'telegram_bot', '*.zip')
        def ignore(directory, names):
            if Path(directory) == self.source / 'backend':
                return set(names) - {'__init__.py', 'security'}
            if Path(directory) == self.source / 'backend/security':
                return set(names) - {'__init__.py', 'passwords.py'}
            return set(patterns(directory, names)) | {name for name in names if (Path(directory) / name).resolve() in certificates}
        shutil.copytree(self.source, release, dirs_exist_ok=True, ignore=ignore)
        atomic_write(release / '.kelvorian-release', OWNER + '\n', 0o600)
        config = json.loads((self.paths.config if self.paths.config.exists() else self.source / 'site.config.json').read_text('utf-8'))
        config.pop('telegramUsername', None)
        config.pop('ads', None)
        config.update(origin='https://' + settings.domain, feedbackUrl=settings.feedback)
        staged_config = release / '.site-build.json'
        atomic_write(staged_config, json.dumps(config, ensure_ascii=False, indent=2))
        self.runner.run(['python3', '-m', 'venv', str(release / '.venv')])
        self.say('Устанавливаю зависимости. Подробный вывод сохраняется в журнале.')
        self.say('Собираю API и Telegram-бота на Rust. Первая сборка может занять несколько минут.')
        self.runner.run(['bash', 'scripts/build-rust.sh'], cwd=release)
        if old_release and (old_release / '.asset-cache').is_dir():
            self.runner.run(['rsync', '-a', str(old_release / '.asset-cache') + '/', str(release / '.asset-cache') + '/'])
        with tempfile.TemporaryDirectory(prefix='kelvorian-npm-') as npm_cache:
            self.runner.run(['npm', 'ci', '--no-audit', '--no-fund'], cwd=release, env=dict(os.environ, ONNXRUNTIME_NODE_INSTALL='skip', npm_config_cache=str(npm_cache)))
        self.say('Собираю страницы сайта и офлайн-приложение.')
        self.runner.run(['npm', 'run', 'build'], cwd=release, env=dict(os.environ, KELVORIAN_CONFIG=str(staged_config)))
        if not (release / 'dist/en/index.html').is_file() or not (release / 'dist/sw.js').is_file():
            raise InstallerError('Сборка не создала необходимые файлы. Действующий релиз сохранён.')
        # Record this build before adding compatibility assets. Do not copy inherited assets indefinitely.
        assets = release / 'dist/assets'
        own_assets = sorted(p.relative_to(assets).as_posix() for p in assets.rglob('*') if p.is_file())
        atomic_write(release / '.build-assets', '\n'.join(own_assets) + '\n')
        if old_release and (old_release / 'dist/assets').is_dir():
            manifest = old_release / '.build-assets'
            selection = ['--files-from=' + str(manifest)] if manifest.is_file() and not manifest.is_symlink() else []
            self.runner.run(['rsync', '-a', '--ignore-existing', '--exclude=telegram-web-app.js', *selection, str(old_release / 'dist/assets') + '/', str(assets) + '/'])
        self.runner.run(['chown', '-R', 'root:kelvorian', str(release)])
        self.runner.run(['chmod', '-R', 'g+rX,o+rX', str(release)])
        values = read_env(self.paths.env) if self.paths.env.exists() else read_env(self.source / '.env.example')
        values.pop('FEEDBACK_URL', None)
        values.update(PUBLIC_ORIGIN='https://' + settings.domain, ADMIN_USERNAME=settings.username, ADMIN_PASSWORD_HASH=settings.password_hash,
                      ADMIN_COOKIE_SECURE='1', KELVORIAN_DATA_DIR='/var/lib/kelvorian',
                      TELEGRAM_BOT_TOKEN=settings.telegram_token, TELEGRAM_ADMIN_ID=settings.telegram_admin_id,
                      TELEGRAM_BOT_USERNAME=settings.telegram_username, TELEGRAM_INTERNAL_KEY=values.get('TELEGRAM_INTERNAL_KEY') or secrets.token_urlsafe(32),
                      ANALYTICS_SECRET=values.get('ANALYTICS_SECRET') or secrets.token_urlsafe(32))
        self.paths.data.mkdir(parents=True, mode=0o700, exist_ok=True)
        self.runner.run(['chown', '-R', 'kelvorian:kelvorian', str(self.paths.data)])
        self.runner.run(['chmod', '0700', str(self.paths.data)])
        targets = {self.paths.config: (json.dumps(config, ensure_ascii=False, indent=2) + '\n', 0o644),
                   self.paths.env: (env_text(values), 0o600),
                   self.paths.available: (self.render_nginx(settings), 0o644),
                   self.paths.proxy: ('# ' + OWNER + '\n' + (self.source / 'deploy/nginx/proxy.conf').read_text('utf-8'), 0o644),
                   self.paths.snippet: ('# ' + OWNER + '\n' + (self.source / 'deploy/nginx/security.conf').read_text('utf-8'), 0o644)}
        for name in SERVICE_NAMES:
            targets[self.paths.unit(name)] = ('# ' + OWNER + '\n' + (self.source / 'deploy/systemd' / name).read_text('utf-8'), 0o644)
        for path in (self.paths.legacy_available,):
            if path.exists(): targets[path] = (None, 0o644)
        snapshots = {path: path.read_bytes() if path.exists() else None for path in targets}
        had_enabled = self.paths.enabled.is_symlink()
        bot_was_active = self.runner.ok(['systemctl', 'is-active', '--quiet', BOT_SERVICE])
        bot_was_enabled = self.runner.ok(['systemctl', 'is-enabled', '--quiet', BOT_SERVICE])
        try:
            # Сначала останавливаем прежнюю службу: после удаления её файла systemd может отказаться выполнить --now.
            if self.paths.unit(BOT_SERVICE).exists() or bot_was_active or bot_was_enabled:
                self.runner.run(['systemctl', 'stop', BOT_SERVICE], check=False)
                self.runner.run(['systemctl', 'disable', BOT_SERVICE], check=False)
                if self.runner.ok(['systemctl', 'is-active', '--quiet', BOT_SERVICE]):
                    raise InstallerError('Не удалось остановить прежнюю службу. Проверьте systemd и повторите обновление.')
            for path, (content, mode) in targets.items():
                if content is None:
                    if path.exists(): path.unlink()
                else: atomic_write(path, content, mode)
            if had_enabled: self.paths.enabled.unlink()
            self.replace_link(self.paths.current, release)
            self.runner.run(['nginx', '-t'])
            self.runner.run(['systemctl', 'daemon-reload'])
            self.runner.run(['systemctl', 'enable', 'kelvorian-api.service'])
            self.runner.run(['systemctl', 'restart', 'kelvorian-api.service'])
            if not self.health() or not self.runner.ok(['systemctl', 'is-active', '--quiet', 'kelvorian-api.service']):
                raise InstallerError('Серверный API не прошёл проверку запуска.')
            if settings.telegram_token:
                self.runner.run(['systemctl', 'enable', BOT_SERVICE])
                self.runner.run(['systemctl', 'restart', BOT_SERVICE])
                if not self.runner.ok(['systemctl', 'is-active', '--quiet', BOT_SERVICE]):
                    raise InstallerError('Не удалось запустить администратора Telegram. Проверьте журнал службы.')
            else:
                self.runner.run(['systemctl', 'disable', '--now', BOT_SERVICE], check=False)
            self.runner.run(['systemctl', 'enable', 'nginx'])
            if self.runner.ok(['systemctl', 'is-active', '--quiet', 'nginx']): self.runner.run(['systemctl', 'reload', 'nginx'])
            else: self.runner.run(['systemctl', 'start', 'nginx'])
        except Exception:
            self.say('Запуск не завершён. Восстанавливаю предыдущую конфигурацию.')
            if old_release: self.replace_link(self.paths.current, old_release)
            elif self.paths.current.is_symlink(): self.paths.current.unlink()
            for path, data in snapshots.items():
                if data is None:
                    if path.exists(): path.unlink()
                else: atomic_write(path, data, targets[path][1])
            if had_enabled and not self.paths.enabled.is_symlink(): self.paths.enabled.symlink_to(self.paths.legacy_available)
            self.runner.run(['systemctl', 'daemon-reload'], check=False)
            if old_release:
                self.runner.run(['systemctl', 'restart', 'kelvorian-api.service'], check=False)
                if bot_was_active: self.runner.run(['systemctl', 'restart', BOT_SERVICE], check=False)
                elif self.paths.unit(BOT_SERVICE).exists(): self.runner.run(['systemctl', 'stop', BOT_SERVICE], check=False)
                if self.paths.unit(BOT_SERVICE).exists(): self.runner.run(['systemctl', 'enable' if bot_was_enabled else 'disable', BOT_SERVICE], check=False)
                self.runner.run(['systemctl', 'reload', 'nginx'], check=False)
            else:
                for name in SERVICE_NAMES: self.runner.run(['systemctl', 'disable', '--now', name], check=False)
            state['phase'] = 'ошибка запуска' if not old_release else state.get('phase', 'установлено')
            self.save_state(state)
            raise
        if old_release: self.replace_link(self.paths.previous, old_release)
        state.update(settings=settings.public(), phase='установлено', updated_at=datetime.now(timezone.utc).isoformat())
        self.save_state(state)
        try:
            self.prune_releases(release, old_release)
        except (OSError, RuntimeError) as error:
            self.say(f'Очистка старых релизов пропущена: {error}')
        self.say('\nKelvorian успешно установлен или обновлён: https://' + settings.domain)
        self.say('Кабинет администратора: https://' + settings.domain + '/admin/')
        self.say('Логин администратора: ' + settings.username)
        if settings.telegram_token:
            self.say('Telegram-бот: @' + settings.telegram_username + '. Администратор: ' + settings.telegram_admin_id)
            self.say('Откройте своего бота в Telegram и отправьте /start. Уведомления о посещениях можно включать и выключать в его меню.')
        else: self.say('Telegram-бот пока не подключён. Его можно настроить при следующем запуске установщика.')
        self.say('Настройки: ' + str(self.paths.config_dir))
        self.say('Журнал установки: ' + str(self.paths.log))

    def uninstall(self):
        self.validate_owned_files()
        state = self.state()
        if not state:
            if not self.current_release() or not self.paths.config.is_file() or not self.paths.env.is_file():
                raise InstallerError('Проверенная установка Kelvorian не найдена. Посторонние файлы не удалены.')
            state = {'created_user': False}
        self.say('\nБудут полностью удалены сайт Kelvorian, все его релизы, настройки кабинета, рекламные объявления, баннеры, службы, конфигурация Nginx и журналы Kelvorian.')
        self.say('Общие SSL-сертификаты, другие сайты и системные пакеты сохраняются.')
        settings = self.saved_settings()
        for certificate in (settings.cert, settings.key):
            if certificate and any(Path(certificate).resolve().is_relative_to(directory.resolve()) for directory in (self.paths.prefix, self.paths.config_dir, self.paths.data)):
                raise InstallerError('Сертификат или ключ находится внутри удаляемого каталога. Сначала перенесите его в отдельное место и обновите настройки.')
        if self.ask('Для подтверждения введите УДАЛИТЬ: ').strip() != 'УДАЛИТЬ':
            self.say('Удаление отменено.')
            return False
        self.say('Останавливаю службы Kelvorian.')
        for name in SERVICE_NAMES:
            self.runner.run(['systemctl', 'disable', '--now', name], check=False)
            if self.runner.ok(['systemctl', 'is-active', '--quiet', name]):
                raise InstallerError('Служба Kelvorian не остановилась. Файлы установки сохранены; проверьте состояние службы.')
        if self.paths.enabled.is_symlink(): self.paths.enabled.unlink()
        for path in (self.paths.available, self.paths.legacy_available, self.paths.snippet, self.paths.proxy, *(self.paths.unit(name) for name in SERVICE_NAMES)):
            if path.exists() or path.is_symlink(): path.unlink()
        self.runner.run(['systemctl', 'daemon-reload'])
        self.runner.run(['systemctl', 'reset-failed', *SERVICE_NAMES], check=False)
        if self.which('nginx'):
            self.runner.run(['nginx', '-t'])
            if self.runner.ok(['systemctl', 'is-active', '--quiet', 'nginx']): self.runner.run(['systemctl', 'reload', 'nginx'])
        if state.get('created_user'):
            self.runner.run(['userdel', 'kelvorian'])
        if state.get('created_group', state.get('created_user', False)):
            if self.runner.ok(['getent', 'group', 'kelvorian']): self.runner.run(['groupdel', 'kelvorian'])
        for directory in (self.paths.data, self.paths.config_dir, self.paths.prefix):
            self.safe_directory(directory)
            if directory.exists(): shutil.rmtree(directory)
        for base in (self.paths.log, self.paths.nginx_log):
            for path in base.parent.glob(base.name + '*'):
                suffix = path.name[len(base.name):]
                if re.fullmatch(r'(?:\.\d+|-\d{8})(?:\.gz)?|', suffix) and (path.is_file() or path.is_symlink()):
                    path.unlink()
        self.say('Kelvorian полностью удалён. Общие сертификаты и другие сайты сохранены.')
        return True


def main(argv=None):
    arguments = sys.argv[1:] if argv is None else argv
    actions = {'--сброс-пароля': 'password', '--установка': 'install', '--обновление': 'update', '--удаление': 'uninstall',
               '--telegram': 'telegram', '--телеграм': 'telegram', '--install': 'install', '--update': 'update', '--uninstall': 'uninstall'}
    if arguments in (['--помощь'], ['--help'], ['-h']):
        print('Управление Kelvorian\nЗапуск меню: sudo bash scripts/install.sh\nДействия: --установка, --обновление, --удаление, --сброс-пароля, --телеграм\nNginx устанавливается из официального репозитория nginx.org. Токен бота и пароль администратора вводятся видимо.')
        return 0
    if arguments:
        if len(arguments) != 1 or arguments[0] not in actions:
            raise InstallerError('Неизвестный параметр. Используйте --помощь или запустите скрипт без параметров.')
        action = actions[arguments[0]]
    else:
        print('\nKelvorian — управление сайтом\n\n1. Установить сайт\n2. Обновить сайт\n3. Полностью удалить сайт\n4. Сменить пароль администратора\n5. Настроить Telegram-бота\n0. Выйти\n')
        while True:
            choice = input('Выберите действие [0–5]: ').strip()
            if choice == '0': print('Работа завершена.'); return 0
            if choice in ('1', '2', '3', '4', '5'):
                action = {'1': 'install', '2': 'update', '3': 'uninstall', '4': 'password', '5': 'telegram'}[choice]
                break
            print('Введите 0, 1, 2, 3, 4 или 5.')
    if not hasattr(os, 'geteuid') or os.geteuid() != 0:
        raise InstallerError('Запустите скрипт от администратора: sudo bash scripts/install.sh')
    installer = Installer()
    if action == 'password': installer.reset_password()
    elif action == 'uninstall': installer.uninstall()
    elif action in ('update', 'telegram'):
        if not installer.paths.config.is_file(): raise InstallerError('Kelvorian ещё не установлен. Выберите установку в главном меню.')
        settings = installer.saved_settings()
        if action == 'telegram':
            installer.install(installer.collect_telegram(settings))
            return 0
        print('Обновление использует сохранённый домен, сертификат, кабинет и рекламные данные.')
        if (not settings.cert or not settings.key or not settings.password_hash
                or input('Изменить домен, SSL или параметры кабинета? [д/Н]: ').strip().lower() in ('д', 'да')):
            settings = installer.collect_settings(settings)
        installer.install(settings)
    else:
        previous = installer.saved_settings() if installer.paths.config.exists() else None
        installer.install(installer.collect_telegram(installer.collect_settings(previous)))
    return 0


if __name__ == '__main__':
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, 'reconfigure'): stream.reconfigure(encoding='utf-8')
    try: raise SystemExit(main())
    except (KeyboardInterrupt, EOFError):
        print('\nОперация отменена пользователем.')
        raise SystemExit(130)
    except InstallerError as error:
        print('\nОшибка: ' + str(error), file=sys.stderr)
        raise SystemExit(1)
    except Exception:
        print('\nНе удалось завершить операцию. Проверьте права доступа и журнал установки Kelvorian.', file=sys.stderr)
        raise SystemExit(1)
