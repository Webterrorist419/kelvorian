"""Long polling and a durable notification outbox. No public webhook is required."""
import json
import logging
import os
import signal
import threading
from pathlib import Path

from telegram_bot.app import AdministratorBot
from telegram_bot.transport import Telegram, Site, BotError

def main():
    logging.basicConfig(level=logging.INFO, format='%(asctime)s %(message)s')
    token = os.getenv('TELEGRAM_BOT_TOKEN', '')
    owner = os.getenv('TELEGRAM_ADMIN_ID', '')
    key = os.getenv('TELEGRAM_INTERNAL_KEY', '')
    if not token or not owner.isdecimal() or int(owner) < 1 or not key:
        logging.error('Бот не настроен. Укажите токен и Telegram ID администратора через установщик.')
        return 1
    directory = Path(os.getenv('KELVORIAN_DATA_DIR', '/var/lib/kelvorian'))
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    # systemd runs one process. A file lock also prevents an accidental second poller.
    import fcntl
    lock = (directory / 'telegram.lock').open('a')
    try: fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        logging.error('Бот уже запущен другим процессом.'); return 1
    stop = threading.Event()
    for sig in (signal.SIGTERM, signal.SIGINT): signal.signal(sig, lambda *_: stop.set())
    telegram, site = Telegram(token), Site(key)
    app = AdministratorBot(telegram, site, int(owner), os.getenv('PUBLIC_ORIGIN', 'https://kelvorian.com'))
    offset_file = directory / 'telegram-offset.json'
    bot_id = token.split(':', 1)[0]
    try:
        saved = json.loads(offset_file.read_text('utf-8'))
        offset = int(saved.get('offset', 0)) if saved.get('bot_id') == bot_id else 0
    except (OSError, ValueError): offset = 0
    def notify():
        while not stop.is_set():
            try: app.deliver_notifications()
            except BotError as error: stop.wait(max(5, min(120, error.retry_after)))
            except Exception: logging.warning('Не удалось отправить уведомление. Повторю позже.')
            stop.wait(2)
    worker = None
    try:
        while not stop.is_set():
            try:
                telegram.call('deleteWebhook', drop_pending_updates=False)
                telegram.call('setMyCommands', commands=[{'command': command, 'description': description} for command, description in [('start', 'Главное меню'), ('stats', 'Аналитика посещений'), ('ads', 'Управление рекламой'), ('newad', 'Новое объявление'), ('notifications', 'Настройка уведомлений'), ('cancel', 'Отменить ввод')]])
                break
            except BotError as error:
                logging.warning('Telegram пока недоступен. Повторю подключение.')
                stop.wait(max(5, min(120, error.retry_after)))
        worker = threading.Thread(target=notify, daemon=True); worker.start()
        logging.info('Администраторский бот Kelvorian запущен.')
        while not stop.is_set():
            try:
                for update in telegram.call('getUpdates', offset=offset, timeout=20, allowed_updates=['message', 'callback_query']):
                    if stop.is_set(): break
                    try: app.handle(update)
                    except Exception: logging.warning('Не удалось обработать сообщение. Повторите команду в боте.')
                    offset = max(offset, int(update['update_id']) + 1)
                    temporary = offset_file.with_suffix('.tmp')
                    temporary.write_text(json.dumps({'offset': offset, 'bot_id': bot_id}), 'utf-8')
                    os.chmod(temporary, 0o600); os.replace(temporary, offset_file)
            except BotError as error:
                logging.warning('Нет связи с Telegram. Повторю подключение.')
                stop.wait(max(5, min(120, error.retry_after)))
    finally:
        stop.set()
        if worker: worker.join(timeout=3)
        lock.close()
    return 0

if __name__ == '__main__': raise SystemExit(main())
