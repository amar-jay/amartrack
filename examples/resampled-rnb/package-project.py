#!/usr/bin/env python3
"""Collect this example's edits and audio into a relocatable zip (stdlib only)."""
import hashlib
import json
from pathlib import Path
import shutil
import xml.etree.ElementTree as ET
from zipfile import ZipFile, ZIP_DEFLATED


def package(output):
    destination = output / 'portable-project'
    media = destination / 'media'
    media.mkdir(parents=True, exist_ok=True)
    assets = {}

    def collect(source):
        source = source.resolve(strict=True)
        digest = hashlib.sha256(source.read_bytes()).hexdigest()
        relative = Path('media') / f'{digest[:12]}-{source.name}'
        target = destination / relative
        if not target.exists():
            shutil.copy2(source, target)
        assets[relative.as_posix()] = {'sha256': digest, 'bytes': source.stat().st_size}
        return relative.as_posix()

    for name in ['Light Through Blinds.tracktionedit', 'Sample Source.tracktionedit']:
        edit = output / name
        tree = ET.parse(edit)
        for element in tree.iter():
            source = element.get('source')
            if source and source.lower().endswith('.wav'):
                path = Path(source)
                if not path.is_absolute():
                    path = edit.parent / path
                element.set('source', collect(path))
        tree.write(destination / name, encoding='utf-8', xml_declaration=True)

    # Preserve the unprocessed source performance as well as referenced derivatives.
    collect(output / 'media' / 'Keys - original performance.wav')
    for name in ['Light Through Blinds.wav', 'Light Through Blinds.mp3', 'production.json']:
        shutil.copy2(output / name, destination / name)
    (destination / 'ASSETS.json').write_text(json.dumps(assets, indent=2) + '\n')
    (destination / 'README.txt').write_text(
        'Light Through Blinds — original instrumental, 80 BPM, F minor, 56 bars.\n'
        'Extract this entire folder before loading Light Through Blinds.tracktionedit.\n'
        'All edit audio references are relative to the included media directory.\n'
        'Keep that directory beside the edit. Sample Source.tracktionedit contains\n'
        'the original MIDI performance before resampling. ASSETS.json records hashes.\n'
        'production.json records the original build paths; use the local filenames\n'
        'in this folder when opening the relocated deliverables.\n'
    )
    archive = output / 'Light Through Blinds - project.zip'
    with ZipFile(archive, 'w', ZIP_DEFLATED) as zipped:
        for path in sorted(destination.rglob('*')):
            if path.is_file():
                zipped.write(path, Path('Light Through Blinds') / path.relative_to(destination))
    return {'archive': str(archive), 'edit': str(destination / 'Light Through Blinds.tracktionedit'),
            'assets': len(assets), 'bytes': archive.stat().st_size}


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', nargs='?', type=Path, default=Path(__file__).resolve().parent / 'output')
    print(json.dumps(package(parser.parse_args().output.resolve()), indent=2))
