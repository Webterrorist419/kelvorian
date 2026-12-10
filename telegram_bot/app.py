import copy
import re
import secrets
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit

from telegram_bot.transport import BotError

POSITIONS = {'header': 'Под шапкой', 'categories': 'Под каталогом', 'results': 'Под инструментом', 'sidebar': 'Рядом со справкой', 'footer': 'Перед подвалом'}
MOSCOW = timezone(timedelta(hours=3))

def button(text, data): return {'text': text, 'callback_data': data}

class AdministratorBot:
    def __init__(self, telegram, site, owner_id, origin, *, clock=time.monotonic):
        self.telegram, self.site = telegram, site
        self.owner = int(owner_id)
        self.origin, self.clock = origin.rstrip('/'), clock
        self.flow = None

    def send(self, text, rows=None): return self.telegram.send(self.owner, text, rows)

    def menu(self):
        notifications = self.site.call('notifications/settings')['enabled']
        self.send('Kelvorian — кабинет администратора\n\nАналитика считает активные сессии: видимая страница не менее 3 секунд и действие человека. Известные боты исключаются.\n\nУведомления о новых посещениях: ' + ('включены' if notifications else 'выключены'), [
            [button('Статистика за сегодня', 'stats:1'), button('За 7 дней', 'stats:7')],
            [button('За 30 дней', 'stats:30'), button('Реклама', 'ads:0')],
            [button('Настроить уведомления', 'notifications')],
            [{'text': 'Открыть сайт', 'url': self.origin + '/ru/'}],
        ])

    def settings(self):
        enabled = self.site.call('notifications/settings')['enabled']
        self.send('Уведомления о посещениях ' + ('включены.' if enabled else 'выключены.') + '\nОдно уведомление на новую подтверждённую сессию. Переходы между страницами в течение 30 минут не создают новую сессию.', [
            [button('Выключить уведомления' if enabled else 'Включить уведомления', 'notify:0' if enabled else 'notify:1')],
            [button('Главное меню', 'menu')],
        ])

    def stats(self, days):
        data = self.site.call('analytics?days=' + str(days))
        text = f'Статистика · {"сегодня" if days == 1 else str(days) + " дней"} · UTC+3\n\nАктивных посещений: {data["visits"]}\nПросмотров страниц: {data["pageviews"]}\n'
        text += '\nПопулярные страницы:\n' + ('\n'.join(f'{item["views"]} · {item["path"]}' for item in data['pages'][:7]) or 'Пока нет подтверждённых посещений.')
        text += '\n\nИсточники переходов:\n' + ('\n'.join(f'{item["visits"]} · {item["source"]}' for item in data['sources'][:7]) or 'Пока нет данных.')
        text += '\n\nИспользованные инструменты (успехи / посещения / ошибки):\n' + ('\n'.join(f'{item["name"]}: {item["uses"]} / {item["visits"]} / {item["errors"]}' for item in data.get('tools', [])[:10]) or 'Успешных операций пока нет.')
        text += '\n\nНаборы инструментов за посещение:\n' + ('\n'.join(f'{item["visits"]} · ' + ', '.join(item['names'][:5]) + ('…' if len(item['names']) > 5 else '') for item in data.get('combinations', [])[:4]) or 'Пока нет данных.')
        for key, label in [('browsers','Браузеры'), ('devices','Устройства'), ('countries','Страны по IP')]:
            text += '\n\n' + label + ':\n' + ('\n'.join(f'{item["visits"]} · {item["name"]}' for item in data.get(key, [])[:4]) or 'Пока нет данных.')
        text += '\n\nIP Geolocation by DB-IP: https://db-ip.com · страна приблизительная; VPN меняет результат.'
        text += '\n\nОтсеиваются известные поисковые боты, предпросмотры ссылок и автоматические запросы. Быстрые уходы и посещения без активности не считаются.'
        self.send(text, [[button('Сегодня', 'stats:1'), button('7 дней', 'stats:7'), button('30 дней', 'stats:30')], [button('Главное меню', 'menu')]])

    def ads(self, page=0):
        config = self.site.call('ads')
        total = len(config['ads']); page = max(0, min(page, max(0, (total - 1) // 5)))
        selected = config['ads'][page * 5:page * 5 + 5]
        text = 'Реклама · общий показ ' + ('включён' if config['enabled'] else 'выключен') + f'\nОбъявлений: {total}\n\n'
        text += '\n'.join(('✓ ' if ad['enabled'] else '○ ') + ad['title'] for ad in selected) or 'Добавьте первое объявление.'
        rows = [[button(ad['title'][:45], 'ad:' + ad['id'])] for ad in selected]
        if total > 5:
            rows.append([button('Предыдущие', 'ads:' + str(max(0, page - 1))), button('Следующие', 'ads:' + str(page + 1))])
        rows += [[button('Добавить объявление', 'new')], [button('Выключить всю рекламу' if config['enabled'] else 'Включить всю рекламу', 'global:0' if config['enabled'] else 'global:1')], [button('Главное меню', 'menu')]]
        self.send(text, rows)

    def creative(self, identifier):
        config = self.site.call('ads')
        ad = next((ad for ad in config['ads'] if ad['id'] == identifier), None)
        if not ad: raise BotError('Объявление уже удалено. Откройте список заново.')
        self.send(f'{ad["title"]}\n\n{ad["text"]}\n\n{ad["url"]}\nМесто: {POSITIONS[ad["position"]]}\nБаннер: {"есть" if ad["image"] else "нет"}\nПоказ: {"включён" if ad["enabled"] else "выключен"}', [
            [button('Заголовок', 'edit:title:' + identifier), button('Текст', 'edit:text:' + identifier)],
            [button('Ссылка', 'edit:url:' + identifier), button('Место показа', 'edit:position:' + identifier)],
            [button('Баннер', 'edit:image:' + identifier)],
            [button('Выключить' if ad['enabled'] else 'Включить', 'toggle:' + identifier), button('Удалить', 'delete:' + identifier)],
            [button('К списку', 'ads:0')],
        ])

    def begin(self, identifier=None, field=None):
        config = self.site.call('ads')
        ad = next((copy.deepcopy(ad) for ad in config['ads'] if ad['id'] == identifier), None) if identifier else {'id': secrets.token_hex(16), 'title': '', 'text': '', 'url': '', 'image': '', 'position': 'header', 'enabled': True}
        if identifier and not ad: raise BotError('Объявление уже удалено.')
        self.flow = {'config': config, 'ad': ad, 'new': identifier is None, 'step': field or 'title', 'expires': self.clock() + 1800}
        self.prompt()

    def prompt(self):
        step = self.flow['step']
        prompts = {'title': 'Пришлите заголовок, до 100 символов.', 'text': 'Пришлите описание, до 280 символов. Для объявления без описания отправьте «-».', 'url': 'Пришлите ссылку перехода HTTPS, например https://example.com/offer.', 'position': 'Выберите место показа.', 'image': 'Пришлите баннер как фото или файл PNG, JPEG, WebP до 8 МБ. Для объявления без баннера нажмите кнопку ниже.'}
        rows = []
        if step == 'position': rows = [[button(label, 'position:' + key)] for key, label in POSITIONS.items()]
        if step == 'image': rows = [[button('Без баннера', 'noimage')]]
        rows.append([button('Отменить', 'cancel')])
        self.send(prompts[step] + '\n/cancel — отмена', rows)

    def save_flow(self):
        flow = self.flow
        config, ad = flow['config'], flow['ad']
        index = next((i for i, existing in enumerate(config['ads']) if existing['id'] == ad['id']), None)
        if index is None: config['ads'].append(ad)
        else: config['ads'][index] = ad
        result = self.site.call('ads', method='PUT', data=config)
        self.flow = None
        self.send('Объявление сохранено.' + ('' if result['enabled'] else ' Общий показ рекламы сейчас выключен.'), [[button('Открыть объявление', 'ad:' + ad['id'])], [button('К списку', 'ads:0')]])

    def advance(self, value):
        flow = self.flow; step = flow['step']
        flow['ad'][step] = value
        if not flow['new']: self.save_flow(); return
        order = ['title', 'text', 'url', 'position', 'image']
        if step != 'image': flow['step'] = order[order.index(step) + 1]; self.prompt(); return
        flow['step'] = 'confirm'
        ad = flow['ad']
        self.send(f'Проверьте объявление:\n\n{ad["title"]}\n{ad["text"]}\n{ad["url"]}\n\nМесто: {POSITIONS[ad["position"]]}\nБаннер: {"есть" if ad["image"] else "нет"}', [[button('Сохранить объявление', 'publish')], [button('Отменить', 'cancel')]])

    def input(self, message):
        if not self.flow: self.menu(); return
        step, text = self.flow['step'], (message.get('text') or '').strip()
        if step == 'title':
            if not 1 <= len(text) <= 100: raise BotError('Заголовок должен содержать от 1 до 100 символов.')
            self.advance(text)
        elif step == 'text':
            if not text or len(text) > 280: raise BotError('Пришлите описание до 280 символов или «-».')
            self.advance('' if text == '-' else text)
        elif step == 'url':
            try:
                url = urlsplit(text)
                valid = url.scheme == 'https' and url.hostname and not url.username and not url.password and url.port in (None, 443)
            except ValueError: valid = False
            if not valid or len(text) > 2048 or any(c.isspace() or c == '\\' for c in text): raise BotError('Нужна корректная ссылка HTTPS без логина и пароля.')
            self.advance(text)
        elif step == 'position': self.prompt()
        elif step == 'image':
            if text == '/skip': self.advance(''); return
            body, kind = self.telegram.image(message)
            uploaded = self.site.call('upload', method='POST', image=body, content_type=kind)
            self.advance(uploaded['url'])
        else: self.send('Нажмите «Сохранить объявление» или /cancel.')

    def callback(self, data):
        if data == 'menu': self.flow = None; self.menu()
        elif data == 'notifications': self.settings()
        elif data in ('notify:0', 'notify:1'):
            self.site.call('notifications/settings', method='PUT', data={'enabled': data.endswith('1')}); self.settings()
        elif data in ('stats:1', 'stats:7', 'stats:30'): self.stats(int(data.split(':')[1]))
        elif re.fullmatch(r'ads:\d{1,3}', data): self.ads(int(data.split(':')[1]))
        elif data == 'new': self.begin()
        elif data == 'cancel': self.flow = None; self.send('Изменения отменены.'); self.ads()
        elif data == 'publish':
            if self.flow and self.flow['step'] == 'confirm': self.save_flow()
            else: self.send('Черновик уже закрыт. Откройте список объявлений.'); self.ads()
        elif data.startswith('position:') and data.split(':', 1)[1] in POSITIONS:
            if self.flow and self.flow['step'] == 'position': self.advance(data.split(':', 1)[1])
        elif data == 'noimage':
            if self.flow and self.flow['step'] == 'image': self.advance('')
        elif data in ('global:0', 'global:1'):
            config = self.site.call('ads'); config['enabled'] = data.endswith('1'); self.site.call('ads', method='PUT', data=config); self.ads()
        elif re.fullmatch(r'edit:(?:title|text|url|position|image):[a-f0-9]{32}', data):
            _, field, identifier = data.split(':'); self.begin(identifier, field)
        elif re.fullmatch(r'(?:ad|toggle|delete|remove):[a-f0-9]{32}', data):
            action, identifier = data.split(':')
            if action == 'ad': self.creative(identifier)
            elif action == 'delete': self.send('Удалить это объявление с сайта?', [[button('Да, удалить', 'remove:' + identifier)], [button('Оставить', 'ad:' + identifier)]])
            else:
                config = self.site.call('ads'); ad = next((item for item in config['ads'] if item['id'] == identifier), None)
                if not ad: raise BotError('Объявление уже удалено.')
                if action == 'toggle': ad['enabled'] = not ad['enabled']
                else: config['ads'] = [item for item in config['ads'] if item['id'] != identifier]
                self.site.call('ads', method='PUT', data=config)
                if action == 'toggle': self.creative(identifier)
                else: self.ads()
        else: self.menu()

    def handle(self, update):
        callback = update.get('callback_query')
        message = callback.get('message', {}) if callback else update.get('message', {})
        sender = callback.get('from', {}) if callback else message.get('from', {})
        if message.get('chat', {}).get('type') != 'private': return
        if sender.get('id') != self.owner or message.get('chat', {}).get('id') != self.owner: return
        if self.flow and self.flow['expires'] < self.clock(): self.flow = None
        try:
            if callback:
                self.telegram.call('answerCallbackQuery', callback_query_id=callback['id'])
                self.callback(callback.get('data', ''))
            else:
                command = (message.get('text') or '').split(' ', 1)[0].split('@')[0]
                if command in ('/start', '/help'): self.flow = None; self.menu()
                elif command == '/stats': self.stats(1)
                elif command == '/ads': self.flow = None; self.ads()
                elif command == '/newad': self.begin()
                elif command == '/notifications': self.settings()
                elif command == '/id': self.send('Ваш Telegram ID: ' + str(self.owner))
                elif command == '/cancel': self.flow = None; self.send('Изменения отменены.'); self.menu()
                else: self.input(message)
        except BotError as error: self.send(str(error), [[button('К списку объявлений', 'ads:0')], [button('Главное меню', 'menu')]])

    def deliver_notifications(self):
        if not self.site.call('notifications/settings')['enabled']: return 0
        count = 0
        for item in self.site.call('notifications')['items']:
            if not self.site.call('notifications/settings')['enabled']: break
            date = datetime.fromtimestamp(item['created'], MOSCOW).strftime('%d.%m.%Y %H:%M:%S')
            tools = '\nИнструменты: ' + ', '.join(item['tools']) if item.get('tools') else ''
            self.send(f'Новое посещение Kelvorian\n\nВремя: {date} · UTC+3\nСтраница: {item["path"]}\nИсточник: {item["source"]}\nБраузер: {item.get("browser") or "Не определено"}\nУстройство: {item.get("device") or "Не определено"}\nСтрана по IP: {item.get("country") or "Не определено"}{tools}\n\nПосещение подтверждено активностью в браузере.\nСтрана приблизительная; при VPN — страна выходного адреса.\nIP Geolocation by DB-IP: https://db-ip.com', [[button('Настроить уведомления', 'notifications')]])
            self.site.call('notifications/' + item['id'] + '/ack', method='POST', data={})
            count += 1
            time.sleep(1.1)
        return count
