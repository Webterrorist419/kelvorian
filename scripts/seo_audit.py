"""Audit generated pages without JavaScript, network requests or a running server."""
import argparse
from collections import Counter, defaultdict
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
from urllib.parse import urljoin, urlsplit
from urllib.robotparser import RobotFileParser
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / 'dist'
S = '{http://www.sitemaps.org/schemas/sitemap/0.9}'
X = '{http://www.w3.org/1999/xhtml}'


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_json(file):
    return json.loads(file.read_text('utf8'))


def path_for(lang, page, default):
    if page == 'home':
        return '/' if lang == default else f'/{lang}/'
    return f'/{lang}/{page}/'


def check_canonical(values, url):
    require(url.startswith('https://') and values == [url], f'{url}: canonical {values}')


def check_alternates(pairs, expected, url):
    require(len(pairs) == len(expected) and dict(pairs) == expected,
            f'{url}: wrong, missing or duplicate hreflang, expected {expected}, got {pairs}')


class Document(HTMLParser):
    def __init__(self, source):
        super().__init__()
        self.tags = defaultdict(list)
        self.text = defaultdict(list)
        self.capture = None
        self.ids = set()
        self.headings = []
        self.feed(source)
        self.close()

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        self.tags[tag].append(a)
        if 'id' in a:
            require(a['id'] not in self.ids, f"duplicate HTML id: {a['id']}")
            self.ids.add(a['id'])
        if tag in ('title', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'summary'):
            if tag[0] == 'h':
                self.headings.append(int(tag[1]))
            self.capture = tag
        if tag == 'script' and a.get('type') == 'application/ld+json':
            self.capture = 'script'
        if self.capture == tag:
            self.text[tag].append('')

    def handle_endtag(self, tag):
        if tag == self.capture:
            self.capture = None

    def handle_data(self, data):
        if self.capture:
            self.text[self.capture][-1] += data

    def single(self, key, url):
        values = self.text[key]
        require(len(values) == 1 and values[0].strip(), f'{url}: missing or duplicate {key}')
        return ' '.join(values[0].split())

    def meta(self, key):
        return [a.get('content', '').strip() for a in self.tags['meta']
                if (a.get('name') or a.get('property') or '').lower() == key]

    def links(self, rel):
        return [a for a in self.tags['link'] if rel in a.get('rel', '').lower().split()]


def check_schema(doc, url, lang, home, title, description, h1, tool):
    obj = json.loads(doc.single('script', url))
    require(obj['@context'] == 'https://schema.org', f'{url}: JSON-LD context')
    graph = {node['@type']: node for node in obj['@graph']}
    required = {'WebSite', 'WebPage'}
    if url != home:
        required.add('BreadcrumbList')
    if tool:
        required.add('WebApplication')
    require(set(graph) == required and len(obj['@graph']) == len(required), f'{url}: JSON-LD nodes')
    for key in required - {'BreadcrumbList'}:
        node = graph[key]
        expected = home if key == 'WebSite' else url
        name = {'WebSite': 'Kelvorian', 'WebPage': title, 'WebApplication': h1}[key]
        require(node['url'] == expected and node['inLanguage'] == lang and node['name'] == name,
                f'{url}: JSON-LD {key} mismatch')
        if key != 'WebSite':
            require(node['description'] == description, f'{url}: JSON-LD description')
    page = graph['WebPage']
    require(page['isPartOf']['@id'] == graph['WebSite']['@id'], f'{url}: site reference')
    if url != home:
        crumbs = graph['BreadcrumbList']
        require(page['breadcrumb']['@id'] == crumbs['@id'], f'{url}: breadcrumb reference')
        items = crumbs['itemListElement']
        require([(v['position'], v['item']) for v in items] == [(1, home), (2, url)] and
                all(v['@type'] == 'ListItem' and v['name'] for v in items) and items[-1]['name'] == h1,
                f'{url}: breadcrumbs')
    if tool:
        app = graph['WebApplication']
        require(page['mainEntity']['@id'] == app['@id'] and app['isAccessibleForFree'] is True
                and app['offers']['price'] == '0', f'{url}: application reference or price')


