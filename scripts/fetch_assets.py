"""Получить закреплённые публичные модели и данные; никакого пользовательского ввода."""
import concurrent.futures
import gzip
import hashlib
import json
import os
import shutil
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def prepare(entry):
    cache = ROOT / '.asset-cache' / entry['sha256']
    def valid(path):
        return path.is_file() and path.stat().st_size == entry['size'] and hashlib.sha256(path.read_bytes()).hexdigest() == entry['sha256']
    if not valid(cache):
        cache.parent.mkdir(exist_ok=True)
        for attempt in range(3):
            temporary = None
            try:
                with urllib.request.urlopen(urllib.request.Request(entry['url'], headers={'User-Agent': 'Kelvorian-assets/1'}), timeout=45) as response, tempfile.NamedTemporaryFile(dir=cache.parent, delete=False) as file:
                    temporary = Path(file.name)
                    total = 0
                    while chunk := response.read(1024 * 1024):
                        total += len(chunk)
                        if total > entry['size']: raise ValueError('Размер ресурса не совпадает с закреплённым.')
                        file.write(chunk)
                if not valid(temporary): raise ValueError('Контрольная сумма ресурса не совпадает.')
                os.replace(temporary, cache)
                break
            except Exception:
                if temporary and temporary.exists(): temporary.unlink()
                if attempt == 2: raise
                time.sleep(attempt + 1)
    target = Path(entry['resolved'])
    if entry.get('gzip'):
        with gzip.open(cache, 'rb') as source, target.open('wb') as output: shutil.copyfileobj(source, output)
    else: shutil.copyfile(cache, target)
    return entry['target']


def main():
    entries = json.loads((ROOT / 'scripts/assets.lock.json').read_text('utf-8'))['assets']
    for entry in entries:
        target = (ROOT / entry['target']).resolve()
        if not target.is_relative_to(ROOT) or entry['target'].startswith(('/', '\\')): raise ValueError('Неверный путь ресурса.')
        target.parent.mkdir(parents=True, exist_ok=True)
        entry['resolved'] = str(target)
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        for target in pool.map(prepare, entries): print('Ресурс подготовлен: ' + target, flush=True)


if __name__ == '__main__': main()
