import json
import sqlite3
from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from backend import main
from backend.services.analytics import Analytics, MOSCOW

UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'
ADDRESS = '203.0.113.42'

@pytest.fixture
def service(tmp_path):
    dist = tmp_path / 'dist'
    for path in ('ru', 'ru/qr', 'en/password', 'ru/404', 'admin'):
        (dist / path).mkdir(parents=True)
        (dist / path / 'index.html').write_text('<html>Test</html>')
    now = [10.0, 1796806800.0]
    instance = Analytics(tmp_path / 'data', dist, 'https://testserver', secret='test-analytics-secret', notify=True, clock=lambda: now[0], wall=lambda: now[1])
    return instance, now

def visit(service, *, session='a' * 32, path='/ru/', referrer='https://search.example/results?q=private', campaign=''):
    instance, now = service
    challenge = instance.challenge({'session': session, 'path': path, 'referrer': referrer, 'campaign': campaign}, ADDRESS, UA)
    assert challenge
    now[0] += 3.1; now[1] += 3.1
    assert instance.confirm({'token': challenge['token'], 'active': True}, ADDRESS, UA)
    return challenge

def test_http_requests_alone_do_not_count_and_bot_agents_are_excluded(service):
    instance, _ = service
    for agent in ('Googlebot/2.1', UA + ' Googlebot/2.1', UA + ' Bingbot/2.0', UA + ' YandexBot/3.0', UA.replace('Chrome/', 'HeadlessChrome/'), 'curl/8.0', 'python-requests/2.32', UA + ' TelegramBot'):
        assert instance.challenge({'path': '/ru/', 'session': 'a' * 32}, ADDRESS, agent) is None
    assert instance.challenge({'path': '/ru/', 'session': 'a' * 32, 'automated': True}, ADDRESS, UA) is None
    assert instance.summary()['visits'] == 0
    assert instance.pending_notifications() == []

def test_forged_early_inactive_cross_device_and_repeated_confirmation_do_not_count(service):
    instance, now = service
    challenge = instance.challenge({'path': '/ru/', 'session': 'a' * 32}, ADDRESS, UA)
    data = {'token': challenge['token'], 'active': True}
    assert not instance.confirm(data, ADDRESS, UA)
    now[0] += 3.1
    assert not instance.confirm({**data, 'active': False}, ADDRESS, UA)
    assert not instance.confirm(data, '203.0.113.99', UA)
    assert not instance.confirm(data, ADDRESS, UA + ' different')
    assert instance.confirm(data, ADDRESS, UA)
    assert not instance.confirm(data, ADDRESS, UA)
    assert instance.summary()['visits'] == instance.summary()['pageviews'] == 1
    assert len(instance.pending_notifications()) == 1

def test_navigation_is_one_visit_with_multiple_pageviews_and_one_notification(service):
    instance, _ = service
    visit(service)
    visit(service, path='/ru/qr/', referrer='https://testserver/ru/')
    data = instance.summary()
    assert data['visits'] == 1 and data['pageviews'] == 2
    assert data['sources'] == [{'source': 'search.example', 'visits': 1}]
    assert len(instance.pending_notifications()) == 1
    visit(service, session='b' * 32)
    assert instance.summary()['visits'] == 2
    assert len(instance.pending_notifications()) == 2

def test_new_visit_after_inactivity_and_stale_challenge_expiry(service):
    instance, now = service
    visit(service)
    now[0] += 1801; now[1] += 1801
    visit(service)
    assert instance.summary()['visits'] == 2
    challenge = instance.challenge({'path': '/ru/', 'session': 'b' * 32}, ADDRESS, UA)
    now[0] += 121
    assert not instance.confirm({'token': challenge['token'], 'active': True}, ADDRESS, UA)

def test_midnight_does_not_duplicate_a_continuing_visit_or_notification(service):
    instance, now = service
    now[1] = datetime(2026, 12, 9, 23, 59, 50, tzinfo=MOSCOW).timestamp()
    visit(service)
    now[0] += 20; now[1] += 20
    visit(service, path='/ru/qr/')
    assert instance.summary(7)['visits'] == 1
    assert instance.summary(7)['pageviews'] == 2
    assert len(instance.pending_notifications()) == 1

