import json
import re
from html.parser import HTMLParser
from pathlib import Path
import xml.etree.ElementTree as ET

ROOT=Path(__file__).resolve().parents[1]
DIST=ROOT/'dist'
LANGS=['en','ru','de','es','fr','pt','tr','pl','id','hi','it']

class Page(HTMLParser):
    def __init__(self): super().__init__();self.tags=[]
    def handle_starttag(self,tag,attrs): self.tags.append((tag,dict(attrs)))

def test_all_locales_are_complete():
    locales=[json.loads((ROOT/'frontend'/'locales'/f'{lang}.json').read_text('utf8')) for lang in LANGS]
    assert all(set(locale)==set(locales[0]) for locale in locales)
    assert all(isinstance(v,str) and v.strip() for locale in locales for v in locale.values())

def test_every_page_has_static_content_metadata_and_existing_local_links():
    for lang in LANGS:
        titles=set()
        for file in (DIST/lang).rglob('index.html'):
            source=file.read_text('utf8');page=Page();page.feed(source)
            assert source.startswith('<!doctype html>')
            assert f'<html lang="{lang}"' in source
            assert len([tag for tag,attrs in page.tags if tag=='h1'])==1
            title=re.search(r'<title>(.*?)</title>',source).group(1)
            assert title not in titles,(file,title)
            titles.add(title)
            assert len([attrs for tag,attrs in page.tags if tag=='link' and attrs.get('rel')=='canonical'])==1
            assert len([attrs for tag,attrs in page.tags if tag=='link' and attrs.get('hreflang')])==len(LANGS)+1
            assert any(attrs.get('name')=='description' and attrs.get('content') for tag,attrs in page.tags if tag=='meta')
            for tag,attrs in page.tags:
                for key in ('href','src'):
                    value=attrs.get(key,'').split('#')[0]
                    if not value.startswith('/') or value.startswith('//'):continue
                    target=DIST/value.lstrip('/')
                    assert target.exists(),(file,value)
            assert 'googletagmanager' not in source and 'wtpn' not in source.lower()

def test_sitemap_and_hreflang():
    tree=ET.parse(DIST/'sitemap.xml');ns={'s':'http://www.sitemaps.org/schemas/sitemap/0.9','x':'http://www.w3.org/1999/xhtml'}
    urls=tree.findall('s:url',ns)
    expected=(len(json.loads((DIST / "catalog.json").read_text("utf-8"))["tools"])+4)*len(LANGS)
    assert len(urls)==expected
    assert len({url.find('s:loc',ns).text for url in urls})==expected
    for url in urls:
        assert len(url.findall('x:link',ns))==len(LANGS)+1
        assert {link.attrib['hreflang'] for link in url.findall('x:link',ns)}==set(LANGS+['x-default'])

def test_pwa_caches_only_public_resources():
    manifest=json.loads((DIST/'manifest.webmanifest').read_text('utf8'))
    assert manifest['display']=='standalone'
    assert len(manifest['icons'])==2
    sw=(DIST/'sw.js').read_text('utf8')
    assert '__VERSION__' not in sw and '__PRECACHE__' not in sw
    assert 'password' in sw and 'json' in sw
