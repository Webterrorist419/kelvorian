"""Краткая характеристика клиента и локальная GeoIP; исходные IP/UA не сохраняются."""
import ipaddress
import os
import re
import threading
from pathlib import Path

import maxminddb

UNKNOWN = 'Не определено'


def describe_agent(agent):
    browser = UNKNOWN
    for name, pattern in [('Edge', r'(?:EdgA|EdgiOS|Edg)/([\d.]+)'),
                          ('Opera', r'(?:OPR|OPT)/([\d.]+)'),
                          ('Samsung Internet', r'SamsungBrowser/([\d.]+)'),
                          ('Firefox', r'(?:Firefox|FxiOS)/([\d.]+)'),
                          ('Chrome', r'(?:Chrome|CriOS)/([\d.]+)'),
                          ('Safari', r'Version/([\d.]+).*Safari/')]:
        match = re.search(pattern, agent)
        if match:
            browser = name + ' ' + match[1].split('.')[0]
            if '; wv)' in agent: browser += ' · WebView'
            break
    if 'iPad' in agent or ('Macintosh' in agent and 'Mobile/' in agent): device = 'Планшет · iPadOS'
    elif 'iPhone' in agent: device = 'Смартфон · iOS'
    elif 'Android' in agent: device = ('Смартфон' if 'Mobile' in agent else 'Планшет') + ' · Android'
    elif 'CrOS' in agent: device = 'Компьютер · ChromeOS'
    elif 'Windows' in agent: device = 'Компьютер · Windows'
    elif 'Macintosh' in agent: device = 'Компьютер · macOS'
    elif 'Linux' in agent: device = 'Компьютер · Linux'
    else: device = UNKNOWN
    return {'browser_name': browser, 'device': device}


class CountryLookup:
    def __init__(self, path=None):
        self.path = Path(path or os.getenv('KELVORIAN_GEO_DB') or Path(__file__).resolve().parents[1] / 'data/country.mmdb')
        self.reader = None
        self.version = None
        self.lock = threading.Lock()

    def __call__(self, address):
        try:
            ip = ipaddress.ip_address(address)
            if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped: ip = ip.ipv4_mapped
            if not ip.is_global: return {'country': '', 'country_name': UNKNOWN}
            with self.lock:
                version = self.path.stat().st_mtime_ns
                if self.version != version:
                    new = maxminddb.open_database(self.path)
                    if self.reader: self.reader.close()
                    self.reader, self.version = new, version
                data = (self.reader.get(str(ip)) or {}).get('country', {})
                code = data.get('iso_code', '')
                if not re.fullmatch(r'[A-Z]{2}', code): return {'country': '', 'country_name': UNKNOWN}
                names = data.get('names', {})
                return {'country': code, 'country_name': str(names.get('ru') or names.get('en') or code)[:80]}
        except (OSError, ValueError, maxminddb.InvalidDatabaseError):
            return {'country': '', 'country_name': UNKNOWN}
