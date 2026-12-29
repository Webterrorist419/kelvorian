"""Проверки установщика в изолированных каталогах без изменения системы."""
import json
import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts.installer import (Installer, InstallerError, OWNER, Paths, Settings,
                               atomic_write, env_text, main, normalize_domain,
                               read_env, validate_certificates)

PROJECT = Path(__file__).resolve().parents[1]
from backend.security.passwords import hash_password, verify_password
PASSWORD_HASH = hash_password('Kelvorian-test-password-2026')


class FakeRunner:
    def __init__(self):
        self.commands = []
        self.user_exists = False
        self.group_exists = False
        self.active = {'nginx'}
        self.enabled = {'nginx'}
        self.fail_nginx = False
        self.fail_build = False

    def run(self, args, *, cwd=None, env=None, check=True, capture=False):
        args = list(map(str, args))
        self.commands.append(args)
        if args[:2] == ['node', '--version']: return 'v20.19.0'
        if args[:1] == ['id']: return 0 if self.user_exists else 1
        if args[:1] == ['useradd']: self.user_exists = True
        if args[:1] == ['userdel']: self.user_exists = False
        if args[:1] == ['getent']: return 0 if self.group_exists else 1
        if args[:1] == ['groupadd']: self.group_exists = True
        if args[:1] == ['groupdel']: self.group_exists = False
        if args[:3] == ['npm', 'run', 'build']:
            if self.fail_build: raise InstallerError('Ошибка тестовой сборки.')
            output = Path(cwd) / 'dist'
            (output / 'en').mkdir(parents=True, exist_ok=True)
            (output / 'en/index.html').write_text('<html>Готово</html>', encoding='utf-8')
            (output / 'assets').mkdir()
            (output / 'assets/new.js').write_text('/* новый релиз */', encoding='utf-8')
            (output / 'sw.js').write_text('/* кеш */', encoding='utf-8')
        if args[:2] == ['nginx', '-t'] and self.fail_nginx:
            self.fail_nginx = False
            raise InstallerError('Ошибка тестовой конфигурации Nginx.')
        if args[:1] == ['systemctl']:
            command, name = args[1], args[-1]
            if command == 'is-active': return 0 if name in self.active else 3
            if command == 'is-enabled': return 0 if name in self.enabled else 1
            if command in ('start', 'restart'): self.active.add(name)
            if command == 'stop': self.active.discard(name)
            if command == 'enable': self.enabled.add(name)
            if command == 'disable':
                self.enabled.discard(name)
                if '--now' in args: self.active.discard(name)
        if args[:1] == ['rsync']:
            source, destination = Path(args[-2]), Path(args[-1])
            manifest = next((Path(a.split('=', 1)[1]) for a in args if a.startswith('--files-from=')), None)
            files = [source / name for name in manifest.read_text().splitlines()] if manifest else source.rglob('*')
            for file in files:
                target = destination / file.relative_to(source)
                if file.is_file() and not target.exists():
                    target.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(file, target)
        return 0

    def ok(self, args): return self.run(args, check=False) == 0


