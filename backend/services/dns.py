import asyncio
import ipaddress
import os

import dns.asyncresolver
import dns.exception
import dns.reversename
from fastapi import HTTPException

from backend.security.hosts import normalize_domain, require_public_addresses

RECORD_TYPES = {'A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SOA', 'CAA', 'PTR', 'SRV'}

def resolver():
    instance = dns.asyncresolver.Resolver(configure=False)
    instance.nameservers = [v.strip() for v in os.environ.get('DNS_NAMESERVERS', '1.1.1.1,8.8.8.8').split(',') if v.strip()]
    instance.timeout = 2
    instance.lifetime = 4
    instance.use_search_by_default = False
    return instance

async def query_records(domain: str, record_type: str):
    if record_type not in RECORD_TYPES:
        raise HTTPException(400, 'invalidInput')
    if record_type == 'PTR':
        try:
            address = ipaddress.ip_address(domain.strip())
        except ValueError:
            name = normalize_domain(domain, service=True)
            if not name.endswith(('.in-addr.arpa', '.ip6.arpa')):
                raise HTTPException(400, 'invalidDomain')
        else:
            require_public_addresses([str(address)])
            name = str(dns.reversename.from_address(str(address)))
    else:
        name = normalize_domain(domain, service=True)
    try:
        answer = await resolver().resolve(name, record_type, search=False, raise_on_no_answer=False)
    except (dns.resolver.NXDOMAIN, dns.resolver.NoAnswer):
        return {'domain': name, 'type': record_type, 'records': []}
    except dns.exception.Timeout:
        raise HTTPException(504, 'timeout') from None
    except dns.exception.DNSException:
        raise HTTPException(502, 'apiError') from None
    records = []
    size = 0
    if answer.rrset:
        for record in answer:
            text = record.to_text()
            size += len(text.encode('utf8'))
            if size > 24576 or len(records) >= 128:
                raise HTTPException(502, 'apiError')
            records.append({'name': str(answer.rrset.name), 'type': record_type, 'ttl': answer.rrset.ttl, 'value': text})
    return {'domain': name, 'type': record_type, 'records': records}

async def resolve_public(domain: str):
    async def lookup(kind):
        try:
            answer = await resolver().resolve(domain, kind, search=False)
            return [record.address for record in answer]
        except (dns.resolver.NoAnswer, dns.resolver.NXDOMAIN):
            return []
    try:
        answers = await asyncio.gather(lookup('A'), lookup('AAAA'))
    except dns.exception.Timeout:
        raise HTTPException(504, 'timeout') from None
    except dns.exception.DNSException:
        raise HTTPException(502, 'apiError') from None
    return require_public_addresses([ip for addresses in answers for ip in addresses])
