import asyncio
import ipaddress
import hmac
import json
import os
import re
from pathlib import Path

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, HTMLResponse, RedirectResponse, Response
from pydantic import BaseModel, ConfigDict, Field
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.staticfiles import StaticFiles

from backend.security.limits import RateLimiter
from backend.security.admin import AdminAuth
from backend.security.proxy import client_ip, parse_networks
from backend.services.certificates import check_certificate
from backend.services.dns import query_records
from backend.services.advertising import AdStore, AdConfig
from backend.services.analytics import Analytics
from backend.services.mx import MXLookup
from backend.services import speedtest

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / 'dist'
BUILD_INFO = DIST / 'build-info.json'
DEFAULT_LANGUAGE = json.loads(BUILD_INFO.read_text('utf-8'))['defaultLanguage'] if BUILD_INFO.exists() else 'en'
TRUSTED_PROXIES = parse_networks(os.getenv('TRUSTED_PROXIES', ''))
limiter = RateLimiter(limit=int(os.getenv('API_RATE_LIMIT', '30')))
slots = asyncio.Semaphore(int(os.getenv('API_CONCURRENCY', '8')))
app = FastAPI(title='Kelvorian API', docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(speedtest.router)
CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self' https://api.ipify.org https://api6.ipify.org https://api64.ipify.org; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'"
admin_auth = AdminAuth()
ad_store = AdStore(os.getenv('KELVORIAN_DATA_DIR', str(ROOT / '.local-data')))
analytics = Analytics(ad_store.directory, DIST, os.getenv('PUBLIC_ORIGIN', 'https://kelvorian.com'))
mx_lookup = MXLookup()

def observed_ip(request: Request):
    peer = request.client.host if request.client else '127.0.0.1'
    return client_ip(peer, request.headers.get('x-forwarded-for'), TRUSTED_PROXIES)

@app.middleware('http')
async def security(request: Request, call_next):
    is_api = request.url.path.startswith('/api/')
    is_admin = request.url.path.startswith(('/admin', '/api/admin'))
    is_speedtest = request.url.path.startswith('/api/speedtest/')
    if is_speedtest:
        allowed = speedtest.allow_probe(request, observed_ip(request))
    else:
        allowed = not is_api or request.url.path.startswith(('/api/analytics/', '/api/internal/')) or limiter.allow(observed_ip(request))
    if not allowed:
        response = JSONResponse({'error': 'rateLimit'}, status_code=429, headers={'Retry-After': '60'})
    else:
        try:
            response = await call_next(request)
        except Exception:
            if not is_api:
                raise
            # Never expose request data or allow an unexpected API failure to be cached.
            response = JSONResponse({'error': 'apiError'}, status_code=502)
    scoped_csp = CSP
    if re.match(r'^/assets/(?:extended-worker-[A-Z0-9]+\.js$|runtime/[a-f0-9]{16}/(?:tesseract|ort|pdf)/)', request.url.path):
        scoped_csp = scoped_csp.replace("script-src 'self';", "script-src 'self' 'wasm-unsafe-eval';")
    response.headers['Content-Security-Policy'] = scoped_csp.replace("frame-ancestors 'self'", "frame-ancestors 'none'") if is_admin else scoped_csp
    response.headers['X-Content-Type-Options'] = 'nosniff'
    response.headers['Referrer-Policy'] = 'no-referrer'
    response.headers['Permissions-Policy'] = 'camera=(), microphone=(), geolocation=()'
    if is_admin or is_api or response.status_code == 404:
        response.headers['X-Robots-Tag'] = 'noindex, nofollow, noarchive'
    if is_api or is_admin or request.url.path.startswith('/_ads/'):
        response.headers['Cache-Control'] = 'no-store, private' + (', no-transform' if is_speedtest else '')
        response.headers['CDN-Cache-Control'] = 'no-store'
        response.headers['Surrogate-Control'] = 'no-store'
    elif request.url.path.startswith('/assets/'):
        response.headers['Cache-Control'] = 'public, max-age=31536000, immutable' if '-' in Path(request.url.path).name and not request.url.path.startswith('/assets/fonts/') else 'public, max-age=86400'
    else:
        response.headers['Cache-Control'] = 'no-cache'
    return response

@app.exception_handler(HTTPException)
async def handle_http(_request, exc):
    return JSONResponse({'error': exc.detail if isinstance(exc.detail, str) else 'apiError'}, status_code=exc.status_code, headers=exc.headers)

@app.exception_handler(RequestValidationError)
async def handle_validation(_request, _exc):
    return JSONResponse({'error': 'invalidInput'}, status_code=400)

async def limited(operation):
    try:
        await asyncio.wait_for(slots.acquire(), timeout=.1)
    except TimeoutError:
        raise HTTPException(429, 'rateLimit') from None
    try:
        result = await operation()
        if len(json.dumps(result, ensure_ascii=False).encode()) > 32768:
            raise HTTPException(502, 'apiError')
        return result
    finally:
        slots.release()

@app.get('/api/health')
async def health():
    return {'status': 'ok'}

@app.get('/api/ip')
async def ip(request: Request):
    address = observed_ip(request)
    try:
        parsed = ipaddress.ip_address(address)
    except ValueError:
        raise HTTPException(502, 'apiError') from None
    if isinstance(parsed, ipaddress.IPv6Address) and parsed.ipv4_mapped:
        parsed = parsed.ipv4_mapped
    return {'ip': str(parsed), 'version': parsed.version}

@app.get('/api/dns')
async def dns(domain: str = Query(min_length=1, max_length=253), type: str = Query(default='A', max_length=8)):
    return await limited(lambda: query_records(domain, type.upper()))

@app.get('/api/mx')
async def mx(request: Request, domain: str = Query(min_length=1, max_length=253)):
    return await mx_lookup.query(domain, observed_ip(request))

@app.get('/api/ssl')
async def ssl(domain: str = Query(min_length=1, max_length=253)):
    return await limited(lambda: check_certificate(domain))

class LoginInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)

