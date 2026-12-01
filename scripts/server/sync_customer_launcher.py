"""Publish the seasonal PWA icons without replacing the original DomLY artwork."""
import argparse
import json
from pathlib import Path
import os
import tempfile
import urllib.request

THEME_URL = 'http://localhost:8080/api/v1/app/seasonal-theme'
ICON_FILES = {
    'Icon-192.png': 'Icon-NewYear-192.png',
    'Icon-512.png': 'Icon-NewYear-512.png',
    'Icon-maskable-192.png': 'Icon-NewYear-maskable-192.png',
    'Icon-maskable-512.png': 'Icon-NewYear-maskable-512.png',
}


def atomic_write(path, contents):
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix='.' + path.name)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(contents)
            stream.flush()
            os.fsync(stream.fileno())
            os.fchmod(stream.fileno(), 0o644)
        os.replace(tmp, path)
    finally:
        Path(tmp).unlink(missing_ok=True)


def sync_launcher(customer, enabled):
    manifest_path = customer / 'manifest.json'
    manifest = json.loads(manifest_path.read_bytes())
    icon_dir = customer / 'icons'
    originals = {holiday: classic for classic, holiday in ICON_FILES.items()}
    holiday_art = Path(__file__).resolve().parent / 'new_year_icons'

    # Keep both URLs available for browsers that update installed apps later.
    for holiday in ICON_FILES.values():
        contents = (holiday_art / holiday).read_bytes()
        target = icon_dir / holiday
        if not target.exists() or target.read_bytes() != contents:
            atomic_write(target, contents)

    changed = False
    for entry in manifest['icons']:
        src = entry['src']
        if not src.startswith('icons/'):
            continue
        filename = src.removeprefix('icons/')
        classic = originals.get(filename, filename)
        if classic not in ICON_FILES:
            continue
        selected = ICON_FILES[classic] if enabled else classic
        if not (icon_dir / selected).is_file():
            raise ValueError(f'Missing customer icon {selected}')
        next_src = 'icons/' + selected
        changed |= src != next_src
        entry['src'] = next_src
    if changed:
        atomic_write(
            manifest_path,
            (json.dumps(manifest, ensure_ascii=False, indent=2) + '\n').encode('utf-8'),
        )

    index_path = customer / 'index.html'
    index = index_path.read_bytes()
    icon_links = (
        (b'rel="apple-touch-icon" href="icons/Icon-192.png"',
         b'rel="apple-touch-icon" href="icons/Icon-NewYear-192.png"'),
        (b'rel="icon" type="image/png" href="favicon.png"',
         b'rel="icon" type="image/png" href="icons/Icon-NewYear-192.png"'),
    )
    updated = index
    for classic, seasonal in icon_links:
        old, new = (classic, seasonal) if enabled else (seasonal, classic)
        updated = updated.replace(old, new, 1)
    if updated != index:
        atomic_write(index_path, updated)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('customer', type=Path)
    args = parser.parse_args()
    with urllib.request.urlopen(THEME_URL, timeout=10) as response:
        enabled = json.load(response)['data']['enabled'] is True
    sync_launcher(args.customer, enabled)
    print(f'Customer launcher: {"seasonal" if enabled else "standard"}')


if __name__ == '__main__':
    main()