def table(rows):
    def escape(value):
        return value.replace('|', r'\|').replace('<', '&lt;').replace('>', '&gt;').replace('\n', ' ')
    intro = """# Поисковые запросы Kelvorian

Срез индексируемых URL из сборки. Запросы описывают задачу пользователя, без оценок частотности.
У каждой группы один адрес на язык. Дополнительные варианты не выводятся в метатеги.
Обновление после сборки — `npm run seo:keywords`.

| URL | Язык | Основной запрос | Дополнительные запросы | Title | Description | H1 |
|---|---|---|---|---|---|---|
"""
    return intro + ''.join('| ' + ' | '.join(map(escape, row)) + ' |\n' for row in rows)


def audit(dist=DIST):
    build = read_json(dist / 'build-info.json')
    catalog = read_json(dist / 'catalog.json')
    origin, default = build['origin'], build['defaultLanguage']
    langs = list(catalog['languages'])
    tools = [t['id'] for t in catalog['tools']]
    pages = ['home', *tools, 'about', 'privacy', 'terms']
    require(langs == build['languages'] and default in langs and len(tools) == build['tools'],
            'catalog and build-info disagree')
    expected = {origin + path_for(lang, page, default): (lang, page)
                for page in pages for lang in langs}
    require(len(expected) == len(langs) * len(pages), 'duplicate catalogue paths')
    tree = ET.parse(dist / 'sitemap.xml').getroot()
    require(tree.tag == S+'urlset' and len(tree) == len(expected), 'sitemap size/namespace')
    sitemap = {}
    for entry in tree:
        require(entry.tag == S+'url' and len(entry.findall(S+'loc')) == 1, 'sitemap entry')
        url = entry.findtext(S+'loc')
        require(url in expected and url not in sitemap, f'unexpected or duplicate URL {url}')
        sitemap[url] = [(a.get('hreflang'), a.get('href')) for a in entry.findall(X+'link')
                        if a.get('rel') == 'alternate']
    robots = RobotFileParser()
    lines = (dist / 'robots.txt').read_text('utf8').splitlines()
    robots.parse(lines)
    require(robots.site_maps() == [origin + '/sitemap.xml'], 'robots.txt Sitemap')
    require(all(not robots.can_fetch('*', origin + path) for path in ('/api/', '/admin/', '/_ads/')),
            'private paths in robots.txt')
    copy = {lang: read_json(ROOT / 'scripts/seo' / (lang + '.json'))['pages'] for lang in langs}
    warnings, seen, ids, fragments = Counter(), {}, {}, []
    rows = []
    for url, (lang, page) in expected.items():
        path = urlsplit(url).path
        home = origin + path_for(lang, 'home', default)
        src = (dist / path[1:] / 'index.html').read_text('utf8')
        doc = Document(src)
        ids[url] = doc.ids
        require([a.get('lang') for a in doc.tags['html']] == [lang], f'{url}: HTML lang')
        require([a.get('data-page') for a in doc.tags['body']] == [page], f'{url}: wrong template')
        require(all(robots.can_fetch(bot, url) for bot in ('Googlebot', 'bingbot', 'YandexBot')),
                f'{url}: blocked by robots')
        for bot in ('robots', 'googlebot', 'bingbot', 'yandex', 'yandexbot'):
            require(not re.search(r'\b(noindex|none|nofollow)\b', ' '.join(doc.meta(bot)), re.I),
                    f'{url}: {bot} indexing blocked')
        require(not any(a.get('http-equiv', '').lower() == 'refresh' for a in doc.tags['meta']),
                f'{url}: meta refresh')
        check_canonical([a.get('href') for a in doc.links('canonical')], url)
        group = {code: origin + path_for(code, page, default) for code in langs}
        group['x-default'] = group[default]
        check_alternates(sitemap[url], group, url)
        check_alternates([(a.get('hreflang'), a.get('href')) for a in doc.links('alternate')], group, url)
        title, h1 = doc.single('title', url), doc.single('h1', url)
        descriptions = doc.meta('description')
        require(len(descriptions) == 1 and descriptions[0] and 'Kelvorian' in title, f'{url}: metadata')
        description = descriptions[0]
        for kind, value, low, high in [('Title', title, 45, 65), ('Description', description, 120, 165)]:
            key = (kind, ' '.join(value.casefold().split()))
            require(key not in seen, f'{url}: duplicate {kind} of {seen.get(key)}')
            seen[key] = url
            if len(value) < low or len(value) > high:
                warnings[f'{kind} outside {low}–{high}'] += 1
        require(doc.meta('og:url') == [url] and doc.meta('og:title') == [title] and
                doc.meta('og:description') == [description] and
                re.fullmatch(lang + '_[A-Z]{2}', ''.join(doc.meta('og:locale'))), f'{url}: Open Graph')
        require(not doc.meta('keywords'), f'{url}: keywords')
        if any(b > a+1 for a,b in zip(doc.headings, doc.headings[1:])):
            warnings['heading level skipped'] += 1
        tool = page in tools
        check_schema(doc, url, lang, home, title, description, h1, tool)
        editorial = copy[lang][page]
        if tool:
            require(h1 == editorial['h1'] and doc.text['h2'] and doc.text['h3'] and
                    doc.text['summary'] and 'class="tool-information"' in src and
                    'class="tool-workspace' in src, f'{url}: missing tool or supporting information')
            if lang != 'en':
                for key in ('description','guide','example','faq'):
                    if key in editorial:
                        require(editorial[key] != copy['en'][page][key], f'{url}: English fallback {key}')
        cards = []
        for tag, attr in [('a','href'), ('script','src'), ('link','href'), ('img','src')]:
            for element in doc.tags[tag]:
                if attr not in element or 'hreflang' in element or element.get('rel')=='canonical':
                    continue
                target, _, fragment = urljoin(url, element[attr]).partition('#')
                if not target.startswith(origin + '/'):
                    continue
                if tag == 'a':
                    require(target in expected and expected[target][0] == lang, f'{url}: broken or wrong locale {target}')
                    if fragment:
                        fragments.append((url,target,fragment))
                    if 'data-tool' in element:
                        cards.append(expected[target][1])
                else:
                    asset = urlsplit(target).path.lstrip('/')
                    require((dist/asset).is_file() and robots.can_fetch('*', target), f'{url}: asset {asset}')
        if tool:
            require(len(cards) == len(set(cards)) == 3 and page not in cards and set(cards) <= set(tools),
                    f'{url}: invalid related tools')
        if page == 'home':
            require(set(cards) == set(tools), f'{url}: missing catalogue links')
        queries = editorial['queries']
        primary = h1 if tool else queries[0]
        variants = [q for q in queries if q.casefold() != primary.casefold()]
        rows.append((url, lang, primary, ', '.join(variants), title, description, h1))
    for url,target,fragment in fragments:
        require(fragment in ids[target], f'{url}: missing {target}#{fragment}')
    for file in [dist/'404.html', *(dist/lang/'404/index.html' for lang in langs)]:
        doc = Document(file.read_text('utf8'))
        require('noindex' in ','.join(doc.meta('robots')) and not doc.links('canonical') and
                not doc.links('alternate'), f'index signals on error page {file}')
    for message,total in warnings.items():
        print(f'WARNING: {message}: {total}')
    print(f'SEO OK: {len(rows)} pages, {len(tools)} tools, {len(langs)} languages')
    return rows


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--keywords', action='store_true')
    parser.add_argument('--check-keywords', action='store_true', default=os.getenv('SEO_CHECK_KEYWORDS') == '1')
    args = parser.parse_args()
    rows = audit()
    path = ROOT / 'SEO_KEYWORDS.md'
    if args.keywords:
        path.write_text(table(rows), 'utf8')
    if args.check_keywords:
        require(path.read_text('utf8') == table(rows), 'Run npm run seo:keywords to refresh SEO_KEYWORDS.md')
