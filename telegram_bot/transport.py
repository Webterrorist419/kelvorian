import json
import re
import urllib.error
import urllib.request

MAX_IMAGE = 8 * 1024 * 1024

class BotError(Exception):
    def __init__(self, message, *, retry_after=0):
        super().__init__(message)
        self.retry_after = retry_after

class Telegram:
    def __init__(self, token, *, opener=urllib.request.urlopen):
        self.token, self.opener = token, opener

    def call(self, method, **data):
        request = urllib.request.Request('https://api.telegram.org/bot' + self.token + '/' + method,
            data=json.dumps(data, ensure_ascii=False).encode(), headers={'Content-Type': 'application/json'})
        try:
            with self.opener(request, timeout=35) as response: result = json.loads(response.read(2 * 1024 * 1024))
        except urllib.error.HTTPError as error:
            try: result = json.loads(error.read(4096))
            except ValueError: result = {}
        except (OSError, ValueError): raise BotError('Нет связи с Telegram. Повторите действие позже.') from None
        if not result.get('ok'):
            raise BotError('Telegram не выполнил запрос. Повторите действие позже.', retry_after=int(result.get('parameters', {}).get('retry_after', 0)))
        return result['result']

    def send(self, chat, text, rows=None):
        data = {'chat_id': chat, 'text': text[:4000], 'link_preview_options': {'is_disabled': True}}
        if rows is not None: data['reply_markup'] = {'inline_keyboard': rows}
        return self.call('sendMessage', **data)

    def image(self, message):
        photos, document = message.get('photo') or [], message.get('document') or {}
        item = photos[-1] if photos else document
        kind = 'image/jpeg' if photos else document.get('mime_type', '')
        if not item or kind not in ('image/png', 'image/jpeg', 'image/webp'):
            raise BotError('Пришлите баннер как фото или файл PNG, JPEG, WebP.')
        if int(item.get('file_size', 0)) > MAX_IMAGE: raise BotError('Баннер должен быть не больше 8 МБ.')
        file = self.call('getFile', file_id=item['file_id'])
        path = file.get('file_path', '')
        if not re.fullmatch(r'[A-Za-z0-9_./-]+', path) or '..' in path.split('/') or path.startswith('/'):
            raise BotError('Telegram вернул некорректный путь баннера.')
        if int(file.get('file_size', 0)) > MAX_IMAGE: raise BotError('Баннер должен быть не больше 8 МБ.')
        try:
            with self.opener('https://api.telegram.org/file/bot' + self.token + '/' + path, timeout=20) as response:
                body = response.read(MAX_IMAGE + 1)
        except OSError: raise BotError('Не удалось скачать баннер из Telegram.') from None
        if len(body) > MAX_IMAGE: raise BotError('Баннер должен быть не больше 8 МБ.')
        return body, kind

class Site:
    def __init__(self, key, *, opener=urllib.request.urlopen):
        self.key, self.opener = key, opener

    def call(self, path, *, method='GET', data=None, image=None, content_type=None):
        headers = {'X-Kelvorian-Bot-Key': self.key}
        body = None
        if image is not None: body = image; headers['Content-Type'] = content_type
        elif data is not None: body = json.dumps(data, ensure_ascii=False).encode(); headers['Content-Type'] = 'application/json'
        request = urllib.request.Request('http://127.0.0.1:8081/api/internal/telegram/' + path, data=body, headers=headers, method=method)
        try:
            with self.opener(request, timeout=20) as response: return json.loads(response.read(1024 * 1024))
        except urllib.error.HTTPError as error:
            try: message = json.loads(error.read(4096)).get('error', '')
            except ValueError: message = ''
            if error.code == 409: raise BotError('Объявления уже изменены в кабинете или другой команде. Откройте список заново.') from None
            raise BotError(message or 'Сайт не выполнил действие. Повторите запрос.') from None
        except (OSError, ValueError): raise BotError('API сайта пока недоступен. Повторите запрос позже.') from None
