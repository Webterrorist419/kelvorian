"""Exercise the actual virtual host on loopback with isolated ports, TLS and SSI."""
import gzip
import http.client
import json
from pathlib import Path
import pwd
import os
import shutil
import socket
import ssl
import subprocess
import tempfile
import time
from urllib.parse import urlsplit
from xml.etree import ElementTree as ET

from seo_audit import ROOT, DIST, S, read_json, require


def port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


def verify(host, http_port, https_port, cert, default):
    ctx = ssl.create_default_context(cafile=str(cert))
    https = http.client.HTTPSConnection(host, https_port, timeout=10, context=ctx)
    plain = http.client.HTTPConnection(host, http_port, timeout=10)

    def get(path, status=200, client=https):
        client.request('GET', path, headers={'Accept-Encoding':'gzip'})
        reply = client.getresponse()
        data = reply.read()
        require(reply.status == status, f'{path}: expected {status}, got {reply.status}')
        if reply.getheader('Content-Encoding') == 'gzip':
            data = gzip.decompress(data)
        return reply, data

    try:
        require(get('/ru/ip/', 301, plain)[0].getheader('Location') == 'https://tools.example.test/ru/ip/',
                'HTTP to HTTPS redirect')
        for path, target in [('/index.html','/'), ('/'+default,'/'), (f'/{default}/','/'),
                             (f'/{default}/index.html','/'), ('/ru/qr','/ru/qr/'),
                             ('/ru/qr/index.html?ref=2','/ru/qr/?ref=2')]:
            location = get(path, 301)[0].getheader('Location')
            require(location == f'https://{host}:{https_port}' + target, f'{path} -> {location}')
        for path in ['/404.html','/en/404/','/fr/404/index.html','/it/404','/ru/unpublished/']:
            data = get(path,404)[1]
            require(b'noindex' in data and b'rel="canonical"' not in data, f'{path}: error document')
        require(b'Sitemap:' in get('/robots.txt')[1], 'robots')
        tree = ET.fromstring(get('/sitemap.xml')[1])
        for item in tree:
            loc = item.findtext(S+'loc')
            reply, data = get(urlsplit(loc).path)
            require(not reply.getheader('X-Robots-Tag') and not reply.getheader('Link'), f'{loc}: headers')
            require(reply.getheader('Content-Encoding') == 'gzip', f'{loc}: gzip')
            require(data.count(b'rel="canonical"') == 1 and
                    f'rel="canonical" href="{loc}"'.encode() in data, f'{loc}: canonical')
            require(b'<!--# include' not in data and b'[an error occurred' not in data, f'{loc}: SSI')
        print(f'nginx: {len(tree)} HTTPS pages, gzip, redirects, errors and SSI OK')
    finally:
        plain.close()
        https.close()


def run(work):
    nginx = shutil.which('nginx') or '/usr/sbin/nginx'
    cert, key = work/'test.crt', work/'test.key'
    subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1',
                    '-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1',
                    '-keyout',key,'-out',cert], check=True, stderr=subprocess.PIPE)
    source = ROOT/'deploy/nginx'
    default = read_json(DIST/'build-info.json')['defaultLanguage']
    host = '127.0.0.1'
    ports = set()
    while len(ports) < 3:
        ports.add(port())
    http_port, https_port, proxy_port = ports
    replacements = {
        '__DOMAIN__': 'tools.example.test', '__DEFAULT_LANGUAGE__': default,
        '__CERT__': str(cert), '__KEY__': str(key),
        'listen 80;': f'listen {host}:{http_port};', 'listen [::]:80;': '',
        'listen 443 ssl;': f'listen {host}:{https_port} ssl;', 'listen [::]:443 ssl;': '',
        '/opt/kelvorian/current/dist': json.dumps(str(DIST),ensure_ascii=False),
        '/etc/nginx/snippets/kelvorian-security.conf': str(work/'security.conf'),
        '/etc/nginx/snippets/kelvorian-proxy.conf': str(work/'proxy.conf'),
        '/var/log/nginx/kelvorian-error.log': str(work/'error.log'),
        '127.0.0.1:8081': f'{host}:{proxy_port}',
    }
    for name in ('security.conf','proxy.conf'):
        shutil.copyfile(source/name, work/name)
    template = (source/'kelvorian.conf.template').read_text('utf8')
    for old,new in replacements.items():
        require(old in template, 'Review nginx smoke fixture: '+old)
        template = template.replace(old,new)
    # No external services. Simulate an empty ad response for SSI requests.
    config = work/'nginx.conf'
    temporary = ''.join(f'{name}_temp_path {work}/{name}; '
                        for name in ('client_body','proxy','fastcgi','uwsgi','scgi'))
    user = 'user '+pwd.getpwuid(os.getuid()).pw_name+';' if os.getuid()==0 else ''
    config.write_text(f'''{user}
pid {work}/nginx.pid;
error_log {work}/error.log;
events {{}}
http {{
  access_log off;
  {temporary}
  include /etc/nginx/mime.types;
  server {{ listen {host}:{proxy_port}; location /_ads/ {{ return 200 ""; }} }}
  {template}
}}
''','utf8')
    (work/'logs').mkdir()
    args = [nginx,'-p',str(work)+'/', '-c',str(config)]
    subprocess.run([*args,'-t'],check=True)
    server = subprocess.Popen([*args,'-g','daemon off;'])
    try:
        for i in range(60):
            try:
                with socket.create_connection((host,http_port), timeout=.5):
                    break
            except OSError:
                if server.poll() is not None:
                    raise RuntimeError((work/'error.log').read_text())
                time.sleep(.05)
        verify(host,http_port,https_port,cert,default)
    finally:
        server.terminate()
        server.wait(timeout=10)


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='kelvorian-nginx-') as name:
        run(Path(name))
