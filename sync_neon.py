"""把荧光台源码（neon-glow-lab）拷成工作台里的 neon/。改荧光台 → 跑一次这个。"""
import shutil
from pathlib import Path
here = Path(__file__).resolve().parent
src, dst = here.parent / 'neon-glow-lab', here / 'neon'
n = 0
for p in [*src.glob('*.html'), *src.glob('*.js'), *src.glob('*.css'), *(src / 'art').rglob('*'), *(src / 'glowref').rglob('*'), *(src / 'words').rglob('*')]:
    if p.is_file():
        t = dst / p.relative_to(src)
        t.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(p, t)
        n += 1
print(f'已同步 {n} 个文件 -> {dst}')