async def small_json(request: Request, maximum=512_000):
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > maximum: raise HTTPException(413, 'Превышен допустимый размер запроса.')
    try: return json.loads(body)
    except (ValueError, UnicodeError): raise HTTPException(400, 'Не удалось прочитать данные запроса.') from None

@app.post('/api/admin/login')
async def admin_login(request: Request):
    admin_auth.check_origin(request)
    try: data = LoginInput.model_validate(await small_json(request, 4096))
    except ValueError: raise HTTPException(400, 'Проверьте логин и пароль.') from None
    token, session = admin_auth.login(data.username, data.password, observed_ip(request))
    response = JSONResponse({'username': admin_auth.username, 'csrf': session.csrf})
    response.set_cookie(admin_auth.cookie, token, max_age=28800, secure=admin_auth.secure, httponly=True, samesite='strict', path='/')
    return response

@app.get('/api/admin/session')
async def admin_session(request: Request):
    session = admin_auth.require(request)
    return {'username': admin_auth.username, 'csrf': session.csrf}

@app.post('/api/admin/logout')
async def admin_logout(request: Request):
    admin_auth.require(request, write=True)
    admin_auth.logout(request)
    response = JSONResponse({'ok': True})
    response.delete_cookie(admin_auth.cookie, secure=admin_auth.secure, httponly=True, samesite='strict', path='/')
    return response

@app.get('/api/admin/ads')
async def admin_ads(request: Request):
    admin_auth.require(request)
    return ad_store.read()

@app.get('/api/admin/analytics')
async def admin_analytics(request: Request, days: int = 1):
    admin_auth.require(request)
    return await asyncio.to_thread(analytics.summary, days)

def analytics_origin(request):
    if request.headers.get('origin') != analytics.origin or request.headers.get('sec-fetch-site', 'same-origin') != 'same-origin':
        raise HTTPException(403, 'Недопустимый источник запроса.')

