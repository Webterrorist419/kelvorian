import ipaddress
import re

from fastapi import HTTPException

BLOCKED_SUFFIXES = ('localhost', '.localhost', '.local', '.internal', '.lan', '.home', '.invalid', '.test', '.onion')

def public_ip(value: str) -> bool:
    try:
        ip = ipaddress.ip_address(value)
        # Also reject transition mechanisms that could encapsulate a non-public IPv4.
        if isinstance(ip, ipaddress.IPv6Address) and (ip.ipv4_mapped or ip.sixtofour or ip.teredo):
            return False
        return ip.is_global and not (ip.is_multicast or ip.is_unspecified or ip.is_reserved or ip.is_loopback or ip.is_link_local)
    except ValueError:
        return False

def normalize_domain(value: str, *, service: bool = False) -> str:
    value = value.strip().rstrip('.')
    if not value or len(value) > 253 or any(c in value for c in '/\\:@?#%\x00'):
        raise HTTPException(400, 'invalidDomain')
    try:
        ipaddress.ip_address(value)
    except ValueError:
        pass
    else:
        raise HTTPException(400, 'invalidDomain')
    try:
        value = value.encode('idna').decode('ascii').lower()
    except UnicodeError:
        raise HTTPException(400, 'invalidDomain') from None
    if len(value) > 253 or '.' not in value or any(value == suffix or value.endswith(suffix) for suffix in BLOCKED_SUFFIXES):
        raise HTTPException(400, 'invalidDomain')
    pattern = r'[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?' if service else r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
    if any(not re.fullmatch(pattern, label) for label in value.split('.')):
        raise HTTPException(400, 'invalidDomain')
    return value

def require_public_addresses(addresses: list[str]) -> list[str]:
    if not addresses:
        raise HTTPException(400, 'invalidDomain')
    # Fail the entire target if any answer is private. Never re-resolve during connect.
    if any(not public_ip(address) for address in addresses):
        raise HTTPException(400, 'notPublic')
    return list(dict.fromkeys(addresses))

def match_hostname(host: str, dns_names: list[str], ip_names: list[str] | None = None) -> bool:
    try:
        address = ipaddress.ip_address(host)
        return any(address == ipaddress.ip_address(candidate) for candidate in (ip_names or []))
    except ValueError:
        pass
    host = host.lower().rstrip('.')
    for candidate in dns_names:
        candidate = candidate.lower().rstrip('.')
        if '*' not in candidate and candidate == host:
            return True
        if candidate.startswith('*.') and candidate.count('*') == 1:
            suffix = candidate[2:]
            if '.' in suffix and host.endswith('.' + suffix) and host.count('.') == suffix.count('.') + 1:
                return True
    return False
