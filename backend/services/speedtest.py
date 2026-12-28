"""Bounded same-origin probes, independent of the general API request budget."""
import asyncio
import os

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import Response, StreamingResponse

from backend.security.limits import RateLimiter

router = APIRouter(prefix='/api/speedtest')
MAX_BYTES = 4 * 1024 * 1024
BLOCK = os.urandom(256 * 1024)
# Per client, per minute: three runs with six latency probes and nine
# transfers per direction. A fixed block bounds memory for slow clients.
budgets = {'ping': RateLimiter(18), 'download': RateLimiter(27), 'upload': RateLimiter(27)}


def allow_probe(request: Request, address: str):
    if (request.headers.get('x-kelvorian-test') != '1' or
            request.headers.get('sec-fetch-site', 'same-origin') != 'same-origin'):
        return False
    budget = budgets.get(request.url.path.rsplit('/', 1)[-1])
    return budget is not None and budget.allow(address)


@router.get('/ping')
async def ping():
    return Response(status_code=204)


@router.get('/download')
async def download(size: int = Query(ge=1, le=MAX_BYTES)):
    async def chunks():
        for offset in range(0, size, len(BLOCK)):
            yield BLOCK[:size-offset]
    return StreamingResponse(chunks(), media_type='application/octet-stream',
                             headers={'Content-Length': str(size)})


@router.post('/upload')
async def upload(request: Request):
    if request.headers.get('content-type') != 'application/octet-stream' or request.headers.get('content-encoding'):
        raise HTTPException(415, 'invalidInput')
    length = request.headers.get('content-length')
    if length is not None and (not length.isdecimal() or len(length) > 8 or int(length) > MAX_BYTES):
        raise HTTPException(413, 'invalidInput')
    received = 0
    try:
        async with asyncio.timeout(15):
            async for chunk in request.stream():
                received += len(chunk)
                if received > MAX_BYTES:
                    raise HTTPException(413, 'invalidInput')
    except TimeoutError:
        raise HTTPException(408, 'timeout') from None
    if not received:
        raise HTTPException(400, 'invalidInput')
    return {'bytes': received}
