import asyncio
import ipaddress
import ssl
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID
from fastapi import HTTPException
from fastapi.testclient import TestClient

from backend.security.hosts import normalize_domain, public_ip, require_public_addresses, match_hostname
from backend.security.proxy import client_ip, parse_networks
from backend.security.limits import RateLimiter
from backend import main
from backend.services import certificates, dns

@pytest.mark.parametrize('address',['127.0.0.1','10.0.0.1','172.16.0.1','192.168.1.1','169.254.169.254','100.64.0.1','0.0.0.0','224.0.0.1','192.0.2.1','::1','::','fc00::1','fe80::1','ff02::1','::ffff:127.0.0.1','2002:7f00:1::1'])
def test_non_public_addresses_rejected(address):
    assert not public_ip(address)
    with pytest.raises(HTTPException): require_public_addresses(['1.1.1.1',address])

@pytest.mark.parametrize('domain',['localhost','a.local','a.internal','127.0.0.1','2130706433','https://example.com','user@example.com','example.com:443','example.com/path','-a.example.com','a..com','a.com%00','a.com\\x'])
def test_bad_targets(domain):
    with pytest.raises(HTTPException): normalize_domain(domain)

def test_idn_and_service_names():
    assert normalize_domain('EXAMPLE.COM.')=='example.com'
    assert normalize_domain('пример.рф')=='xn--e1afmkfd.xn--p1ai'
    assert normalize_domain('_sip._tcp.example.com',service=True)=='_sip._tcp.example.com'
    assert public_ip('1.1.1.1') and public_ip('2606:4700:4700::1111')

def test_wildcards_match_one_label_only():
    assert match_hostname('www.example.com',['*.example.com'])
    assert not match_hostname('deep.www.example.com',['*.example.com'])
    assert not match_hostname('example.com',['*.example.com'])
    assert not match_hostname('evil-example.com',['*.example.com'])
    assert not match_hostname('example.com',['*.com'])
    assert match_hostname('EXAMPLE.COM',['example.com'])

def test_forwarded_headers_are_ignored_from_untrusted_sources():
    trusted=parse_networks('127.0.0.1/32,10.0.0.0/24')
    assert client_ip('8.8.8.8','1.2.3.4',trusted)=='8.8.8.8'
    assert client_ip('127.0.0.1','6.6.6.6, 8.8.8.8, 10.0.0.2',trusted)=='8.8.8.8'
    assert client_ip('127.0.0.1','8.8.8.8, bad',trusted)=='127.0.0.1'
    assert client_ip('127.0.0.1','8.8.8.8',())=='127.0.0.1'

def test_rate_limit_has_bounded_memory_and_expires():
    limiter=RateLimiter(2,60,2)
    assert limiter.allow('a',0) and limiter.allow('a',1)
    assert not limiter.allow('a',2)
    assert limiter.allow('b',3)
    assert not limiter.allow('c',4)
    assert limiter.allow('a',61)
    assert all(not isinstance(k,str) for k in limiter.entries)

def make_cert(*,expired=False):
    key=ec.generate_private_key(ec.SECP256R1())
    name=x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,'example.com')])
    now=datetime.now(timezone.utc)
    cert=(x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key()).serial_number(1).not_valid_before(now-timedelta(days=30)).not_valid_after(now+timedelta(days=-1 if expired else 30)).add_extension(x509.SubjectAlternativeName([x509.DNSName('example.com'),x509.DNSName('*.example.com')]),critical=False).sign(key,hashes.SHA256()))
    return cert.public_bytes(serialization.Encoding.DER)

def test_certificate_connects_to_pinned_ip(monkeypatch):
    calls=[]
    async def resolve(domain): return ['1.1.1.1']
    async def leaf(ip,domain,*,verify): calls.append((ip,domain,verify));return make_cert()
    monkeypatch.setattr(certificates,'resolve_public',resolve)
    monkeypatch.setattr(certificates,'fetch_leaf',leaf)
    result=asyncio.run(certificates.check_certificate('example.com'))
    assert calls==[('1.1.1.1','example.com',True)]
    assert result['valid'] and result['hostname_match'] and result['chain_trusted']

