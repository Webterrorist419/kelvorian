"""First-party counts of active browser sessions; no raw IPs, user agents or query strings on disk."""
import hashlib
import hmac
import os
import re
import secrets
import sqlite3
import threading
import time
from collections import OrderedDict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlsplit

from backend.security.limits import RateLimiter
from backend.services.visitor import CountryLookup, describe_agent

MOSCOW = timezone(timedelta(hours=3))
BOT = re.compile(r'googlebot|googleother|adsbot|mediapartners-google|bingbot|bingpreview|yandex|baiduspider|duckduckbot|applebot|petalbot|ahrefsbot|semrushbot|mj12bot|dotbot|bytespider|facebookexternalhit|twitterbot|telegrambot|whatsapp|slackbot|discordbot|pinterestbot|headlesschrome|phantomjs|selenium|playwright|puppeteer|curl/|wget/|python-requests|python-urllib|httpx|aiohttp|go-http-client|uptimerobot|lighthouse|pagespeed|gtmetrix|screamingfrog|(?:^|[\s;/])(?:bot|crawler|spider)(?:[\s;/]|$)', re.I)
PUBLIC_PATH = re.compile(r'^/(?:en|ru|de|es|fr|pt|tr|pl|id|hi|it)/(?:[a-z-]+/)?$')