@app.post('/api/analytics/challenge')
async def analytics_challenge(request: Request):
    analytics_origin(request)
    data = await small_json(request, 4096)
    if not isinstance(data, dict): raise HTTPException(400, 'Некорректный запрос.')
    if request.cookies.get(admin_auth.cookie): return Response(status_code=204)
    result = analytics.challenge(data, observed_ip(request), request.headers.get('user-agent', ''))
    return result if result else Response(status_code=204)

@app.post('/api/analytics/confirm')
async def analytics_confirm(request: Request):
    analytics_origin(request)
    data = await small_json(request, 512)
    if not isinstance(data, dict): raise HTTPException(400, 'Некорректный запрос.')
    accepted = await asyncio.to_thread(analytics.confirm, data, observed_ip(request), request.headers.get('user-agent', ''))
    return {'accepted': accepted}

def internal_bot(request):
    key = os.getenv('TELEGRAM_INTERNAL_KEY', '')
    peer = request.client.host if request.client else ''
    try: local = ipaddress.ip_address(peer).is_loopback
    except ValueError: local = False
    supplied = request.headers.get('x-kelvorian-bot-key', '')
    if not key or not local or not hmac.compare_digest(supplied.encode(), key.encode()):
        raise HTTPException(404, 'Не найдено.')

@app.post('/api/analytics/event')
async def analytics_event(request: Request):
    analytics_origin(request)
    data = await small_json(request, 1024)
    if not isinstance(data, dict): raise HTTPException(400, 'Некорректный запрос.')
    if request.cookies.get(admin_auth.cookie): return {'accepted': False}
    return {'accepted': await asyncio.to_thread(analytics.tool_event, data, observed_ip(request), request.headers.get('user-agent', ''))}

@app.get('/api/internal/telegram/ads')
async def bot_ads(request: Request):
    internal_bot(request)
    return ad_store.read()

@app.put('/api/internal/telegram/ads')
async def bot_save_ads(request: Request):
    internal_bot(request)
    try: config = AdConfig.model_validate(await small_json(request))
    except ValueError: raise HTTPException(400, 'Проверьте поля объявления, ссылку HTTPS и место показа.') from None
    return await asyncio.to_thread(ad_store.save, config)

@app.get('/api/internal/telegram/analytics')
async def bot_analytics(request: Request, days: int = 1):
    internal_bot(request)
    return await asyncio.to_thread(analytics.summary, days)

@app.get('/api/internal/telegram/notifications/settings')
async def bot_notification_settings(request: Request):
    internal_bot(request)
    return await asyncio.to_thread(analytics.notification_settings)

@app.put('/api/internal/telegram/notifications/settings')
async def bot_save_notification_settings(request: Request):
    internal_bot(request)
    data = await small_json(request, 256)
    if not isinstance(data, dict) or type(data.get('enabled')) is not bool: raise HTTPException(400, 'Укажите состояние уведомлений.')
    return await asyncio.to_thread(analytics.notification_settings, data['enabled'])

@app.get('/api/internal/telegram/notifications')
async def bot_notifications(request: Request):
    internal_bot(request)
    return {'items': await asyncio.to_thread(analytics.pending_notifications)}

@app.post('/api/internal/telegram/notifications/{identifier}/ack')
async def bot_ack_notification(request: Request, identifier: str):
    internal_bot(request)
    if not re.fullmatch(r'[a-f0-9]{32}', identifier): raise HTTPException(400, 'Неверный идентификатор.')
    await asyncio.to_thread(analytics.acknowledge, identifier)
    return {'ok': True}

@app.put('/api/admin/ads')
async def admin_save_ads(request: Request):
    admin_auth.require(request, write=True)
    try: config = AdConfig.model_validate(await small_json(request))
    except ValueError: raise HTTPException(400, 'Проверьте поля объявления, ссылку HTTPS и место показа.') from None
    return await asyncio.to_thread(ad_store.save, config)

