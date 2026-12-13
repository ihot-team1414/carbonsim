"""Create fresh static and source archives after running the production build."""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


def archive(name, files, base):
    output = Path('output') / ('Arm Lab - ' + name + '.zip')
    with ZipFile(output, 'w', ZIP_DEFLATED, compresslevel=7) as bundle:
        for item in sorted(files):
            if item.is_file():
                bundle.write(item, item.relative_to(base))
    with ZipFile(output) as bundle:
        assert bundle.testzip() is None
        assert 'index.html' in bundle.namelist()
        assert not any(p.lower().endswith(('.step', '.pkl', '.stp')) for p in bundle.namelist())
        print(output, len(bundle.namelist()), 'files', output.stat().st_size, 'bytes')


if __name__ == '__main__':
    archive('static site', Path('dist').rglob('*'), 'dist')
    source = [Path(p) for p in ('index.html', 'package.json', 'bun.lock', 'bunfig.toml', 'tsconfig.json',
                               'vite.config.ts', 'README.md', 'TEACHING.md',
                               '.gitignore', '.vercelignore')]
    for folder in ['public', 'src', 'tests', 'tools']:
        source.extend(p for p in Path(folder).iterdir()
                      if p.suffix in {'.ts', '.svg', '.css', '.txt', '.png', '.bin', '.mjs', '.py'})
    archive('source', source, '.')
