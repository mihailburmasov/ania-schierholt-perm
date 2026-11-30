"""Готовит лёгкие WebP и список кадров из ZIP, скачанного в фотобанке."""
import json
import re
import sys
import zipfile
from pathlib import Path

from PIL import Image, ImageOps

Image.MAX_IMAGE_PIXELS = None

ROOT = Path(__file__).resolve().parents[1]
KEY = sys.argv[1]
ARCHIVE = Path(sys.argv[2])
OUT = ROOT / 'src' / 'collection-img' / KEY
DATA = ROOT / 'data' / 'new-collections.json'

OUT.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(ARCHIVE) as archive:
    members = [m for m in archive.infolist() if m.filename.lower().endswith(('.jpg', '.jpeg', '.png', '.tif', '.tiff'))]
    if not members:
        raise SystemExit('В архиве нет изображений')
    records = []
    for member in members:
        source_name = Path(member.filename).stem
        match = re.search(r'(?:_s|^)(\d{1,2})(?:_|$)', source_name, re.I) if KEY == 'ss26' else re.match(r'(\d{1,2})_', source_name)
        order = int(match.group(1)) if match else 999
        if KEY == 'ss27' and source_name.startswith('Anja_'):
            order = 2 if source_name.endswith('_sw') else 1
        with archive.open(member) as file:
            with Image.open(file) as raw:
                picture = ImageOps.exif_transpose(raw).convert('RGB')
                picture.thumbnail((1600, 2400), Image.Resampling.LANCZOS)
                name = f'{source_name.strip().replace(" ", "-")}.webp'
                picture.save(OUT / name, 'WEBP', quality=82, method=6)
                records.append({'file': f'{KEY}/{name}', 'name': source_name, 'order': order})

records.sort(key=lambda r: (r['order'], r['name']))
data = json.loads(DATA.read_text(encoding='utf-8')) if DATA.exists() else {}
data[KEY] = records
DATA.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print(f'{KEY}: {len(records)} кадров, {sum((OUT / Path(r["file"]).name).stat().st_size for r in records) // 1024 // 1024} МБ')
