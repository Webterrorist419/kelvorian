import io

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend import main
from backend.services.advertising import AdStore
from backend.services.analytics import Analytics
from telegram_bot.app import AdministratorBot
from telegram_bot.transport import BotError, Telegram

OWNER = 123456789
KEY = 'local-test-internal-key'

class Messages:
    def __init__(self): self.sent, self.calls = [], []
    def send(self, chat, text, rows=None): self.sent.append((chat, text, rows)); return {'message_id': len(self.sent)}
    def call(self, method, **data): self.calls.append((method, data)); return True
    def image(self, _message):
        output = io.BytesIO(); Image.new('RGB', (40, 20), '#c99f48').save(output, 'PNG')
        return output.getvalue(), 'image/png'

class LocalSite:
    def __init__(self, client): self.client, self.calls = client, []
    def call(self, path, *, method='GET', data=None, image=None, content_type=None):
        self.calls.append((method, path))
        headers = {'X-Kelvorian-Bot-Key': KEY}
        arguments = {'json': data} if data is not None else {}
        if image is not None: arguments = {'content': image}; headers['Content-Type'] = content_type
        response = self.client.request(method, '/api/internal/telegram/' + path, headers=headers, **arguments)
        if response.status_code != 200: raise BotError(response.json()['error'])
        return response.json()

@pytest.fixture
def bot(tmp_path, monkeypatch):
    monkeypatch.setenv('TELEGRAM_INTERNAL_KEY', KEY)
    store = AdStore(tmp_path / 'data')
    analytics = Analytics(store.directory, tmp_path, 'https://testserver', secret='test', notify=True)
    monkeypatch.setattr(main, 'ad_store', store)
    monkeypatch.setattr(main, 'analytics', analytics)
    with TestClient(main.app, base_url='http://127.0.0.1', client=('127.0.0.1', 40000)) as client:
        telegram = Messages(); site = LocalSite(client)
        yield AdministratorBot(telegram, site, OWNER, 'https://testserver'), telegram, site, store, analytics, client

def message(bot, text=None, *, user=OWNER, private=True, photo=False):
    value = {'from': {'id': user}, 'chat': {'id': user, 'type': 'private' if private else 'group'}}
    if text is not None: value['text'] = text
    if photo: value['photo'] = [{'file_id': 'test-photo'}]
    bot.handle({'message': value})

def callback(bot, data, *, user=OWNER):
    bot.handle({'callback_query': {'id': 'callback', 'from': {'id': user}, 'data': data, 'message': {'chat': {'id': user, 'type': 'private'}}}})

def new_ad(bot, *, image=True):
    message(bot, '/newad'); message(bot, 'Заголовок из Telegram'); message(bot, 'Описание предложения')
    message(bot, 'https://example.com/offer'); callback(bot, 'position:results')
    if image: message(bot, photo=True)
    else: callback(bot, 'noimage')
    callback(bot, 'publish')

def test_only_configured_telegram_id_in_private_chat_can_use_bot(bot):
    app, telegram, site, *_ = bot
    for text in ('/start', '/stats', '/ads', '/newad', '/notifications'): message(app, text, user=99999)
    callback(app, 'global:1', user=99999); message(app, '/stats', private=False)
    assert not telegram.sent and not site.calls
    message(app, '/start')
    assert telegram.sent and all(chat == OWNER for chat, *_ in telegram.sent)

def test_creation_upload_edit_toggle_and_confirmed_delete_use_same_store_as_site(bot):
    app, telegram, site, store, analytics, _ = bot
    new_ad(app)
    config = store.read(); assert len(config['ads']) == 1
    ad = config['ads'][0]; identifier = ad['id']
    assert ad['position'] == 'results' and ad['image'].endswith('.webp')
    callback(app, 'global:1')
    assert 'Заголовок из Telegram' in store.render('ru', 'results')
    callback(app, 'edit:title:' + identifier); message(app, 'Исправлено в Telegram')
    assert store.read()['ads'][0]['title'] == 'Исправлено в Telegram'
    callback(app, 'toggle:' + identifier); assert not store.read()['ads'][0]['enabled']
    callback(app, 'delete:' + identifier); assert len(store.read()['ads']) == 1
    callback(app, 'remove:' + identifier); assert store.read()['ads'] == []

def test_notifications_can_be_disabled_and_enabled_and_choice_survives_restart(bot, monkeypatch):
    app, telegram, site, store, analytics, _ = bot
    callback(app, 'notify:0'); assert not analytics.notification_settings()['enabled']
    restored = Analytics(store.directory, analytics.dist, analytics.origin, secret='test', notify=True)
    assert not restored.notification_settings()['enabled']
    callback(app, 'notify:1'); assert restored.notification_settings()['enabled']
    analytics.record('test-event', {'browser': 'test-browser', 'source': 'search.example', 'path': '/ru/qr/'})
    monkeypatch.setattr('telegram_bot.app.time.sleep', lambda _: None)
    assert app.deliver_notifications() == 1
    assert app.deliver_notifications() == 0
    assert any('Новое посещение' in text and 'search.example' in text for _, text, _ in telegram.sent)
    callback(app, 'notify:0')
    analytics.record('second-event', {'browser': 'another-browser', 'source': 'Прямой переход', 'path': '/ru/'})
    assert app.deliver_notifications() == 0

def test_cancel_invalid_url_and_concurrent_edit_never_publish_partial_changes(bot):
    app, telegram, _, store, *_ = bot
    message(app, '/newad'); message(app, 'Черновик'); message(app, '-'); message(app, 'javascript:alert(1)')
    assert store.read()['ads'] == [] and app.flow['step'] == 'url'
    message(app, '/cancel'); assert app.flow is None and store.read()['ads'] == []
    new_ad(app, image=False)
    identifier = store.read()['ads'][0]['id']
    callback(app, 'edit:title:' + identifier)
    config = store.read(); config['ads'][0]['title'] = 'Изменено в веб-кабинете'
    from backend.services.advertising import AdConfig
    store.save(AdConfig.model_validate(config))
    message(app, 'Устаревший черновик')
    assert store.read()['ads'][0]['title'] == 'Изменено в веб-кабинете'

def test_private_api_cannot_be_accessed_over_public_peer_or_with_wrong_key(bot):
    *_, client = bot
    assert client.get('/api/internal/telegram/ads').status_code == 404
    assert client.get('/api/internal/telegram/ads', headers={'X-Kelvorian-Bot-Key': 'wrong'}).status_code == 404
    with TestClient(main.app, base_url='http://127.0.0.1', client=('203.0.113.40', 40000)) as external:
        assert external.get('/api/internal/telegram/ads', headers={'X-Kelvorian-Bot-Key': KEY, 'X-Forwarded-For': '127.0.0.1'}).status_code == 404

def test_telegram_transport_does_not_expose_token_in_errors():
    token = '123456789:' + 'test-only-not-a-real-secret'
    def offline(*_args, **_kwargs): raise OSError('private URL with ' + token)
    telegram = Telegram(token, opener=offline)
    with pytest.raises(BotError) as error: telegram.call('getUpdates')
    assert token not in str(error.value)
