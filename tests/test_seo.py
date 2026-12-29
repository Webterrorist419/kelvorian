from collections import Counter
from urllib.parse import urlsplit
from xml.etree import ElementTree as ET

import pytest
from fastapi.testclient import TestClient

from backend.main import app
from scripts.seo_audit import (DIST, ROOT, S, Document, check_alternates, check_canonical,
                               path_for, read_json)

BUILD = read_json(DIST / 'build-info.json')
ORIGIN = BUILD['origin']
DEFAULT = BUILD['defaultLanguage']
LANGS = BUILD['languages']


def test_text_input_does_not_shadow_readonly_result():
    for tool in ('csv-to-json','json-to-csv','csv-editor','markdown','sql-formatter','css-formatter',
                 'js-formatter','yaml-to-json','email-headers','certificate-decoder'):
        doc = Document((DIST / 'en' / tool / 'index.html').read_text('utf8'))
        fields = {a['id']: a for a in doc.tags['textarea']}
        assert fields['extra-input-text']['name'] == 'text'
        assert 'readonly' in fields['extra-text']


@pytest.mark.parametrize('bad', [
    [], [ORIGIN+'/'], [ORIGIN+'/en/ip/'], [ORIGIN+'/ru/ip/'] * 2,
    ['/ru/ip/'], [ORIGIN+'/ru/ip'], [ORIGIN+'/ru/404/'],
    [ORIGIN+'/ru/ip/?utm_source=test'],
])
def test_canonical_rejects_missing_foreign_duplicate_or_noncanonical_urls(bad):
    with pytest.raises(ValueError, match='canonical'):
        check_canonical(bad, ORIGIN+'/ru/ip/')


@pytest.mark.parametrize('fault', ['missing-self', 'duplicate', 'root', 'wrong-tool', 'default'])
def test_hreflang_rejects_nonreciprocal_or_incomplete_group(fault):
    expected = {lang: ORIGIN+f'/{lang}/ip/' for lang in LANGS}
    expected['x-default'] = expected[DEFAULT]
    actual = expected.copy()
    if fault == 'missing-self':
        del actual['tr']
    elif fault == 'root':
        actual['ru'] = ORIGIN+'/'
    elif fault == 'wrong-tool':
        actual['en'] = ORIGIN+'/en/speedtest/'
    elif fault == 'default':
        actual['x-default'] = ORIGIN+'/'
    pairs = list(actual.items())
    if fault == 'duplicate':
        pairs.append(pairs[0])
    with pytest.raises(ValueError, match='hreflang'):
        check_alternates(pairs, expected, expected['tr'])


def test_default_language_only_affects_home_route():
    assert path_for('pt', 'home', 'pt') == '/'
    assert path_for('en', 'home', 'pt') == '/en/'
    assert path_for('pt', 'ip', 'pt') == '/pt/ip/'


def test_http_routes_are_crawlable_without_redirects_or_javascript():
    tree = ET.parse(DIST / 'sitemap.xml').getroot()
    counts = Counter()
    with TestClient(app, base_url=ORIGIN, follow_redirects=False) as client:
        for path in ('/robots.txt', '/sitemap.xml'):
            assert client.get(path).status_code == 200
        for row in tree:
            url = row.findtext(S+'loc')
            response = client.get(url)
            assert response.status_code == 200, url
            assert 'x-robots-tag' not in response.headers and 'link' not in response.headers, url
            assert f'rel="canonical" href="{url}"' in response.text
            path = urlsplit(url).path
            lang = DEFAULT if path == '/' else path.split('/')[1]
            assert f'<html lang="{lang}"' in response.text
            counts[lang] += 1
        assert counts == {lang: BUILD['tools']+4 for lang in LANGS}


def test_redirects_errors_and_non_indexable_endpoints():
    with TestClient(app, base_url=ORIGIN, follow_redirects=False) as client:
        for alias in ('/index.html', '/'+DEFAULT, f'/{DEFAULT}/', f'/{DEFAULT}/index.html'):
            r = client.get(alias+'?ref=2')
            assert r.status_code == 301 and r.headers['location'] == '/?ref=2'
        for lang in LANGS:
            path = f'/{lang}/speedtest/'
            r = client.get(path+'index.html?ref=2')
            assert r.status_code == 301 and r.headers['location'] == path+'?ref=2'
            for error in ('missing-page/', '404', '404/', '404/index.html'):
                r = client.get(f'/{lang}/'+error)
                assert r.status_code == 404 and 'noindex' in r.headers['x-robots-tag']
                doc = Document(r.text)
                assert not doc.links('canonical') and not doc.links('alternate')
        assert client.get('/404.html').status_code == 404
        for path in ('/api/health', '/admin/login/'):
            assert 'noindex' in client.get(path).headers['x-robots-tag']


def test_speedtest_nginx_and_client_do_not_prefetch_measurement_traffic():
    template = (ROOT / 'deploy/nginx/kelvorian.conf.template').read_text('utf8')
    location = template.split('location ^~ /api/speedtest/ {')[1].split('}')[0]
    assert 'gzip off;' in location and 'proxy_request_buffering off;' in location
    proxy = (ROOT / 'deploy/nginx/proxy.conf').read_text('utf8')
    assert 'proxy_cache off;' in proxy and 'proxy_buffering off;' in proxy
    for lang in LANGS:
        html = (DIST / lang / 'speedtest/index.html').read_text('utf8')
        assert '/api/speedtest/' not in html
        assert 'id="speed-stop" hidden' in html
    assert '/api/speedtest/' not in (DIST / 'sw.js').read_text('utf8')


def test_keywords_have_a_group_per_published_url():
    for lang in LANGS:
        pages = read_json(ROOT / f'scripts/seo/{lang}.json')['pages']
        assert set(pages) == {'home','about','privacy','terms',*(t['id'] for t in read_json(DIST/'catalog.json')['tools'])}
        for row in pages.values():
            assert len(set(q.casefold() for q in row['queries'])) >= 2