class ValidationTests(unittest.TestCase):
    def test_redirect_only_for_the_configured_home_language(self):
        with tempfile.TemporaryDirectory() as directory:
            paths=Paths(Path(directory))
            paths.config.parent.mkdir(parents=True)
            installer=Installer(paths, source=PROJECT)
            settings=Settings('tools.example.com','/cert','/key',PASSWORD_HASH)
            for lang in ('en','ru'):
                paths.config.write_text(json.dumps({'defaultLanguage':lang}),encoding='utf-8')
                self.assertIn('location ~ ^/'+lang+'/?$ { return 301 /$is_args$args; }',installer.render_nginx(settings))
            paths.config.write_text('{"defaultLanguage":".*"}',encoding='utf-8')
            with self.assertRaises(InstallerError): installer.render_nginx(settings)

    def test_domain_and_idn(self):
        self.assertEqual(normalize_domain('https://TOOLS.example.com/'), 'tools.example.com')
        self.assertEqual(normalize_domain('пример.рф'), 'xn--e1afmkfd.xn--p1ai')
        for bad in ('localhost', '../site', 'a.com;systemctl', 'a..com', '127.0.0.1', 'https://a.com:bad', 'https://a.com/path'):
            with self.subTest(bad=bad), self.assertRaises(InstallerError): normalize_domain(bad)

    def test_environment_roundtrip_does_not_execute_shell(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'settings.env'
            values = {'ADMIN_PASSWORD_HASH': PASSWORD_HASH, 'CUSTOM': 'literal $(echo hi) with "quotes" and \\ slash'}
            atomic_write(path, env_text(values), 0o600)
            self.assertEqual(read_env(path), values)
            if os.name != 'nt': self.assertEqual(path.stat().st_mode & 0o777, 0o600)

    def test_environment_rejects_line_injection(self):
        with self.assertRaises(InstallerError): env_text({'PASSWORD_HASH': 'value\nEVIL=yes'})
        with self.assertRaises(InstallerError): env_text({'bad name': 'value'})

    def test_password_hash_not_in_settings_representation_or_public_state(self):
        settings = Settings('tools.example.com', '/cert.pem', '/key.pem', PASSWORD_HASH, 'admin')
        self.assertNotIn(PASSWORD_HASH, repr(settings))
        self.assertNotIn(PASSWORD_HASH, json.dumps(settings.public()))

    def test_certificate_validation_is_real(self):
        with tempfile.TemporaryDirectory() as directory:
            cert, key = Path(directory) / 'cert.pem', Path(directory) / 'key.pem'
            cert.write_text('не сертификат', encoding='utf-8')
            key.write_text('не ключ', encoding='utf-8')
            with self.assertRaises(InstallerError): validate_certificates(str(cert), str(key))
            with self.assertRaises(InstallerError): validate_certificates('relative.pem', str(key))

    def test_russian_help_and_exit_menu(self):
        from io import StringIO
        output = StringIO()
        with patch('sys.stdout', output): self.assertEqual(main(['--помощь']), 0)
        self.assertIn('Управление Kelvorian', output.getvalue())
        output = StringIO()
        with patch('sys.stdout', output), patch('builtins.input', return_value='0'):
            self.assertEqual(main([]), 0)
        self.assertIn('Полностью удалить сайт', output.getvalue())

    def test_visible_password_and_token_inputs_with_numeric_owner_id(self):
        token = '123456789:' + 'KELVORIAN_TEST_TOKEN_NOT_REAL_0000'
        answers = iter(['Visible-password-2026', 'Visible-password-2026', token, '@wrong', '-5', '0', '123456789', '987654321'])
        prompts = []
        installer = Installer(ask=lambda prompt: (prompts.append(prompt), next(answers))[1], say=lambda _: None, bot_lookup=lambda value: 'KelvorianTestBot' if value == token else '')
        encoded = installer.collect_password()
        settings = installer.collect_telegram(Settings('tools.example.com','/cert','/key',encoded))
        self.assertTrue(verify_password('Visible-password-2026', encoded))
        self.assertEqual(settings.telegram_token, token)
        self.assertEqual(settings.telegram_admin_id, '987654321')
        self.assertNotIn(token, repr(settings))
        self.assertNotIn(token, json.dumps(settings.public()))
        self.assertTrue(any('Токен бота' in prompt for prompt in prompts))

    def test_existing_bot_token_is_preserved_without_echoing_in_prompt(self):
        token = '123456789:' + 'KELVORIAN_TEST_TOKEN_NOT_REAL_0000'
        settings = Settings('tools.example.com','/cert','/key', PASSWORD_HASH, telegram_token=token, telegram_admin_id='987654321', telegram_username='KelvorianTestBot')
        answers = iter(['',''])
        prompts = []
        installer = Installer(ask=lambda prompt: (prompts.append(prompt), next(answers))[1], say=lambda _: None, bot_lookup=lambda _: 'KelvorianTestBot')
        self.assertEqual(installer.collect_telegram(settings), settings)
        self.assertNotIn(token, '\n'.join(prompts))



class LifecycleTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        root = Path(self.temporary.name)
        self.paths = Paths(root / 'system')
        self.paths.root.mkdir()
        self.source = root / 'source'
        self.source.mkdir()
        (self.source / 'site.config.json').write_text(json.dumps({'origin': 'https://example.com', 'ads': {'enabled': False}, 'custom': 7}), encoding='utf-8')
        (self.source / '.env.example').write_text('TRUSTED_PROXIES=127.0.0.1/32\nCUSTOM=preserved\n', encoding='utf-8')
        shutil.copytree(PROJECT / 'deploy', self.source / 'deploy')
        self.cert, self.key = root / 'cert.pem', root / 'key.pem'
        self.cert.write_text('общий сертификат', encoding='utf-8')
        self.key.write_text('общий ключ', encoding='utf-8')
        probe = root / 'link'
        try:
            probe.symlink_to(self.source, target_is_directory=True)
            probe.unlink()
        except OSError:
            self.skipTest('Проверка ссылок выполняется в Linux; в Windows нет разрешения создания ссылок.')
        self.runner, self.output = FakeRunner(), []
        self.installer = Installer(self.paths, source=self.source, runner=self.runner, say=self.output.append,
                                   ask=lambda _: 'УДАЛИТЬ', health=lambda: True, which=lambda name: '/mock/' + name)
        repository = patch('scripts.installer.install_official_nginx')
        repository.start()
        self.addCleanup(repository.stop)
        self.validator = patch('scripts.installer.validate_certificates')
        self.validator.start()
        self.addCleanup(self.validator.stop)
        self.settings = Settings('tools.example.com', str(self.cert), str(self.key), PASSWORD_HASH, 'admin', '')

    def test_install_writes_settings_and_starts_service_without_exposing_hash(self):
        self.installer.install(self.settings)
        self.assertEqual(self.installer.saved_settings(), self.settings)
        self.assertEqual(self.installer.state()['phase'], 'установлено')
        self.assertTrue(self.paths.current.is_symlink())
        self.assertIn('kelvorian-api.service', self.runner.active)
        self.assertNotIn('kelvorian-bot.service', self.runner.active)
        self.assertTrue(self.paths.proxy.is_file())
        self.assertIn('conf.d', str(self.paths.available))
        self.assertNotIn(PASSWORD_HASH, self.paths.config.read_text('utf-8'))
        self.assertNotIn(PASSWORD_HASH, self.paths.state.read_text('utf-8'))
        self.assertNotIn(PASSWORD_HASH, repr(self.runner.commands))
        self.assertNotIn(PASSWORD_HASH, '\n'.join(self.output))
        self.assertEqual(json.loads(self.paths.config.read_text('utf-8'))['custom'], 7)

    def test_update_preserves_custom_settings_and_previous_release(self):
        self.installer.install(self.settings)
        nginx = self.paths.available.read_text('utf-8').replace('listen 80;', 'listen 192.0.2.10:8080;').replace('listen [::]:80;', 'listen [2001:db8::10]:8080;').replace('listen 443 ssl;', 'listen 192.0.2.10:8443 ssl default_server;').replace('listen [::]:443 ssl;', 'listen [2001:db8::10]:8443 ssl;')
        self.paths.available.write_text(nginx, encoding='utf-8')
        first = self.paths.current.resolve()
        (first / 'dist/assets/old.js').write_text('старый модуль', encoding='utf-8')
        (first / '.build-assets').write_text('new.js\nold.js\n', encoding='utf-8')
        values = read_env(self.paths.env)
        values['MY_SETTING'] = 'kept'
        atomic_write(self.paths.env, env_text(values), 0o600)
        self.installer.install(self.installer.saved_settings())
        self.assertNotEqual(self.paths.current.resolve(), first)
        self.assertEqual(self.paths.previous.resolve(), first)
        self.assertEqual(read_env(self.paths.env)['MY_SETTING'], 'kept')
        self.assertTrue((self.paths.current / 'dist/assets/old.js').exists())
        self.assertEqual(read_env(self.paths.env)['ADMIN_PASSWORD_HASH'], PASSWORD_HASH)
        self.assertEqual(self.paths.available.read_text('utf-8'), nginx)

    def test_inherited_assets_expire_after_one_update(self):
        self.installer.install(self.settings)
        (self.paths.current / 'dist/assets/legacy.js').touch()
        (self.paths.current / '.build-assets').unlink()
        self.installer.install(self.settings)
        self.assertTrue((self.paths.current / 'dist/assets/legacy.js').exists())
        self.installer.install(self.settings)
        self.assertFalse((self.paths.current / 'dist/assets/legacy.js').exists())
        self.assertTrue((self.paths.previous / 'dist/assets/legacy.js').exists())

    def test_rotation_only_after_success(self):
        self.installer.install(self.settings)
        first = self.paths.current.resolve()
        os.utime(first, (1, 1))
        foreign = self.paths.releases / '20260101T000000Z-8'
        foreign.mkdir()
        link = self.paths.releases / '20260101T000000Z-9'
        link.symlink_to(foreign, target_is_directory=True)
        self.installer.install(self.settings)
        second = self.paths.current.resolve()
        self.installer.health = lambda: False
        with self.assertRaises(InstallerError):
            self.installer.install(self.settings)
        self.assertTrue(first.exists())
        self.installer.health = lambda: True
        self.installer.install(self.settings)
        self.assertFalse(first.exists())
        self.assertEqual(self.paths.previous.resolve(), second)
        self.assertTrue(second.is_dir() and self.paths.current.is_dir())
        self.assertTrue(link.is_symlink() and foreign.is_dir())

    def test_legacy_site_migration_preserves_listen_addresses(self):
        self.installer.install(self.settings)
        nginx = self.paths.available.read_text('utf-8').replace('listen 443 ssl;', 'listen 192.0.2.42:443 ssl;')
        self.paths.legacy_available.parent.mkdir(parents=True, exist_ok=True)
        self.paths.legacy_available.write_text(nginx, encoding='utf-8')
        self.paths.available.unlink()
        self.paths.enabled.parent.mkdir(parents=True, exist_ok=True)
        self.paths.enabled.symlink_to(self.paths.legacy_available)
        self.installer.install(self.installer.saved_settings())
        self.assertEqual(self.paths.available.read_text('utf-8'), nginx)
        self.assertFalse(self.paths.legacy_available.exists())
        self.assertFalse(self.paths.enabled.is_symlink())

    def test_failed_health_check_restores_previous_release_and_config(self):
        self.installer.install(self.settings)
        self.paths.available.write_text(self.paths.available.read_text('utf-8').replace('listen 443 ssl;', 'listen 192.0.2.42:443 ssl;'), encoding='utf-8')
        old_nginx = self.paths.available.read_bytes()
        first = self.paths.current.resolve()
        old_env, old_config = self.paths.env.read_bytes(), self.paths.config.read_bytes()
        self.installer.health = lambda: False
        new = Settings('new.example.com', str(self.cert), str(self.key), PASSWORD_HASH, 'admin', 'https://example.com/contact')
        with self.assertRaises(InstallerError): self.installer.install(new)
        self.assertEqual(self.paths.current.resolve(), first)
        self.assertEqual(self.paths.env.read_bytes(), old_env)
        self.assertEqual(self.paths.config.read_bytes(), old_config)
        self.assertEqual(self.paths.available.read_bytes(), old_nginx)

    def test_bad_nginx_configuration_rolls_back_first_install(self):
        self.runner.fail_nginx = True
        with self.assertRaises(InstallerError): self.installer.install(self.settings)
        self.assertFalse(self.paths.current.exists())
        self.assertFalse(self.paths.available.exists())
        self.assertFalse(self.paths.env.exists())
        self.assertEqual(self.installer.state()['phase'], 'ошибка запуска')

    def test_update_prompt_preserves_existing_password_without_showing_hash(self):
        answers = iter(['', '', '', '', ''])
        prompts = []
        self.installer.ask = lambda prompt: (prompts.append(prompt), next(answers))[1]
        self.installer.secret = lambda _: self.fail('Сохранённый пароль не нужно вводить снова.')
        result = self.installer.collect_settings(self.settings)
        self.assertEqual(result.password_hash, PASSWORD_HASH)
        self.assertNotIn(PASSWORD_HASH, '\n'.join(prompts))

    def test_first_install_password_is_confirmed_and_hashed(self):
        answers = iter(['tools.example.com', str(self.cert), str(self.key), 'admin'])
        self.installer.ask = lambda _: next(answers)
        passwords = iter(['short', 'long-password-2026', 'different-password', 'long-password-2026', 'long-password-2026'])
        self.installer.secret = lambda _: next(passwords)
        result = self.installer.collect_settings()
        self.assertTrue(verify_password('long-password-2026', result.password_hash))
        self.assertNotIn('long-password-2026', repr(result))

    def test_update_never_requests_telegram_token(self):
        for token in ('', '123456:' + 'A' * 32):
            self.settings.telegram_token = token
            self.paths.config.parent.mkdir(parents=True, exist_ok=True)
            self.paths.config.touch()
            with patch('scripts.installer.os.geteuid', return_value=0, create=True), \
                 patch('scripts.installer.Installer', return_value=self.installer), \
                 patch.object(self.installer, 'saved_settings', return_value=self.settings), \
                 patch.object(self.installer, 'install') as install, \
                 patch.object(self.installer, 'collect_telegram') as telegram, \
                 patch('builtins.input', return_value='') as ask:
                self.assertEqual(main(['--update']), 0)
                telegram.assert_not_called()
                ask.assert_called_once()
                install.assert_called_once_with(self.settings)
                self.assertEqual(install.call_args.args[0].telegram_token, token)
                self.assertEqual(main(['--telegram']), 0)
                telegram.assert_called_once_with(self.settings)

    def test_update_preserves_advertisements_bot_credentials_and_analytics(self):
        token = '123456789:' + 'KELVORIAN_TEST_TOKEN_NOT_REAL_0000'
        self.settings.telegram_token = token
        self.settings.telegram_admin_id = '987654321'
        self.settings.telegram_username = 'KelvorianTestBot'
        self.installer.install(self.settings)
        data = self.paths.data / 'advertisements.json'
        data.write_text('{"enabled":true,"ads":[]}', encoding='utf-8')
        analytics = self.paths.data / 'analytics.sqlite3'
        analytics.write_bytes(b'preserved-test-database')
        first_env = read_env(self.paths.env)
        self.paths.legacy_available.parent.mkdir(parents=True, exist_ok=True)
        self.paths.legacy_available.write_text('# ' + OWNER, encoding='utf-8')
        self.paths.enabled.parent.mkdir(parents=True, exist_ok=True)
        self.paths.enabled.symlink_to(self.paths.legacy_available)
        self.installer.install(self.installer.saved_settings())
        values = read_env(self.paths.env)
        self.assertEqual(data.read_text('utf-8'), '{"enabled":true,"ads":[]}')
        self.assertEqual(analytics.read_bytes(), b'preserved-test-database')
        for key in ('TELEGRAM_BOT_TOKEN','TELEGRAM_ADMIN_ID','TELEGRAM_INTERNAL_KEY','ANALYTICS_SECRET','ADMIN_PASSWORD_HASH'):
            self.assertEqual(values[key], first_env[key])
        self.assertIn('kelvorian-bot.service', self.runner.active)
        self.assertIn('/current/bin/kelvorian-bot', self.paths.unit('kelvorian-bot.service').read_text('utf-8'))
        self.assertNotIn(token, repr(self.runner.commands))
        self.assertNotIn(token, self.paths.state.read_text('utf-8'))
        self.assertNotIn(token, self.paths.config.read_text('utf-8'))
        self.assertFalse(self.paths.enabled.is_symlink())
        self.assertFalse(self.paths.legacy_available.exists())

    def test_failed_migration_restores_legacy_service_and_nginx_site(self):
        self.installer.install(self.settings)
        old_release = self.paths.current.resolve()
        unit = self.paths.unit('kelvorian-bot.service')
        unit.write_text('# ' + OWNER, encoding='utf-8')
        self.runner.active.add('kelvorian-bot.service')
        self.runner.enabled.add('kelvorian-bot.service')
        self.paths.legacy_available.parent.mkdir(parents=True, exist_ok=True)
        self.paths.legacy_available.write_text('# ' + OWNER, encoding='utf-8')
        self.paths.enabled.parent.mkdir(parents=True, exist_ok=True)
        self.paths.enabled.symlink_to(self.paths.legacy_available)
        self.installer.health = lambda: False
        with self.assertRaises(InstallerError): self.installer.install(self.settings)
        self.assertEqual(self.paths.current.resolve(), old_release)
        self.assertTrue(unit.is_file())
        self.assertIn('kelvorian-bot.service', self.runner.active)
        self.assertIn('kelvorian-bot.service', self.runner.enabled)
        self.assertTrue(self.paths.enabled.is_symlink())
        self.assertTrue(self.paths.legacy_available.is_file())

    def test_foreign_data_is_not_claimed_or_deleted(self):
        self.paths.data.mkdir(parents=True)
        keep = self.paths.data / 'keep.txt'
        keep.write_text('посторонние данные', encoding='utf-8')
        with self.assertRaises(InstallerError): self.installer.install(self.settings)
        with self.assertRaises(InstallerError): self.installer.uninstall()
        self.assertTrue(keep.exists())

    def test_password_reset_preserves_ads_and_restarts_api(self):
        self.installer.install(self.settings)
        (self.paths.data / 'advertisements.json').write_text('{}', encoding='utf-8')
        self.installer.secret = lambda _: 'New-admin-password-2026'
        self.installer.reset_password()
        self.assertTrue(verify_password('New-admin-password-2026', read_env(self.paths.env)['ADMIN_PASSWORD_HASH']))
        self.assertEqual((self.paths.data / 'advertisements.json').read_text('utf-8'), '{}')
        self.assertEqual(self.runner.commands[-1], ['systemctl', 'restart', 'kelvorian-api.service'])

    def test_uninstall_removes_only_own_installation_and_preserves_certificates(self):
        self.installer.install(self.settings)
        other = self.paths.available.with_name('another-site.conf')
        other.write_text('другой сайт', encoding='utf-8')
        rotated = self.paths.nginx_log.with_name('kelvorian-error.log.2.gz')
        rotated.parent.mkdir(parents=True, exist_ok=True)
        rotated.write_bytes(b'old log')
        unrelated_log = rotated.with_name('another-site.log.2.gz')
        unrelated_log.write_bytes(b'keep')
        self.assertTrue(self.installer.uninstall())
        self.assertFalse(self.paths.prefix.exists())
        self.assertFalse(self.paths.config_dir.exists())
        self.assertFalse(self.paths.data.exists())
        self.assertFalse(self.paths.available.exists())
        self.assertFalse(self.paths.enabled.is_symlink())
        self.assertTrue(other.exists())
        self.assertFalse(rotated.exists())
        self.assertTrue(unrelated_log.exists())
        self.assertEqual(self.cert.read_text('utf-8'), 'общий сертификат')
        self.assertEqual(self.key.read_text('utf-8'), 'общий ключ')
        self.assertFalse(self.runner.user_exists)

    def test_uninstall_can_be_cancelled_without_changes(self):
        self.installer.install(self.settings)
        before = len(self.runner.commands)
        self.installer.ask = lambda _: 'нет'
        self.assertFalse(self.installer.uninstall())
        self.assertTrue(self.paths.current.exists())
        self.assertEqual(len(self.runner.commands), before)

    def test_uninstall_protects_foreign_nginx_configuration(self):
        self.installer.install(self.settings)
        self.paths.available.write_text('server_name another.example.com;', encoding='utf-8')
        with self.assertRaises(InstallerError): self.installer.uninstall()
        self.assertTrue(self.paths.current.exists())
        self.assertIn('another.example.com', self.paths.available.read_text('utf-8'))

    def test_uninstall_protects_existing_system_user(self):
        self.runner.user_exists = True
        self.runner.group_exists = True
        self.installer.install(self.settings)
        self.installer.uninstall()
        self.assertTrue(self.runner.user_exists)
        self.assertTrue(self.runner.group_exists)
        self.assertNotIn(['userdel', 'kelvorian'], self.runner.commands)

    def test_symlink_escape_is_rejected(self):
        outside = self.source / 'keep'
        outside.mkdir()
        self.paths.prefix.parent.mkdir(parents=True)
        self.paths.prefix.symlink_to(outside, target_is_directory=True)
        with self.assertRaises(InstallerError): self.installer.uninstall()
        self.assertTrue(outside.exists())

    def test_shared_ssl_files_are_not_copied_with_project(self):
        shutil.copyfile(self.cert, self.source / 'shared.pem')
        settings = Settings('tools.example.com', str(self.source / 'shared.pem'), str(self.key), PASSWORD_HASH)
        self.installer.install(settings)
        self.assertFalse((self.paths.current / 'shared.pem').exists())

    def test_partial_install_can_be_fully_removed(self):
        self.runner.fail_build = True
        with self.assertRaises(InstallerError): self.installer.install(self.settings)
        self.assertTrue(self.paths.state.exists())
        self.assertTrue(self.installer.uninstall())
        self.assertFalse(self.paths.prefix.exists())
        self.assertTrue(self.cert.exists())

    def test_legacy_settings_are_read_without_new_marker(self):
        self.installer.install(self.settings)
        self.paths.state.unlink()
        self.assertEqual(self.installer.saved_settings(), self.settings)

    def test_foreign_health_response_cannot_mask_failed_api_service(self):
        def healthy_but_not_ours():
            self.runner.active.discard('kelvorian-api.service')
            return True
        self.installer.health = healthy_but_not_ours
        with self.assertRaises(InstallerError): self.installer.install(self.settings)
        self.assertFalse(self.paths.current.exists())


if __name__ == '__main__': unittest.main()
