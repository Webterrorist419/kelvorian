"""Package the complete project and built site without environments or secrets."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

ROOT=Path(__file__).resolve().parents[1]
OUTPUT=ROOT/'Kelvorian.zip'
FOLDERS=('frontend','rust','backend','telegram_bot','scripts','deploy','tests','docs','dist')
FILES=('install.sh','.env.example','.gitignore','package.json','package-lock.json','site.config.json','requirements.txt','requirements-dev.txt','README.md','THIRD_PARTY.md','SEO_AUDIT.md','SEO_KEYWORDS.md','SEO_REPORT.md')
SKIP={'target','__pycache__','.pytest_cache','.qa','node_modules','.venv','.git','.local-data'}

def include(path):
    return path.is_file() and not any(part in SKIP for part in path.relative_to(ROOT).parts) and path.suffix not in ('.pyc','.pyo','.zip') and path.name!='.env'

if __name__=='__main__':
    paths=[ROOT/name for name in FILES]
    for folder in FOLDERS:
        paths.extend(path for path in (ROOT/folder).rglob('*') if include(path))
    with ZipFile(OUTPUT,'w',ZIP_DEFLATED,compresslevel=9) as archive:
        for path in sorted(paths):
            archive.write(path,path.relative_to(ROOT).as_posix())
    with ZipFile(OUTPUT) as archive:
        assert archive.testzip() is None
        names=set(archive.namelist())
        assert {'dist/en/index.html','dist/ru/index.html','rust/src/bin/kelvorian-api.rs','.env.example'} <= names
        assert '.env' not in names and 'index.html' not in names
        print(f'Packaged {len(names)} files: {OUTPUT.name} ({OUTPUT.stat().st_size:,} bytes)')
