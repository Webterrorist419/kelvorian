import asyncio
import ipaddress
import json
import os
import re
from pathlib import Path

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, HTMLResponse, RedirectResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.staticfiles import StaticFiles

from backend.security.limits import RateLimiter
from backend.security.admin import AdminAuth
from backend.security.proxy import client_ip, parse_networks
from backend.services.certificates import check_certificate
from backend.services.dns import query_records
from backend.services.advertising import AdStore, AdConfig

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / 'dist'
TRUSTED_PROXIES = parse_networks(os.getenv('TRUSTED_PROXIES', ''))
limiter = RateLimiter(limit=int(os.getenv('API_RATE_LIMIT', '30')))
slots = asyncio.Semaphore(int(os.getenv('API_CONCURRENCY', '8')))
app = FastAPI(title='Kelvorian API', docs_url=None, redoc_url=None, openapi_url=None)
CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'"
admin_auth = AdminAuth()
ad_store = AdStore(os.getenv('KELVORIAN_DATA_DIR', str(ROOT / '.local-data')))

def observed_ip(request: Request):
    peer = request.client.host if request.client else '127.0.0.1'
    return client_ip(peer, request.headers.get('x-forwarded-for'), TRUSTED_PROXIES)

@app.middleware('http')
async def security(request: Request, call_next):
    is_api = request.url.path.startswith('/api/')
    is_admin = request.url.path.startswith(('/admin', '/api/admin'))
    if is_api and not limiter.allow(observed_ip(request)):
        response = JSONResponse({'error': 'rateLimit'}, status_code=429, headers={'Retry-After': '60'})
    else:
        try:
            response = await call_next(request)
        except Exception:
            if not is_api:
                raise
            # Never expose request data or allow an unexpected API failure to be cached.
            response = JSONResponse({'error': 'apiError'}, status_code=502)
    response.headers['Content-Security-Policy'] = CSP.replace("frame-ancestors 'self'", "frame-ancestors 'none'") if is_admin else CSP
    response.headers['X-Content-Type-Options'] = 'nosniff'
    response.headers['Referrer-Policy'] = 'no-referrer'
    response.headers['Permissions-Policy'] = 'camera=(), microphone=(), geolocation=()'
    if is_admin:
        response.headers['X-Robots-Tag'] = 'noindex, nofollow, noarchive'
    if is_api or is_admin or request.url.path.startswith('/_ads/'):
        response.headers['Cache-Control'] = 'no-store, private'
        response.headers['CDN-Cache-Control'] = 'no-store'
        response.headers['Surrogate-Control'] = 'no-store'
    elif request.url.path.startswith('/assets/'):
        response.headers['Cache-Control'] = 'public, max-age=31536000, immutable' if '-' in Path(request.url.path).name and not request.url.path.startswith('/assets/fonts/') else 'public, max-age=86400'
    else:
        response.headers['Cache-Control'] = 'no-cache'
    return response

@app.exception_handler(HTTPException)
async def handle_http(_request, exc):
    return JSONResponse({'error': exc.detail if isinstance(exc.detail, str) else 'apiError'}, status_code=exc.status_code)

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
    return {'ip': str(parsed), 'version': parsed.version}

@app.get('/api/dns')
async def dns(domain: str = Query(min_length=1, max_length=253), type: str = Query(default='A', max_length=8)):
    return await limited(lambda: query_records(domain, type.upper()))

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

@app.put('/api/admin/ads')
async def admin_save_ads(request: Request):
    admin_auth.require(request, write=True)
    try: config = AdConfig.model_validate(await small_json(request))
    except ValueError: raise HTTPException(400, 'Проверьте поля объявления, ссылку HTTPS и место показа.') from None
    return await asyncio.to_thread(ad_store.save, config)

@app.post('/api/admin/upload')
async def admin_upload(request: Request):
    admin_auth.require(request, write=True)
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
        lang = path.replace('\\', '/').lstrip('/').split('/')[0]
        if lang not in ('en', 'ru', 'de', 'es', 'fr', 'pt', 'tr', 'pl', 'id', 'hi'):
            lang = 'en'
        return FileResponse(DIST / lang / '404' / 'index.html', status_code=404, media_type='text/html')

app.mount('/', LocalizedStatic(directory=DIST, html=True, check_dir=False), name='site')
