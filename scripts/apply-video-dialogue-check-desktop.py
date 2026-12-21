#!/usr/bin/env python3
"""Install H3 speech checks without overwriting unrelated desktop changes."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def revision(directory, hashes):
    # The four-image opening fix landed separately on the desktop. Keep it
    # intact and require the generator, recovery and tests to agree as a set.
    original = hashes['original']
    actual = {name: digest(directory / name) for name in original}
    for files in (original, original | hashes['four_image_changes']):
        for state in ('after', 'previous', 'before'):
            if all(actual[name] == expected[state] for name, expected in files.items()):
                return files, state
    raise SystemExit('Mixed or unexpected desktop revisions; inspect before applying.')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--directory', type=Path, default=Path('/mnt/d/AI/ComfyUI_windows_portable/video_gen'))
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    archive = Path(__file__).resolve().parents[1] / 'desktop'
    hashes = json.loads((archive / 'video-dialogue-check-hashes.json').read_text())
    files, state = revision(args.directory, hashes)
    modules = hashes['previous_modules']
    for name, previous in modules.items():
        target = args.directory / name
        if target.exists() and digest(target) not in (previous, digest(archive / name)):
            raise SystemExit(f'Unexpected existing {name}; inspect before installing.')

    # Validate the complete upgrade before touching live files, even when
    # the second patch depends on the first.
    with tempfile.TemporaryDirectory() as directory:
        stage = Path(directory)
        for name in files:
            (stage / name).write_bytes((args.directory / name).read_bytes())
        if state == 'before':
            subprocess.run(['git', 'apply', str(archive / 'video-dialogue-check.patch')], cwd=stage, check=True)
        if state != 'after':
            subprocess.run(['git', 'apply', str(archive / 'video-dialogue-language.patch')], cwd=stage, check=True)
        for name, expected in files.items():
            if digest(stage / name) != expected['after']:
                raise SystemExit(f'Pre-install verification failed: {name}')
        if args.check:
            print('Desktop dialogue-check patch verified:', state)
            return
        for name in [*files, *modules]:
            source = (archive if name in modules else stage) / name
            target = args.directory / name
            if not target.exists() or digest(target) != digest(source):
                target.write_bytes(source.read_bytes())
            if digest(target) != digest(source):
                raise SystemExit(f'Post-install verification failed: {name}')
    print('H3 dialogue check installed and verified. Reload the supervised worker while idle.')


if __name__ == '__main__':
    main()
