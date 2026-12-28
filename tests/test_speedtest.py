import pytest
from fastapi.testclient import TestClient

from backend import main
from backend.security.limits import RateLimiter
from backend.services import speedtest

HEADERS = {'X-Kelvorian-Test': '1', 'Content-Type': 'application/octet-stream'}
BASE = '/api/speedtest/'


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(speedtest, 'budgets', {key: RateLimiter(3) for key in speedtest.budgets})
    monkeypatch.setattr(main, 'limiter', RateLimiter(1))
    with TestClient(main.app, headers=HEADERS) as instance:
        yield instance


def test_transfer_sizes_and_cache_headers(client):
    assert client.get(BASE + 'ping').status_code == 204
    for size in (1, len(speedtest.BLOCK) + 1, speedtest.MAX_BYTES):
        response = client.get(BASE + 'download', params={'size': size})
        assert response.status_code == 200 and len(response.content) == size
        assert int(response.headers['content-length']) == size
        assert 'no-store' in response.headers['cache-control']
        assert 'no-transform' in response.headers['cache-control']
        assert 'content-encoding' not in response.headers
        posted = client.post(BASE + 'upload', content=response.content)
        assert posted.json() == {'bytes': size}
        assert 'no-store' in posted.headers['cache-control']


def test_invalid_blocks_and_cross_site_probes(client):
    for size in (0, speedtest.MAX_BYTES + 1):
        assert client.get(BASE + 'download', params={'size': size}).status_code == 400
    assert client.post(BASE + 'upload', content=b'').status_code == 400
    assert client.post(BASE + 'upload', content=b'x' * (speedtest.MAX_BYTES + 1)).status_code == 413
    assert client.post(BASE + 'upload', content=b'x', headers={'Content-Type': 'text/plain'}).status_code == 415
    assert client.get(BASE + 'ping', headers={'Sec-Fetch-Site': 'cross-site'}).status_code >= 400
    assert client.get(BASE + 'ping', headers={'X-Kelvorian-Test': ''}).status_code >= 400


def test_probe_limits_are_independent(client):
    for _ in range(3):
        assert client.get(BASE + 'ping').status_code == 204
    response = client.get(BASE + 'ping')
    assert response.status_code == 429
    assert response.headers['retry-after'] == '60'
    assert client.get(BASE + 'download?size=64').status_code == 200
    assert client.get('/api/health').status_code == 200
