"""Проверки сохранения listen без обращения к установленному Nginx."""
import unittest
from pathlib import Path
from scripts.nginx_config import preserve_listens, NginxConfigError

TEMPLATE = (Path(__file__).resolve().parents[1] / 'deploy/nginx/kelvorian.conf.template').read_text('utf-8')


class ListenTests(unittest.TestCase):
    def test_explicit_ips_ports_options_and_multiline_are_preserved(self):
        http = '    listen 192.0.2.10:8080 default_server; # IPv4\n    listen [2001:db8::10]:8080 ipv6only=on;\n'
        https = '    listen 192.0.2.10:8443\n        ssl default_server reuseport; # мой сокет\n    listen [2001:db8::10]:8443 ssl proxy_protocol;\n'
        old = 'server {\n' + https + '    ssl_certificate /old.crt;\n}\nserver {\n' + http + '}\n'
        result = preserve_listens(TEMPLATE, old)
        self.assertIn(http, result)
        self.assertIn(https, result)
        for default in ('listen 80;', 'listen [::]:80;', 'listen 443 ssl;', 'listen [::]:443 ssl;'):
            self.assertNotIn(default, result)
        self.assertIn('location ^~ /api/', result)
        self.assertNotIn('/old.crt', result)

    def test_comments_quoted_strings_and_nested_blocks_are_not_listens(self):
        old = '''# listen 9999;
server {
    listen 127.0.0.1:8443 ssl;
    set $x "listen 1234; { } #";
    set $brace "{";
    location / { return 200 "listen 9876;"; }
}
'''
        result = preserve_listens(TEMPLATE, old)
        self.assertIn('listen 127.0.0.1:8443 ssl;', result)
        self.assertNotIn('listen 1234', result)
        self.assertNotIn('listen 9876', result)
        self.assertNotIn('listen 9999', result)

    def test_https_only_does_not_add_http_socket(self):
        result = preserve_listens(TEMPLATE, 'server { listen [::1]:9443 ssl; }')
        self.assertIn('listen [::1]:9443 ssl;', result)
        self.assertNotIn('return 301 https://', result)
        self.assertIn('return 301 /$is_args$args;', result)
        self.assertEqual(result.count('listen '), 1)

    def test_mixed_server_retains_all_sockets(self):
        result = preserve_listens(TEMPLATE, 'server { listen 192.0.2.1:80; listen 192.0.2.1:443 ssl; }')
        self.assertEqual(result.count('listen '), 2)
        self.assertIn('listen 192.0.2.1:80;', result)
        self.assertIn('listen 192.0.2.1:443 ssl;', result)

    def test_template_remains_stable_across_repeated_updates(self):
        self.assertEqual(preserve_listens(TEMPLATE, TEMPLATE), TEMPLATE)
        existing = TEMPLATE.replace('listen 443 ssl;', 'listen 192.0.2.42:443 ssl default_server;')
        once = preserve_listens(TEMPLATE, existing)
        self.assertEqual(preserve_listens(TEMPLATE, once), once)

    def test_ambiguous_or_incomplete_config_is_rejected(self):
        for old in ('# only a comment', 'server { include sockets.conf; }',
                    'server { listen 80; }', 'server { listen 443 ssl;',
                    'server { listen 443 ssl; } server { listen 8443 ssl; }'):
            with self.subTest(old=old), self.assertRaises(NginxConfigError):
                preserve_listens(TEMPLATE, old)


if __name__ == '__main__':
    unittest.main()