def test_untrusted_expired_cert_is_displayed_as_invalid(monkeypatch):
    async def resolve(domain): return ['1.1.1.1']
    async def leaf(ip,domain,*,verify):
        if verify: raise ssl.SSLCertVerificationError('untrusted')
        return make_cert(expired=True)
    monkeypatch.setattr(certificates,'resolve_public',resolve)
    monkeypatch.setattr(certificates,'fetch_leaf',leaf)
    result=asyncio.run(certificates.check_certificate('example.com'))
    assert not result['valid'] and not result['chain_trusted'] and result['days_remaining']<0

def test_rebinding_private_dns_answer_never_connects(monkeypatch):
    class FakeResolver:
        async def resolve(self,domain,kind,**kwargs):
            return [SimpleNamespace(address='1.1.1.1' if kind=='A' else '::1')]
    monkeypatch.setattr(dns,'resolver',lambda:FakeResolver())
    async def forbidden(*args,**kwargs): pytest.fail('A private answer must be rejected before connecting')
    monkeypatch.setattr(certificates,'fetch_leaf',forbidden)
    with pytest.raises(HTTPException) as exc: asyncio.run(certificates.check_certificate('example.com'))
    assert exc.value.detail=='notPublic'

@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(main,'limiter',RateLimiter())
    return TestClient(main.app,client=('8.8.8.8',1234))

def test_api_is_not_cacheable_and_untrusted_forwarded_ip_is_ignored(client):
    response=client.get('/api/ip',headers={'X-Forwarded-For':'1.2.3.4'})
    assert response.json()=={'ip':'8.8.8.8','version':4}
    assert response.headers['Cache-Control']=='no-store, private'
    assert response.headers['CDN-Cache-Control']=='no-store'
    assert "script-src 'self'" in response.headers['Content-Security-Policy']

@pytest.mark.parametrize('address,expected,version',[
    ('2001:0db8:0:0::5','2001:db8::5',6),
    ('::ffff:192.0.2.5','192.0.2.5',4),
])
def test_ip_supports_ipv6_and_mapped_ipv4(monkeypatch,address,expected,version):
    monkeypatch.setattr(main,'limiter',RateLimiter())
    with TestClient(main.app,client=(address,1234)) as client:
        assert client.get('/api/ip',headers={'X-Forwarded-For':'1.2.3.4'}).json()=={'ip':expected,'version':version}

def test_trusted_proxy_can_forward_ipv6_but_not_an_invalid_chain(monkeypatch):
    monkeypatch.setattr(main,'limiter',RateLimiter())
    monkeypatch.setattr(main,'TRUSTED_PROXIES',parse_networks('127.0.0.1/32,::1/128'))
    with TestClient(main.app,client=('::1',1234)) as client:
        assert client.get('/api/ip',headers={'X-Forwarded-For':'2001:db8::123, 127.0.0.1'}).json()=={'ip':'2001:db8::123','version':6}
        assert client.get('/api/ip',headers={'X-Forwarded-For':'bad, 2001:db8::123'}).json()=={'ip':'::1','version':6}

def test_invalid_api_requests_have_localizable_codes(client):
    for path in ['/api/ssl?domain=127.0.0.1','/api/ssl?domain=https://example.com','/api/dns?domain=a.com&type=ANY','/api/dns?domain=']:
        response=client.get(path)
        assert response.status_code==400
        assert 'error' in response.json()
        assert 'no-store' in response.headers['Cache-Control']

def test_rate_limited_responses_are_not_cached(client):
    for i in range(31): response=client.get('/api/ip')
    assert response.status_code==429
    assert response.json()['error']=='rateLimit'
    assert response.headers['Retry-After']=='60'
    assert 'no-store' in response.headers['Cache-Control']

def test_unexpected_api_failure_is_safe_and_not_cacheable(client,monkeypatch):
    async def broken(*args,**kwargs): raise RuntimeError('private diagnostic detail')
    monkeypatch.setattr(main,'query_records',broken)
    response=client.get('/api/dns?domain=example.com')
    assert response.status_code==502
    assert response.json()=={'error':'apiError'}
    assert 'no-store' in response.headers['Cache-Control']
    assert 'private diagnostic' not in response.text

def test_localized_404_returns_404_and_does_not_expose_files(client):
    response=client.get('/ru/no-such-page/')
    assert response.status_code==404
    assert '<html lang="ru"' in response.text
    assert client.get('/.env').status_code==404
    assert client.get('/backend/main.py').status_code==404
