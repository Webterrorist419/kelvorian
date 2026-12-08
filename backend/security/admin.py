import hashlib
import hmac
import os
import secrets
import time
from collections import OrderedDict
from dataclasses import dataclass

from fastapi import HTTPException, Request

from backend.security.limits import RateLimiter
from backend.security.passwords import verify_password

@dataclass
class Session:
    csrf: str
    created: float
    used: float

class AdminAuth:
    def __init__(self):
        self.username = os.getenv('ADMIN_USERNAME', 'admin')
        self.password_hash = os.getenv('ADMIN_PASSWORD_HASH', '')
        self.secure = os.getenv('ADMIN_COOKIE_SECURE', '1') != '0'
        self.origin = os.getenv('PUBLIC_ORIGIN', 'https://kelvorian.com').rstrip('/')
        self.cookie = '__Host-kelvorian_admin' if self.secure else 'kelvorian_admin_dev'
        self.sessions = OrderedDict()
        self.login_limit = RateLimiter(5, 60, 10000)
        self.global_limit = RateLimiter(30, 60, 1)

    def check_origin(self, request: Request):
        origin = request.headers.get('origin')
        if origin and origin.rstrip('/') != self.origin:
            raise HTTPException(403, 'Недопустимый источник запроса.')

    def login(self, username: str, password: str, address: str):
        if not self.password_hash:
            raise HTTPException(503, 'Кабинет не настроен. Задайте пароль администратора в установщике.')
        if not self.login_limit.allow(address) or not self.global_limit.allow('all'):
            raise HTTPException(429, 'Слишком много попыток входа. Подождите минуту.')
        valid = verify_password(password, self.password_hash)
        if not hmac.compare_digest(username.encode('utf-8'), self.username.encode('utf-8')) or not valid:
            raise HTTPException(401, 'Неверный логин или пароль.')
        now = time.monotonic()
        self.prune(now)
        token = secrets.token_urlsafe(32)
        session = Session(secrets.token_urlsafe(32), now, now)
        if len(self.sessions) >= 20: self.sessions.popitem(last=False)
        self.sessions[hashlib.sha256(token.encode()).digest()] = session
        return token, session

    def prune(self, now):
        for key, session in list(self.sessions.items()):
            if now - session.created >= 28800 or now - session.used >= 1800:
                del self.sessions[key]

    def require(self, request: Request, *, write=False):
        now = time.monotonic()
        self.prune(now)
        token = request.cookies.get(self.cookie, '')
        session = self.sessions.get(hashlib.sha256(token.encode()).digest()) if len(token) < 256 else None
        if not session: raise HTTPException(401, 'Войдите в кабинет администратора.')
        if write:
            self.check_origin(request)
            csrf = request.headers.get('x-csrf-token', '')
            if not hmac.compare_digest(csrf.encode('utf-8'), session.csrf.encode('utf-8')):
                raise HTTPException(403, 'Сессия устарела. Обновите страницу и повторите действие.')
        session.used = now
        return session

    def logout(self, request):
        token = request.cookies.get(self.cookie, '')
        self.sessions.pop(hashlib.sha256(token.encode()).digest(), None)
