"""Check lip contact against the source face and make a review-only dot sheet."""
import subprocess as sp
import tempfile
from pathlib import Path
import xml.etree.ElementTree as ET
from export import opaque_bounds
from verify import load, compose

ORDER = ('stand', 'reach-under', 'carry', 'carry-walk-a', 'carry-walk-b')
NS = '{http://www.w3.org/2000/svg}'


def render(svg, png):
    sp.run(['resvg', '--resources-dir', '.', '--zoom', '2', '-', png],
           input=ET.tostring(svg), check=True)


def center(png):
    _, (w, h, x, y) = opaque_bounds(png)
    return x+w/2, y+h/2


def main():
    with tempfile.TemporaryDirectory(dir='.') as tmp:
        tmp = Path(tmp)
        files = []
        for cat in ('misia', 'naval'):
            rig, poses, textures = load(Path('export', cat))
            anchor = rig['anchors']['mouth']
            if anchor['part'] != 'mouth' or not set((*ORDER, 'look')).issubset(poses):
                raise ValueError(f'{cat}: missing scene pose or wrong mouth attachment')
            for name, pose in poses.items():
                # Independent source reference: use the lip in the face drawing's
                # own coordinates, including the master's original baked head tilt.
                src = ET.parse(f'posed/{cat}-{name}.svg').getroot()
                mouth = src.find(".//*[@id='mouth']")
                transform = mouth[0].get('transform')
                for g in src.iter():
                    for child in list(g):
                        if child.tag != NS+'g':
                            g.remove(child)
                ET.SubElement(mouth, NS+'circle', cx='236', cy='116', r='3', transform=transform)
                render(src, tmp/'source.png')
                dot = compose(rig, pose, textures, only='', marker=anchor)
                render(dot, tmp/'dot.png')
                if max(abs(a-b) for a,b in zip(center(tmp/'source.png'), center(tmp/'dot.png'))) > 1:
                    raise ValueError(f'{cat} {name}: exported mouth anchor misses source lip')
            for name in ORDER:
                png = tmp/f'{cat}-{name}.png'
                render(compose(rig, poses[name], textures, marker=anchor), png)
                files.append(png)
        sp.run(['magick', 'montage', *files, '-tile', '5x', '-gravity', 'south',
                '-background', '#efddc3', '-geometry', '305x282+2+2>', 'out/sheet-mouth.png'], check=True)


if __name__ == '__main__':
    main()
