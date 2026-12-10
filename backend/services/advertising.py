"""First-party advertisements, persisted independently of application releases."""
import copy
import html
import io
import json
import os
import re
import secrets
import tempfile
import threading
import warnings
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from fastapi import HTTPException
from PIL import Image, ImageOps, UnidentifiedImageError
from pydantic import BaseModel, ConfigDict, Field, field_validator

POSITIONS = ('header', 'categories', 'results', 'sidebar', 'footer')
IMAGE_NAME = re.compile(r'[a-f0-9]{32}\.webp\Z')
LANGUAGES = ('en', 'ru', 'de', 'es', 'fr', 'pt', 'tr', 'pl', 'id', 'hi', 'it')
AD_LABELS = dict(zip(LANGUAGES, ('Advertisement', 'Реклама', 'Werbung', 'Publicidad', 'Publicité', 'Publicidade', 'Reklam', 'Reklama', 'Iklan', 'विज्ञापन', 'Pubblicità')))
Image.MAX_IMAGE_PIXELS = 16_000_000

class Creative(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    id: str = Field(pattern=r'^[a-f0-9]{32}$')
    title: str = Field(min_length=1, max_length=100)
    text: str = Field(default='', max_length=280)
    url: str = Field(min_length=9, max_length=2048)
    image: str = Field(default='', max_length=100)
    imageWidth: int = Field(default=0, ge=0, le=2400)
    imageHeight: int = Field(default=0, ge=0, le=1600)
    position: Literal['header', 'categories', 'results', 'sidebar', 'footer']
    enabled: bool = True

    @field_validator('url')
    @classmethod
    def safe_url(cls, value):
        try:
            parsed = urlsplit(value)
            valid = parsed.scheme == 'https' and parsed.hostname and not parsed.username and not parsed.password and parsed.port in (None, 443)
        except ValueError:
            valid = False
        if not valid or any(char.isspace() or ord(char) < 32 or char == '\\' for char in value):
            raise ValueError('Укажите ссылку HTTPS без логина, пароля и нестандартного порта.')
        return value

    @field_validator('image')
    @classmethod
    def own_image(cls, value):
        if value and not re.fullmatch(r'/media/ads/[a-f0-9]{32}\.webp', value):
            raise ValueError('Выберите баннер, загруженный через кабинет.')
        return value

class AdConfig(BaseModel):
    model_config = ConfigDict(extra='forbid')
    revision: int = Field(default=0, ge=0)
    enabled: bool = False
    ads: list[Creative] = Field(default_factory=list, max_length=100)

class AdStore:
    def __init__(self, directory):
        self.directory = Path(directory)
        self.file = self.directory / 'advertisements.json'
        self.media = self.directory / 'ads'
        self.lock = threading.RLock()
        self.stamp = None
        self.cached = AdConfig().model_dump()

    def read(self):
        with self.lock:
            if not self.file.exists():
                return AdConfig().model_dump()
            stat = self.file.stat()
            stamp = (stat.st_mtime_ns, stat.st_size)
            if stamp != self.stamp:
                try:
                    if stat.st_size > 512_000: raise ValueError()
                    self.cached = AdConfig.model_validate_json(self.file.read_bytes()).model_dump()
                    self.stamp = stamp
                except (OSError, ValueError):
                    raise HTTPException(503, 'Не удалось прочитать рекламу. Проверьте файл данных на сервере.') from None
            return copy.deepcopy(self.cached)

    def save(self, config: AdConfig):
        with self.lock:
            old = self.read()
            if config.revision != old['revision']:
                raise HTTPException(409, 'Реклама уже изменена в другой вкладке. Обновите список перед сохранением.')
            ids = [ad.id for ad in config.ads]
            if len(set(ids)) != len(ids): raise HTTPException(400, 'Идентификаторы объявлений должны быть уникальными.')
            for ad in config.ads:
                if ad.image and not self.image_path(Path(ad.image).name).is_file():
                    raise HTTPException(400, 'Баннер не найден. Загрузите его ещё раз.')
            data = config.model_dump()
            for ad in data['ads']:
                if ad['image']:
                    with Image.open(self.image_path(Path(ad['image']).name)) as banner:
                        ad['imageWidth'], ad['imageHeight'] = banner.size
                else:
                    ad['imageWidth'] = ad['imageHeight'] = 0
            data['revision'] += 1
            self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
            temporary = None
            try:
                with tempfile.NamedTemporaryFile(dir=self.directory, delete=False) as handle:
                    temporary = Path(handle.name)
                    handle.write(json.dumps(data, ensure_ascii=False, indent=2).encode())
                    handle.flush()
                    os.fsync(handle.fileno())
                os.chmod(temporary, 0o600)
                os.replace(temporary, self.file)
            finally:
                if temporary and temporary.exists(): temporary.unlink()
            self.stamp = None
            return self.read()

    def image_path(self, name):
        if not IMAGE_NAME.fullmatch(name): raise HTTPException(404, 'Баннер не найден.')
        path = self.media / name
        if path.is_symlink(): raise HTTPException(404, 'Баннер не найден.')
        return path

    def upload(self, data: bytes):
        if not data or len(data) > 8 * 1024 * 1024: raise HTTPException(413, 'Размер баннера должен быть не больше 8 МБ.')
        try:
            with warnings.catch_warnings():
                warnings.simplefilter('error', Image.DecompressionBombWarning)
                with Image.open(io.BytesIO(data)) as original:
                    if original.format not in ('PNG', 'JPEG', 'WEBP') or getattr(original, 'n_frames', 1) != 1:
                        raise ValueError()
                    original.load()
                    image = ImageOps.exif_transpose(original).convert('RGBA' if 'A' in original.getbands() or 'transparency' in original.info else 'RGB')
                    image.thumbnail((2400, 1600))
                    output = io.BytesIO()
                    image.save(output, 'WEBP', quality=88, method=4)
                    encoded = output.getvalue()
        except (OSError, ValueError, UnidentifiedImageError, Image.DecompressionBombError, Image.DecompressionBombWarning):
            raise HTTPException(400, 'Загрузите обычное изображение PNG, JPEG или WebP до 16 мегапикселей без анимации.') from None
        with self.lock:
            self.media.mkdir(mode=0o700, parents=True, exist_ok=True)
            files = list(self.media.glob('*.webp'))
            if len(files) >= 1000 or sum(f.stat().st_size for f in files) + len(encoded) > 256 * 1024 * 1024:
                raise HTTPException(409, 'Хранилище баннеров заполнено. Освободите место на сервере.')
            name = secrets.token_hex(16) + '.webp'
            path = self.image_path(name)
            with path.open('xb') as handle: handle.write(encoded)
            os.chmod(path, 0o600)
        return {'url': '/media/ads/' + name, 'width': image.width, 'height': image.height}

    def render(self, language, position):
        if language not in LANGUAGES or position not in POSITIONS: return ''
        try: config = self.read()
        except HTTPException: return ''
        if not config['enabled']: return ''
        ads = [ad for ad in config['ads'] if ad['enabled'] and ad['position'] == position]
        if not ads: return ''
        esc = lambda value: html.escape(str(value), quote=True)
        label = esc(AD_LABELS[language])
        creatives = []
        for ad in ads:
            image = f'<img src="{esc(ad["image"])}" alt="" width="{ad["imageWidth"] or 1200}" height="{ad["imageHeight"] or 500}" loading="lazy" decoding="async">' if ad['image'] else ''
            text = f'<p>{esc(ad["text"])}</p>' if ad['text'] else ''
            creatives.append(f'<a class="ad-creative" href="{esc(ad["url"])}" target="_blank" rel="sponsored noopener noreferrer">{image}<div><strong>{esc(ad["title"])}</strong>{text}</div></a>')
        return f'<aside class="ad-slot ad-{position}" aria-label="{label}"><span class="ad-label">{label}</span><div class="ad-creatives">{"".join(creatives)}</div></aside>'
