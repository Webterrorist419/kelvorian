import io

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend import main
from backend.security.admin import AdminAuth
from backend.security.limits import RateLimiter
from backend.security.passwords import hash_password, verify_password
from backend.services.advertising import AdStore

PASSWORD = 'Kelvorian-test-password-2026'
PASSWORD_HASH = hash_password(PASSWORD)

@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv('ADMIN_USERNAME', 'admin')
    monkeypatch.setenv('ADMIN_PASSWORD_HASH', PASSWORD_HASH)
    monkeypatch.setenv('PUBLIC_ORIGIN', 'https://testserver')
    monkeypatch.setenv('ADMIN_COOKIE_SECURE', '1')
    monkeypatch.setattr(main, 'admin_auth', AdminAuth())
    monkeypatch.setattr(main, 'ad_store', AdStore(tmp_path))
    monkeypatch.setattr(main, 'limiter', RateLimiter(1000, 60))
    with TestClient(main.app, base_url='https://testserver', follow_redirects=False) as instance: yield instance

def login(client):
    response = client.post('/api/admin/login', json={'username': 'admin', 'password': PASSWORD}, headers={'Origin': 'https://testserver'})
    assert response.status_code == 200
    return {'X-CSRF-Token': response.json()['csrf'], 'Origin': 'https://testserver'}

def creative(**values):
    return {'id': 'a' * 32, 'title': 'Ваш баннер', 'text': 'Золотая реклама', 'url': 'https://example.com/offer', 'image': '', 'position': 'header', 'enabled': True, **values}

def config(**values): return {'revision': 0, 'enabled': True, 'ads': [creative()], **values}

def test_private_pages_and_apis_cannot_be_read_without_login(client):
    for path in ('/api/admin/session', '/api/admin/ads'):
        response = client.get(path)
        assert response.status_code == 401
        assert 'no-store' in response.headers['cache-control']
    for path in ('/admin/', '/admin/index.html', '/admin//index.html'):
        response = client.get(path)
        assert response.status_code == 303
        assert 'no-store' in response.headers['cache-control']
        assert 'noindex' in response.headers['x-robots-tag']
    assert client.put('/api/admin/ads', json=config()).status_code == 401
    assert client.post('/api/admin/upload', content=b'not-an-image').status_code == 401
    assert client.get('/admin/login/').status_code == 200

def test_login_uses_secure_cookie_and_logout_invalidates_session(client):
    response = client.post('/api/admin/login', json={'username': 'admin', 'password': PASSWORD})
    cookie = response.headers['set-cookie']
    for part in ('__Host-kelvorian_admin=', 'HttpOnly', 'Secure', 'SameSite=strict', 'Path=/'): assert part in cookie
    assert 'password' not in response.json()
    assert client.get('/admin/').status_code == 200
    assert "frame-ancestors 'none'" in client.get('/admin/').headers['content-security-policy']
    assert client.post('/api/admin/logout', headers={'X-CSRF-Token': response.json()['csrf']}).status_code == 200
    assert client.get('/api/admin/session').status_code == 401

def test_wrong_login_and_bruteforce_are_rejected(client):
    for _ in range(5):
        response = client.post('/api/admin/login', json={'username': 'admin', 'password': 'incorrect'})
        assert response.status_code == 401
    assert client.post('/api/admin/login', json={'username': 'admin', 'password': PASSWORD}).status_code == 429

def test_cookie_alone_cannot_modify_ads_and_cross_origin_is_rejected(client):
    headers = login(client)
    assert client.put('/api/admin/ads', json=config()).status_code == 403
    assert client.put('/api/admin/ads', json=config(), headers={**headers, 'Origin': 'https://foreign.example'}).status_code == 403
    assert client.post('/api/admin/login', json={'username': 'admin', 'password': PASSWORD}, headers={'Origin': 'https://foreign.example'}).status_code == 403
    assert main.ad_store.read()['ads'] == []

