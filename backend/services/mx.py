"""Ограниченный DNS MX lookup: без SMTP, HTTP и пользовательских резолверов."""
import asyncio
import time
from collections import OrderedDict

import dns.exception
import dns.resolver
from fastapi import HTTPException

from backend.security.hosts import normalize_domain
from backend.security.limits import RateLimiter
from backend.services.dns import resolver


def negative_ttl(response):
    values = []
    for rrset in getattr(response, 'authority', []):
        for record in rrset:
            if hasattr(record, 'minimum'): values.append(min(rrset.ttl, record.minimum))
    return max(0, min(values, default=0))


class MXLookup:
    def __init__(self, *, clock=time.monotonic, resolver_factory=resolver):
        self.clock, self.resolver_factory = clock, resolver_factory
        self.clients, self.global_rate = RateLimiter(10, 60), RateLimiter(120, 60)
        self.slots = asyncio.Semaphore(2)
        self.cache = OrderedDict()

    @staticmethod
    def busy():
        raise HTTPException(429, 'rateLimit', headers={'Retry-After': '60'})

    async def query(self, domain, client):
        name = normalize_domain(domain)
        if not self.clients.allow(client, self.clock()): self.busy()
        now = self.clock()
        cached = self.cache.get(name)
        if cached and cached[0] > now:
            self.cache.move_to_end(name)
            return {**cached[1], 'ttl': max(0, int(cached[0] - now))}
        if cached: del self.cache[name]
        if not self.global_rate.allow('mx', now): self.busy()
        try: await asyncio.wait_for(self.slots.acquire(), timeout=.02)
        except TimeoutError: self.busy()
        ttl = 0
        result = {'domain': name, 'status': 'ok', 'records': [], 'ttl': 0}
        try:
            try:
                answer = await asyncio.wait_for(self.resolver_factory().resolve(name, 'MX', search=False, raise_on_no_answer=False), timeout=4.5)
                if answer.rrset:
                    records = [{'priority': int(record.preference), 'exchange': str(record.exchange).rstrip('.') or '.'} for record in answer]
                    if len(records) > 128 or sum(len(record['exchange']) for record in records) > 24000: raise HTTPException(502, 'apiError')
                    result['records'] = sorted(records, key=lambda record: (record['priority'], record['exchange']))
                    ttl = max(0, int(answer.rrset.ttl))
                    if any(record['exchange'] == '.' for record in records):
                        result['status'] = 'nullMX' if len(records) == 1 and records[0]['priority'] == 0 else 'invalidMX'
                else:
                    result['status'] = 'noMX'
                    ttl = negative_ttl(getattr(answer, 'response', None))
            except dns.resolver.NXDOMAIN as error:
                result['status'] = 'nxdomain'
                ttl = min((negative_ttl(response) for response in error.kwargs.get('responses', {}).values()), default=0)
            except dns.resolver.NoAnswer:
                result['status'] = 'noMX'
            except (dns.exception.Timeout, TimeoutError): result['status'] = 'mxTimeout'
            except dns.exception.DNSException: result['status'] = 'servfail'
        finally: self.slots.release()
        result['ttl'] = min(ttl, 3600)
        if result['ttl']:
            self.cache[name] = (self.clock() + result['ttl'], result)
            self.cache.move_to_end(name)
            while len(self.cache) > 256: self.cache.popitem(last=False)
        return result