class Analytics:
    def __init__(self, directory, dist, origin, *, secret=None, notify=None, country=None, clock=time.monotonic, wall=time.time):
        self.directory, self.dist = Path(directory), Path(dist)
        self.file = self.directory / 'analytics.sqlite3'
        self.origin = origin.rstrip('/')
        self.secret = (secret or os.getenv('ANALYTICS_SECRET') or secrets.token_hex(32)).encode()
        self.clock, self.wall = clock, wall
        self.pending = OrderedDict()
        self.authorized = OrderedDict()
        self.event_rate = RateLimiter(60, 60)
        self.country = country or CountryLookup()
        self.names = None
        self.lock = threading.RLock()
        self.rate = RateLimiter(120, 60)
        self.pruned = 0
        self.notify = notify if notify is not None else bool(os.getenv('TELEGRAM_BOT_TOKEN') and os.getenv('TELEGRAM_ADMIN_ID'))

    def digest(self, value):
        return hmac.new(self.secret, value.encode(), hashlib.sha256).hexdigest()

    def eligible(self, user_agent):
        return 15 <= len(user_agent) <= 1500 and 'Mozilla/' in user_agent and not BOT.search(user_agent)

    def valid_path(self, path):
        return isinstance(path, str) and len(path) < 150 and (path == '/' or bool(PUBLIC_PATH.fullmatch(path))) and '/404/' not in path and (self.dist / path.lstrip('/') / 'index.html').is_file()

    def source(self, referrer, campaign):
        if isinstance(campaign, str) and re.fullmatch(r'[\w .-]{1,60}', campaign): return 'utm: ' + campaign
        try:
            parsed = urlsplit(referrer if isinstance(referrer, str) and len(referrer) <= 2048 else '')
            if parsed.scheme not in ('http', 'https') or not parsed.hostname: return 'Прямой переход'
            if parsed.hostname == urlsplit(self.origin).hostname: return 'Внутренний переход'
            return parsed.hostname[:253]
        except ValueError: return 'Прямой переход'

    def challenge(self, data, address, user_agent):
        if not self.eligible(user_agent) or data.get('automated') or not self.valid_path(data.get('path')): return None
        session = data.get('session', '')
        if not isinstance(session, str) or not re.fullmatch(r'[A-Za-z0-9_-]{20,80}', session): return None
        identity = self.digest(address + '\0' + user_agent)
        if not self.rate.allow(identity): return None
        now = self.clock()
        with self.lock:
            while self.pending and next(iter(self.pending.values()))['expires'] <= now: self.pending.popitem(last=False)
            if len(self.pending) >= 20000: self.pending.popitem(last=False)
            token = secrets.token_urlsafe(32)
            self.pending[hashlib.sha256(token.encode()).digest()] = {
                'created': now, 'expires': now + 120, 'identity': identity,
                'browser': self.digest('browser-session:' + session), 'path': data['path'],
                'source': self.source(data.get('referrer'), data.get('campaign')),
            }
        return {'token': token, 'minimumVisibleMs': 3000}

    def confirm(self, data, address, user_agent):
        token = data.get('token', '')
        if not isinstance(token, str) or len(token) > 100 or not self.eligible(user_agent) or data.get('active') is not True: return False
        key = hashlib.sha256(token.encode()).digest()
        with self.lock:
            item = self.pending.get(key)
            now = self.clock()
            if not item or item['expires'] <= now: return False
            if now - item['created'] < 3 or not hmac.compare_digest(item['identity'], self.digest(address + '\0' + user_agent)): return False
            item.update(describe_agent(user_agent), **self.country(address))
            session = self.record(key.hex(), item)
            while self.authorized and next(iter(self.authorized.values()))['expires'] <= now: self.authorized.popitem(last=False)
            if len(self.authorized) >= 20000: self.authorized.popitem(last=False)
            self.authorized[key] = {'session': session, 'identity': item['identity'], 'path': item['path'], 'expires': now + 1800}
            del self.pending[key]
        return True

    def tool_name(self, tool):
        if self.names is None:
            import json
            try:
                locale = json.loads((Path(__file__).resolve().parents[2] / 'frontend/locales/ru.json').read_text('utf-8'))
                self.names = {key[5:-5]: value for key, value in locale.items() if key.startswith('tool.') and key.endswith('.name')}
            except (OSError, ValueError): self.names = {}
        return self.names.get(tool, tool)

    def tool_event(self, data, address, user_agent):
        if not self.eligible(user_agent) or set(data) != {'token', 'event', 'tool', 'id'}: return False
        token, event, tool, identifier = (data.get(k) for k in ('token', 'event', 'tool', 'id'))
        if not isinstance(token, str) or len(token) > 100 or event not in ('success', 'error'): return False
        if not isinstance(identifier, str) or not re.fullmatch(r'[a-f0-9]{32}', identifier): return False
        if not isinstance(tool, str) or not re.fullmatch(r'[a-z-]{1,60}', tool): return False
        identity = self.digest(address + '\0' + user_agent)
        if not self.event_rate.allow(identity): return False
        with self.lock:
            item = self.authorized.get(hashlib.sha256(token.encode()).digest())
            if not item or item['expires'] <= self.clock() or not hmac.compare_digest(item['identity'], identity): return False
            parts = item['path'].strip('/').split('/')
            if len(parts) != 2 or tool != parts[1]: return False
            connection = self.connect()
            try:
                with connection:
                    cursor = connection.execute('INSERT OR IGNORE INTO tool_events(event,session,time,tool,kind) VALUES (?,?,?,?,?)',
                        (self.digest('event:' + identifier), item['session'], int(self.wall()), tool, event))
                    return cursor.rowcount == 1
            finally: connection.close()

    def connect(self):
        self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        connection = sqlite3.connect(self.file, timeout=5)
        connection.execute('PRAGMA journal_mode=WAL')
        connection.execute('PRAGMA busy_timeout=5000')
        connection.executescript('''
            CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, browser TEXT NOT NULL, started INTEGER NOT NULL, last_seen INTEGER NOT NULL, source TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS sessions_browser ON sessions(browser, last_seen);
            CREATE INDEX IF NOT EXISTS sessions_started ON sessions(started);
            CREATE TABLE IF NOT EXISTS views (event TEXT PRIMARY KEY, session TEXT NOT NULL, time INTEGER NOT NULL, path TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS views_time ON views(time);
            CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS notifications (id TEXT PRIMARY KEY, created INTEGER NOT NULL, path TEXT NOT NULL, source TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS visitor_details (session TEXT PRIMARY KEY, browser_name TEXT NOT NULL, device TEXT NOT NULL, country TEXT NOT NULL, country_name TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS tool_events (event TEXT PRIMARY KEY, session TEXT NOT NULL, time INTEGER NOT NULL, tool TEXT NOT NULL, kind TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS tool_events_time ON tool_events(time);
            CREATE INDEX IF NOT EXISTS tool_events_session ON tool_events(session,tool,kind);
        ''')
        os.chmod(self.file, 0o600)
        return connection

    def record(self, event, item):
        now = int(self.wall())
        connection = self.connect()
        try:
            with connection:
                connection.execute('BEGIN IMMEDIATE')
                existing = connection.execute('SELECT session FROM views WHERE event=?', (event,)).fetchone()
                if existing: return existing[0]
                row = connection.execute('SELECT id FROM sessions WHERE browser=? AND last_seen>=? ORDER BY last_seen DESC LIMIT 1', (item['browser'], now - 1800)).fetchone()
                session = row[0] if row else secrets.token_hex(16)
                if row: connection.execute('UPDATE sessions SET last_seen=? WHERE id=?', (now, session))
                else:
                    connection.execute('INSERT INTO sessions (id,browser,started,last_seen,source) VALUES (?,?,?,?,?)', (session, item['browser'], now, now, item['source']))
                    connection.execute('INSERT INTO visitor_details VALUES (?,?,?,?,?)',
                        (session, item.get('browser_name',''), item.get('device',''), item.get('country',''), item.get('country_name','')))
                    setting = connection.execute("SELECT value FROM settings WHERE name='notifications'").fetchone()
                    if self.notify and (not setting or setting[0] == '1'):
                        connection.execute('INSERT OR IGNORE INTO notifications VALUES (?,?,?,?)', (session, now, item['path'], item['source']))
                        connection.execute('DELETE FROM notifications WHERE created<?', (now - 86400,))
                        connection.execute('DELETE FROM notifications WHERE id IN (SELECT id FROM notifications ORDER BY created DESC LIMIT -1 OFFSET 1000)')
                connection.execute('INSERT INTO views VALUES (?,?,?,?)', (event, session, now, item['path']))
                if now - self.pruned > 86400:
                    connection.execute('DELETE FROM views WHERE time<?', (now - 90 * 86400,))
                    connection.execute('DELETE FROM sessions WHERE last_seen<?', (now - 90 * 86400,))
                    connection.execute('DELETE FROM visitor_details WHERE session NOT IN (SELECT id FROM sessions)')
                    connection.execute('DELETE FROM tool_events WHERE time<?', (now - 90 * 86400,))
                    self.pruned = now
                return session
        finally: connection.close()

    def summary(self, days=1):
        days = days if days in (1, 7, 30) else 1
        today = datetime.fromtimestamp(self.wall(), MOSCOW).replace(hour=0, minute=0, second=0, microsecond=0)
        start = today - timedelta(days=days - 1)
        minimum = int(start.timestamp())
        result = {'days': days, 'timezone': 'UTC+3', 'visits': 0, 'pageviews': 0, 'pages': [], 'sources': [], 'daily': [], 'tools': [], 'combinations': [], 'browsers': [], 'devices': [], 'countries': [], 'method': '3 секунды видимой страницы и действие пользователя; известные боты исключены. Использование — успешная операция, отдельно от просмотра.'}
        if not self.file.is_file(): return result
        with self.lock:
            connection = self.connect()
            try:
                result['pageviews'] = connection.execute('SELECT COUNT(*) FROM views WHERE time>=?', (minimum,)).fetchone()[0]
                result['visits'] = connection.execute('SELECT COUNT(DISTINCT session) FROM views WHERE time>=?', (minimum,)).fetchone()[0]
                result['pages'] = [{'path': path, 'views': count} for path, count in connection.execute('SELECT path,COUNT(*) AS n FROM views WHERE time>=? GROUP BY path ORDER BY n DESC,path LIMIT 10', (minimum,))]
                result['sources'] = [{'source': source, 'visits': count} for source, count in connection.execute('SELECT s.source,COUNT(DISTINCT v.session) AS n FROM views v JOIN sessions s ON s.id=v.session WHERE v.time>=? GROUP BY s.source ORDER BY n DESC,s.source LIMIT 10', (minimum,))]
                result['daily'] = [{'date': day, 'views': count, 'visits': visits} for day, count, visits in connection.execute("SELECT date(time,'unixepoch','+3 hours'),COUNT(*),COUNT(DISTINCT session) FROM views WHERE time>=? GROUP BY 1 ORDER BY 1", (minimum,))]
                result['tools'] = [{'tool': tool, 'name': self.tool_name(tool), 'uses': uses, 'visits': visits, 'errors': errors} for tool, uses, visits, errors in connection.execute("SELECT tool,SUM(kind='success'),COUNT(DISTINCT CASE WHEN kind='success' THEN session END),SUM(kind='error') FROM tool_events WHERE time>=? GROUP BY tool ORDER BY 2 DESC,tool LIMIT 100", (minimum,))]
                combinations = {}
                for tools, in connection.execute("SELECT group_concat(tool,',') FROM (SELECT DISTINCT session,tool FROM tool_events WHERE time>=? AND kind='success' ORDER BY session,tool) GROUP BY session", (minimum,)):
                    group = tuple(tools.split(',')); combinations[group] = combinations.get(group, 0) + 1
                result['combinations'] = [{'tools': list(group), 'names': [self.tool_name(tool) for tool in group], 'visits': count} for group, count in sorted(combinations.items(), key=lambda item: (-item[1], item[0]))[:10]]
                for key, column in [('browsers', 'browser_name'), ('devices', 'device'), ('countries', 'country_name')]:
                    result[key] = [{'name': name or 'Не определено', 'visits': count} for name, count in connection.execute('SELECT COALESCE(NULLIF(d.' + column + ",''),'Не определено'),COUNT(DISTINCT v.session) AS n FROM views v LEFT JOIN visitor_details d ON d.session=v.session WHERE v.time>=? GROUP BY 1" + ' ORDER BY n DESC LIMIT 10', (minimum,))]
            finally: connection.close()
        return result

    def notification_settings(self, enabled=None):
        if enabled is None and not self.file.is_file(): return {'enabled': True}
        with self.lock:
            connection = self.connect()
            try:
                with connection:
                    if enabled is not None:
                        connection.execute("INSERT INTO settings(name,value) VALUES ('notifications',?) ON CONFLICT(name) DO UPDATE SET value=excluded.value", ('1' if enabled else '0',))
                        if not enabled: connection.execute('DELETE FROM notifications')
                    row = connection.execute("SELECT value FROM settings WHERE name='notifications'").fetchone()
                    return {'enabled': not row or row[0] == '1'}
            finally: connection.close()

    def pending_notifications(self):
        if not self.file.is_file(): return []
        with self.lock:
            connection = self.connect()
            try:
                with connection:
                    connection.execute('DELETE FROM notifications WHERE created<?', (int(self.wall()) - 86400,))
                    setting = connection.execute("SELECT value FROM settings WHERE name='notifications'").fetchone()
                    if setting and setting[0] != '1': return []
                    items = []
                    for row in connection.execute('SELECT n.id,n.created,n.path,n.source,d.browser_name,d.device,d.country_name,d.country FROM notifications n LEFT JOIN visitor_details d ON d.session=n.id ORDER BY n.created,n.id LIMIT 20'):
                        tools = [self.tool_name(tool) for tool, in connection.execute("SELECT DISTINCT tool FROM tool_events WHERE session=? AND kind='success' ORDER BY tool", (row[0],))]
                        items.append(dict(zip(('id','created','path','source','browser','device','country','country_code'), row), tools=tools))
                    return items
            finally: connection.close()

    def acknowledge(self, identifier):
        if not self.file.is_file(): return
        with self.lock:
            connection = self.connect()
            try:
                with connection: connection.execute('DELETE FROM notifications WHERE id=?', (identifier,))
            finally: connection.close()