def test_ads_save_render_edit_toggle_delete_and_survive_new_store(client):
    headers = login(client)
    assert 'Ваш баннер' not in client.get('/ru/').text
    response = client.put('/api/admin/ads', json=config(), headers=headers)
    assert response.status_code == 200
    assert response.json()['revision'] == 1
    markup = client.get('/ru/').text
    assert 'Ваш баннер' in markup and 'Золотая реклама' in markup
    assert 'rel="sponsored noopener noreferrer"' in markup
    assert '<!--# include' not in markup
    assert AdStore(main.ad_store.directory).read() == response.json()
    changed = response.json()
    changed['ads'][0]['title'] = 'Новое предложение'
    changed['ads'][0]['position'] = 'results'
    assert client.put('/api/admin/ads', json=changed, headers=headers).status_code == 200
    assert 'Новое предложение' not in client.get('/ru/').text
    assert 'Новое предложение' in client.get('/ru/qr/').text
    changed['revision'] += 1
    changed['enabled'] = False
    assert client.put('/api/admin/ads', json=changed, headers=headers).status_code == 200
    assert 'Новое предложение' not in client.get('/ru/qr/').text
    changed['revision'] += 1
    changed['ads'] = []
    assert client.put('/api/admin/ads', json=changed, headers=headers).json()['ads'] == []

def test_concurrent_edit_does_not_overwrite_newer_config(client):
    headers = login(client)
    assert client.put('/api/admin/ads', json=config(), headers=headers).status_code == 200
    assert client.put('/api/admin/ads', json=config(enabled=False), headers=headers).status_code == 409
    assert main.ad_store.read()['enabled'] is True

def test_ad_text_is_escaped_and_unsafe_urls_are_rejected(client):
    headers = login(client)
    for url in ('javascript:alert(1)', 'data:text/html,test', 'https://a@example.com', 'http://example.com', 'https://example.com:8080', 'https://example.com\\evil'):
        assert client.put('/api/admin/ads', json=config(ads=[creative(url=url)]), headers=headers).status_code == 400
    assert client.put('/api/admin/ads', json=config(ads=[creative(title='<script>alert(1)</script>', text='<img src=x onerror=alert(1)>')]), headers=headers).status_code == 200
    html = client.get('/_ads/ru/header/').text
    assert '<script>' not in html and 'onerror=' in html and '&lt;img' in html

def png():
    output = io.BytesIO()
    Image.new('RGB', (40, 20), '#c99f48').save(output, 'PNG')
    return output.getvalue()

def test_banner_is_validated_reencoded_and_served_by_safe_path(client):
    headers = login(client)
    response = client.post('/api/admin/upload', content=png(), headers={**headers, 'Content-Type': 'image/png'})
    assert response.status_code == 200
    image = response.json()
    assert image['width'] == 40 and image['height'] == 20
    public = client.get(image['url'])
    assert public.headers['content-type'] == 'image/webp'
    assert Image.open(io.BytesIO(public.content)).format == 'WEBP'
    assert client.put('/api/admin/ads', json=config(ads=[creative(image=image['url'])]), headers=headers).status_code == 200
    assert image['url'] in client.get('/ru/').text
    assert client.get('/media/ads/not-a-banner.webp').status_code == 404
    assert client.post('/api/admin/upload', content=b'<svg onload="alert(1)"/>', headers={**headers, 'Content-Type': 'image/png'}).status_code == 400
    assert client.post('/api/admin/upload', content=b'<svg/>', headers={**headers, 'Content-Type': 'image/svg+xml'}).status_code == 400
    assert client.post('/api/admin/upload', content=b'x' * (8 * 1024 * 1024 + 1), headers={**headers, 'Content-Type': 'image/png'}).status_code == 413

def test_nonexistent_or_foreign_banner_is_rejected(client):
    headers = login(client)
    for image in ('https://external.example/banner.png', '/media/ads/' + 'b' * 32 + '.webp', '/media/ads/../../.env'):
        assert client.put('/api/admin/ads', json=config(ads=[creative(image=image)]), headers=headers).status_code == 400

def test_unconfigured_login_has_no_default_password(client, monkeypatch):
    monkeypatch.setattr(main.admin_auth, 'password_hash', '')
    assert client.post('/api/admin/login', json={'username': 'admin', 'password': PASSWORD}).status_code == 503

def test_expired_session_is_rejected(client, monkeypatch):
    login(client)
    session = next(iter(main.admin_auth.sessions.values()))
    session.used -= 1801
    assert client.get('/api/admin/session').status_code == 401

def test_password_hash_is_salted_and_malformed_hashes_fail_closed():
    assert verify_password(PASSWORD, PASSWORD_HASH)
    assert not verify_password('wrong', PASSWORD_HASH)
    assert hash_password(PASSWORD) != PASSWORD_HASH
    for encoded in ('', 'bad', 'pbkdf2_sha256$1$a$b', 'pbkdf2_sha256$600000$???$???'):
        assert not verify_password(PASSWORD, encoded)
