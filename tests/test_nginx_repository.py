"""Официальный источник Nginx проверяется без apt, сети и изменения системы."""
import tempfile
from pathlib import Path

import pytest

from scripts.installer import Paths, atomic_write
from scripts.nginx_repository import (FINGERPRINTS, NginxRepositoryError,
                                      install_official_nginx, official_version,
                                      primary_fingerprints)

VERSION = '1.28.3-1~noble'

class RepositoryRunner:
    def __init__(self):
        self.commands = []
        self.fingerprint = sorted(FINGERPRINTS)[0]
        self.repository = f'nginx | {VERSION} | https://nginx.org/packages/ubuntu noble/nginx amd64 Packages'
        self.removals = ''

    def run(self, args, **_kwargs):
        self.commands.append(args)
        if args == ['dpkg', '--print-architecture']: return 'amd64'
        if '--show-keys' in args: return 'pub:-:4096:1:key:::::::\nfpr:::::::::' + self.fingerprint + ':\nsub:-:4096:1:sub:::::::\nfpr:::::::::IGNORED_SUBKEY:\n'
        if '--dearmor' in args: Path(args[args.index('--output') + 1]).write_bytes(b'verified-keyring')
        if args[:2] == ['apt-cache', 'madison']: return self.repository
        if args[:2] == ['apt-get', '-s']: return self.removals
        if args[:2] == ['dpkg-query', '-W']: return VERSION
        return ''

@pytest.fixture
def system(tmp_path):
    paths = Paths(tmp_path)
    (tmp_path / 'etc').mkdir()
    (tmp_path / 'etc/os-release').write_text('ID=ubuntu\nVERSION_CODENAME=noble\n')
    runner = RepositoryRunner()
    def install(): return install_official_nginx(paths, runner, lambda _: None, write=atomic_write, fetch=lambda: b'key-from-official-endpoint')
    return paths, runner, install

def test_official_package_is_selected_even_if_ubuntu_is_first(system):
    paths, runner, install = system
    runner.repository = 'nginx | 9.99.0-ubuntu | http://archive.ubuntu.com/ubuntu noble/main amd64 Packages\n' + runner.repository
    install()
    source = paths.at('etc/apt/sources.list.d/kelvorian-nginx.list').read_text()
    assert 'https://nginx.org/packages/ubuntu noble nginx' in source
    assert 'signed-by=/usr/share/keyrings/nginx-archive-keyring.gpg' in source
    assert 'Pin-Priority: 1001' in paths.at('etc/apt/preferences.d/kelvorian-nginx').read_text()
    package_calls = [call for call in runner.commands if call[0] == 'apt-get' and 'install' in call and '-s' not in call]
    assert any('nginx=' + VERSION in call for call in package_calls)
    assert all('nginx' not in call for call in package_calls)
    assert paths.at('usr/share/keyrings/nginx-archive-keyring.gpg').read_bytes() == b'verified-keyring'

def test_no_fallback_to_ubuntu_package(system):
    paths, runner, install = system
    runner.repository = 'nginx | 1.24.0-ubuntu | http://archive.ubuntu.com/ubuntu noble/main amd64 Packages'
    with pytest.raises(NginxRepositoryError, match='официальном'): install()
    assert not any('nginx=' + VERSION in call for call in runner.commands)

def test_unknown_signing_key_stops_before_repository_is_written(system):
    paths, runner, install = system
    runner.fingerprint = '0' * 40
    with pytest.raises(NginxRepositoryError, match='Отпечаток'): install()
    assert not paths.at('etc/apt/sources.list.d/kelvorian-nginx.list').exists()

def test_unsupported_system_is_not_modified(system):
    paths, runner, install = system
    paths.at('etc/os-release').write_text('ID=ubuntu\nVERSION_CODENAME=unknown\n')
    with pytest.raises(NginxRepositoryError, match='Поддерживается'): install()
    assert not runner.commands

def test_existing_nginx_configuration_is_backed_up_and_preserved(system):
    paths, runner, install = system
    conf = paths.at('etc/nginx/nginx.conf')
    conf.parent.mkdir()
    original = 'http { include /etc/nginx/conf.d/*.conf; }'
    conf.write_text(original)
    install()
    assert conf.read_text() == original
    assert list(paths.at('var/backups/kelvorian').glob('*.tar.gz'))
    assert any('Dpkg::Options::=--force-confold' in call for call in runner.commands)

def test_unrelated_package_removal_is_rejected(system):
    paths, runner, install = system
    runner.removals = 'Remv some-other-web-server [1.0]\n'
    with pytest.raises(NginxRepositoryError, match='стороннего пакета'): install()
    assert not any('Dpkg::Options::=--force-confold' in call for call in runner.commands)

def test_existing_ubuntu_modules_are_not_silently_removed(system):
    paths, runner, install = system
    modules = paths.at('etc/nginx/modules-enabled')
    modules.mkdir(parents=True)
    (modules / 'custom.conf').write_text('load_module modules/example.so;')
    with pytest.raises(NginxRepositoryError, match='модули Ubuntu'): install()
    assert not any('Dpkg::Options::=--force-confold' in call for call in runner.commands)