def test_private_paths_query_strings_and_unknown_pages_are_not_tracked(service):
    instance, _ = service
    for path in ('/admin/', '/api/ip', '/ru/?password=secret', '/ru/404/', '/ru/missing/', '/ru/../../admin/', '//other.example/'):
        assert instance.challenge({'path': path, 'session': 'a' * 32}, ADDRESS, UA) is None

def test_notification_switch_is_persistent_clears_queue_and_does_not_stop_analytics(service):
    instance, now = service
    visit(service)
    assert instance.notification_settings()['enabled']
    instance.notification_settings(False)
    assert instance.pending_notifications() == []
    visit(service, session='b' * 32)
    assert instance.summary()['visits'] == 2
    assert instance.pending_notifications() == []
    restored = Analytics(instance.directory, instance.dist, instance.origin, secret='test-analytics-secret', notify=True, clock=lambda: now[0], wall=lambda: now[1])
    assert restored.notification_settings() == {'enabled': False}
    restored.notification_settings(True)
    visit((restored, now), session='c' * 32)
    items = restored.pending_notifications()
    assert len(items) == 1
    restored.acknowledge(items[0]['id']); restored.acknowledge(items[0]['id'])
    assert restored.pending_notifications() == []

def test_statistics_store_no_raw_ip_agent_session_query_or_referrer_path(service):
    instance, _ = service
    visit(service)
    with sqlite3.connect(instance.file) as connection:
        text = json.dumps(list(connection.iterdump()))
    for secret in (ADDRESS, UA, 'a' * 32, 'results?q=private'): assert secret not in text
    assert 'search.example' in text

def test_analytics_api_requires_same_origin_and_private_statistics_require_login(service, monkeypatch):
    instance, now = service
    monkeypatch.setattr(main, 'analytics', instance)
    with TestClient(main.app, base_url='https://testserver') as client:
        payload = {'path': '/ru/', 'session': 'a' * 32}
        assert client.post('/api/analytics/challenge', json=payload).status_code == 403
        assert client.post('/api/analytics/challenge', json=payload, headers={'Origin': 'https://other.example'}).status_code == 403
        headers = {'Origin': 'https://testserver', 'User-Agent': UA, 'Sec-Fetch-Site': 'same-origin'}
        response = client.post('/api/analytics/challenge', json=payload, headers=headers)
        assert response.status_code == 200 and 'no-store' in response.headers['cache-control']
        now[0] += 3.1
        assert client.post('/api/analytics/confirm', json={'token': response.json()['token'], 'active': True}, headers=headers).json()['accepted']
        assert client.get('/api/admin/analytics').status_code == 401
        assert client.get('/api/internal/telegram/analytics').status_code == 404

def test_tool_statistics_require_confirmed_matching_page_and_deduplicate(service):
    instance, _ = service
    qr = visit(service, path='/ru/qr/')
    other = visit(service, path='/en/password/')
    data = {'token': qr['token'], 'event': 'success', 'tool': 'qr', 'id': '1' * 32}
    assert not instance.tool_event({**data, 'tool': 'password'}, ADDRESS, UA)
    assert not instance.tool_event({**data, 'input': 'private'}, ADDRESS, UA)
    assert instance.tool_event(data, ADDRESS, UA)
    assert not instance.tool_event(data, ADDRESS, UA)
    assert instance.tool_event({**data, 'token': other['token'], 'tool': 'password', 'id': '2' * 32}, ADDRESS, UA)
    statistics = instance.summary()
    assert statistics['visits'] == 1
    assert statistics['combinations'][0]['tools'] == ['password', 'qr']
    notification = instance.pending_notifications()[0]
    assert notification['browser'] == 'Chrome 131'
    assert 'Windows' in notification['device']
    assert len(notification['tools']) == 2
