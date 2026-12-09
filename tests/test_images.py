"""Независимое чтение новых браузерных форматов через Pillow."""
import base64
import io
import json
import shutil
import subprocess
from pathlib import Path

import pytest
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
PIXELS = [(255, 0, 0, 255), (0, 255, 0, 255), (0, 0, 255, 255),
          (20, 40, 60, 128), (90, 50, 20, 0), (255, 255, 255, 255)]


@pytest.fixture(scope='module')
def encoded_images():
    node = shutil.which('node')
    if not node:
        pytest.skip('Для проверки браузерных кодировщиков требуется Node.js.')
    source = Image.new('RGBA', (3, 2))
    source.putdata(PIXELS)
    png = io.BytesIO()
    source.save(png, format='PNG')
    script = '''
import {encodePixels,encodeICO} from './frontend/lib/image-formats.js';
const {rgba,png}=JSON.parse(process.argv[1]),result={};
for(const name of ['bmp','gif','tiff'])result[name]=Buffer.from(await encodePixels(new Uint8Array(rgba),3,2,'image/'+name)).toString('base64');
result.ico=Buffer.from(encodeICO(Buffer.from(png,'base64'),3,2)).toString('base64');
console.log(JSON.stringify(result));
'''
    result = subprocess.run([node, '--input-type=module', '-e', script, json.dumps({
        'rgba': [channel for pixel in PIXELS for channel in pixel],
        'png': base64.b64encode(png.getvalue()).decode(),
    })], cwd=ROOT, text=True, capture_output=True, check=True)
    return {name: base64.b64decode(value) for name, value in json.loads(result.stdout).items()}


@pytest.mark.parametrize('name,format', [('bmp', 'BMP'), ('gif', 'GIF'), ('tiff', 'TIFF'), ('ico', 'ICO')])
def test_new_formats_are_real_images_with_correct_dimensions(encoded_images, name, format):
    with Image.open(io.BytesIO(encoded_images[name])) as image:
        assert image.format == format
        assert image.size == (3, 2)
        image.load()


@pytest.mark.parametrize('name', ['tiff', 'ico'])
def test_lossless_formats_preserve_straight_alpha_and_pixels(encoded_images, name):
    with Image.open(io.BytesIO(encoded_images[name])) as image:
        assert list(image.convert('RGBA').get_flattened_data()) == PIXELS


def test_bmp_handles_row_padding_order_and_white_background(encoded_images):
    with Image.open(io.BytesIO(encoded_images['bmp'])) as image:
        expected = [tuple(round(c * a / 255 + 255 - a) for c in (r, g, b)) for r, g, b, a in PIXELS]
        assert list(image.convert('RGB').get_flattened_data()) == expected


def test_gif_has_one_frame_and_preserves_binary_transparency(encoded_images):
    with Image.open(io.BytesIO(encoded_images['gif'])) as image:
        assert image.n_frames == 1
        actual = list(image.convert('RGBA').get_flattened_data())
        for expected, result in zip(PIXELS, actual):
            assert result[3] == (255 if expected[3] >= 128 else 0)
            if result[3]:
                assert max(abs(a - b) for a, b in zip(expected[:3], result[:3])) <= 8