@app.post('/api/admin/upload')
async def admin_upload(request: Request):
    admin_auth.require(request, write=True)
    return await upload_image(request)

@app.post('/api/internal/telegram/upload')
async def bot_upload(request: Request):
    internal_bot(request)
    return await upload_image(request)

async def upload_image(request):
    if request.headers.get('content-type', '').split(';')[0] not in ('image/png', 'image/jpeg', 'image/webp'):
        raise HTTPException(400, 'Выберите изображение PNG, JPEG или WebP.')
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > 8 * 1024 * 1024: raise HTTPException(413, 'Размер баннера должен быть не больше 8 МБ.')
    return await asyncio.to_thread(ad_store.upload, bytes(body))

@app.get('/media/ads/{name}')
async def ad_image(name: str):
    path = ad_store.image_path(name)
    if not path.is_file(): raise HTTPException(404, 'Баннер не найден.')
    return FileResponse(path, media_type='image/webp', headers={'Cache-Control': 'public, max-age=31536000, immutable'})

@app.get('/_ads/{lang}/{position}/', response_class=HTMLResponse)
async def ad_fragment(lang: str, position: str):
    return HTMLResponse(ad_store.render(lang, position), headers={'Cache-Control': 'no-store'})

@app.get('/admin')
async def admin_redirect():
    return RedirectResponse('/admin/', status_code=303)

@app.get('/admin/login/')
async def admin_login_page():
    return FileResponse(DIST / 'admin/login/index.html', media_type='text/html')

@app.get('/admin/')
async def admin_dashboard(request: Request):
    try: admin_auth.require(request)
    except HTTPException: return RedirectResponse('/admin/login/', status_code=303)
    return FileResponse(DIST / 'admin/index.html', media_type='text/html')

# Only the explicit, authenticated dashboard route may serve the admin HTML.
@app.api_route('/admin/{path:path}', methods=['GET', 'HEAD'])
async def admin_other(path: str):
    return RedirectResponse('/admin/login/' if path.startswith('login') else '/admin/', status_code=303)

SSI = re.compile(r'<!--# include virtual="/_ads/([a-z]{2})/(header|categories|results|sidebar|footer)/" -->')

class LocalizedStatic(StaticFiles):
    async def get_response(self, path: str, scope):
        requested = scope['path']
        query = scope.get('query_string', b'').decode('latin-1')
        suffix = '?' + query if query else ''
        if re.fullmatch(r'/(?:404\.html|[a-z]{2}/404(?:/index\.html|/)?)', requested):
            return self.not_found(path)
        if re.fullmatch(r'/(?:[a-z]{2}/(?:[a-z0-9-]+/)?)?index\.html', requested):
            requested = requested.removesuffix('index.html')
        if requested in (f'/{DEFAULT_LANGUAGE}', f'/{DEFAULT_LANGUAGE}/'):
            requested = '/'
        if requested != scope['path']:
            return RedirectResponse(requested + suffix, status_code=301)
        try:
            response = await super().get_response(path, scope)
            if response.status_code != 404:
                # The production Nginx processes the same SSI includes. This keeps local previews equivalent.
                if isinstance(response, FileResponse) and str(response.path).endswith('.html'):
                    markup = await asyncio.to_thread(Path(response.path).read_text, encoding='utf-8')
                    return HTMLResponse(SSI.sub(lambda m: ad_store.render(m[1], m[2]), markup), status_code=response.status_code)
                return response
        except StarletteHTTPException as exc:
            if exc.status_code != 404:
                raise
        return self.not_found(path)

    def not_found(self, path):
        lang = path.replace('\\', '/').lstrip('/').split('/')[0]
        if lang not in ('en', 'ru', 'de', 'es', 'fr', 'pt', 'tr', 'pl', 'id', 'hi', 'it'):
            lang = 'en'
        return FileResponse(DIST / lang / '404' / 'index.html', status_code=404, media_type='text/html')

app.mount('/', LocalizedStatic(directory=DIST, html=True, check_dir=False), name='site')
