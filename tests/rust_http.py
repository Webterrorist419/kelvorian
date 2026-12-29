"""Black-box checks against the Rust API, with an isolated data directory."""
import base64
import hashlib
import http.client
import json
import os
import secrets
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
from pathlib import Path


def check(binary, directory):
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    pw, key = secrets.token_hex(16), secrets.token_hex(32)
    salt = os.urandom(24)
    digest = hashlib.pbkdf2_hmac('sha256', pw.encode(), salt, 600000)
    password = 'pbkdf2_sha256$600000$' + '$'.join(base64.b64encode(x).decode() for x in (salt, digest))
    origin = 'https://tools.example'
    env = dict(os.environ, KELVORIAN_DATA_DIR=directory, KELVORIAN_PORT=str(port),
               ADMIN_USERNAME='admin', ADMIN_PASSWORD_HASH=password, ADMIN_COOKIE_SECURE='1',
               PUBLIC_ORIGIN=origin, TRUSTED_PROXIES='127.0.0.1/32', API_RATE_LIMIT='200',
               TELEGRAM_BOT_TOKEN='placeholder', TELEGRAM_INTERNAL_KEY=key, TELEGRAM_ADMIN_ID='1')

    def request(path, method='GET', data=None, headers=None, status=200):
        conn = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
        body = json.dumps(data).encode() if isinstance(data, dict) else data
        conn.request(method, path, body=body, headers=headers or {})
        r = conn.getresponse()
        raw = r.read()
        conn.close()
        assert r.status == status, (path, status, r.status, raw[:90])
        if path.startswith('/api/'):
            assert 'no-store' in r.getheader('cache-control')
        return (json.loads(raw) if 'application/json' in r.getheader('content-type', '') else raw), r
    with subprocess.Popen([binary], env=env) as process:
        try:
            for _ in range(60):
                try:
                    assert request('/api/health')[0]['status'] == 'ok'
                    break
                except ConnectionRefusedError:
                    time.sleep(.1)
            assert request('/api/ip', headers={'X-Forwarded-For': '10.0.0.1, 2001:db8::1'})[0]['version'] == 6
            request('/api/ssl?domain=localhost', status=400)
            request('/api/dns?domain=example.org&type=ANY', status=400)
            request('/admin/', status=303)
            request('/api/admin/ads', status=401)
            request('/api/admin/login', 'POST', {}, {'Origin':'https://other.example'}, 403)
            a, r = request('/api/admin/login', 'POST', {'username':'admin','password':pw}, {'Origin':origin})
            cookie = r.getheader('set-cookie')
            assert all(x in cookie for x in ['Secure','HttpOnly','SameSite=Strict','__Host-'])
            admin = {'Cookie':cookie.split(';')[0]}
            assert request('/api/admin/session',headers=admin)[0] == a
            request('/api/admin/ads','PUT',{},admin,403)
            admin['X-CSRF-Token'] = a['csrf']
            api = '/api/internal/telegram/'
            bot = {'X-Kelvorian-Bot-Key':key}
            request(api+'ads',status=404)
            config = request(api+'ads',headers=bot)[0]
            png = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')
            image = request(api+'upload','POST',png,{**bot,'Content-Type':'image/png'})[0]
            assert request(image['url'])[0].startswith(b'RIFF')
            config.update(enabled=True,ads=[dict(id='a'*32,title='<tag>',url='https://example.com',position='header',image=image['url'])])
            saved = request('/api/admin/ads','PUT',config,admin)[0]
            assert saved['revision']==1 and saved['ads'][0]['imageWidth']==1
            request(api+'ads','PUT',config,bot,409)
            assert b'&lt;tag&gt;' in request('/_ads/ru/header/')[0]
            request('/api/admin/logout','POST',{},admin)
            request('/api/admin/session',headers=admin,status=401)
            probes = {'X-Kelvorian-Test':'1'}
            request('/api/speedtest/ping',status=429)
            request('/api/speedtest/ping',headers=probes,status=204)
            assert len(request('/api/speedtest/download?size=305765',headers=probes)[0])==305765
            assert request('/api/speedtest/upload','POST',b'abc',{**probes,'Content-Type':'application/octet-stream'})[0]['bytes']==3
            folder = '/api/analytics/'
            ua = {'User-Agent':'Mozilla/5.0 (X11; Linux) Chrome/133.0','Origin':origin}
            view = {'path':'/ru/xray-config/','session':secrets.token_urlsafe(24)}
            request(folder+'challenge','POST',view,{**ua,'User-Agent':ua['User-Agent']+' Googlebot'},204)
            challenge = request(folder+'challenge','POST',view,ua)[0]
            active = {'token':challenge['token'],'active':True}
            assert not request(folder+'confirm','POST',active,ua)[0]['accepted']
            time.sleep(3.1)
            assert request(folder+'confirm','POST',active,ua)[0]['accepted']
            assert not request(folder+'confirm','POST',active,ua)[0]['accepted']
            event = dict(token=active['token'],event='success',id='e'*32,tool='xray-config')
            assert request(folder+'event','POST',event,ua)[0]['accepted']
            assert not request(folder+'event','POST',event,ua)[0]['accepted']
            stats = request(api+'analytics?days=7',headers=bot)[0]
            assert stats['visits']==stats['pageviews']==stats['tools'][0]['uses']==1
            assert stats['combinations'][0]['names']==request(api+'notifications',headers=bot)[0]['items'][0]['tools']
            request(api+'notifications/settings','PUT',{'enabled':False},bot)
            assert not request(api+'notifications',headers=bot)[0]['items']
            with sqlite3.connect(Path(directory)/'analytics.sqlite3') as db:
                assert db.execute('SELECT COUNT(*) FROM notifications').fetchone()==(0,)
            print('Rust HTTP checks passed')
        finally:
            process.terminate()


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as temp:
        check(sys.argv[1],temp)
