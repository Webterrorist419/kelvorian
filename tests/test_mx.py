import asyncio
from types import SimpleNamespace
import dns.exception
import dns.resolver
from fastapi import HTTPException
import pytest
from backend.services.mx import MXLookup

def test_mx_ttl_and_rate_limit():
    now = [100]
    calls = []
    class Resolver:
        async def resolve(self, name, kind, **kwargs):
            calls.append((name, kind))
            class Answer(list):
                rrset = SimpleNamespace(ttl=30)
            return Answer([SimpleNamespace(preference=20, exchange='b.example.'), SimpleNamespace(preference=10, exchange='a.example.')])
    async def run():
        service = MXLookup(clock=lambda: now[0], resolver_factory=Resolver)
        data = await service.query('example.org', 'client')
        assert [x['priority'] for x in data['records']] == [10, 20]
        now[0] += 5
        for _ in range(9): assert (await service.query('example.org', 'client'))['ttl'] == 25
        with pytest.raises(HTTPException) as error: await service.query('example.org', 'client')
        assert error.value.status_code == 429 and error.value.headers['Retry-After']
        assert calls == [('example.org', 'MX')]
    asyncio.run(run())

@pytest.mark.parametrize('error,status', [(dns.exception.Timeout,'mxTimeout'),(dns.resolver.NXDOMAIN,'nxdomain'),(dns.resolver.NoNameservers,'servfail')])
def test_mx_dns_errors(error,status):
    class Resolver:
        async def resolve(self,*args,**kwargs): raise error()
    assert asyncio.run(MXLookup(resolver_factory=Resolver).query('example.org','test'))['status'] == status
