"""Gate every rebuilt PNG using the cats' 2x anti-alias seam test."""
import json,sys,tempfile
from pathlib import Path
from export import opaque_bounds
sys.path.append(str(Path('../cats').resolve()))
from compare import difference,TOLERANCE
rig=json.loads(Path('export/helenka/rig.json').read_text())
poses=json.loads(Path('export/helenka/poses.json').read_text())
assert len(poses)==13
with tempfile.TemporaryDirectory(dir='out/.tmp') as d:
 for n in poses:
  a,b=Path('out',f'helenka-{n}@2x.png'),Path('export/helenka/verify',n+'.png')
  count=difference(a,b,Path(d))
  _,(w,h,x,y)=opaque_bounds(a)
  print(n,count,'interior pixels; bottom',(y+h)/2,flush=True)
  if count>TOLERANCE or x<=0 or y<=0 or x+w>=rig['size'][0]*2 or y+h>=rig['size'][1]*2 or abs((y+h)/2-rig['ground'])>1:sys.exit('Export mismatch or silhouette outside floor/canvas tolerance')

# Rest renders land on the exact 2x grid. Compare isolated RGBA, including
# normally hidden variants, so a small fill change cannot hide in pose fuzz.
import subprocess
import xml.etree.ElementTree as ET
from compare import unhide, isolate, rest_pose, colour_change, COLOUR_PIXELS
from verify import compose, load

rig, poses, textures = load(Path('export/helenka'))
parts = {p['id']: p for p in rig['parts']}
glasses = {'glasses-on', 'glasses-off'}
if (set(rig['variants']['glasses']) != glasses or
    {p for p in glasses if parts[p]['visible']} != {'glasses-off'} or
    any(parts[p]['parent'] != 'head' for p in glasses)):
    sys.exit('Expected head-mounted glasses, off by default')
for name, pose in poses.items():
    if any('visible' in pose['parts'].get(p, {}) for p in glasses):
        sys.exit(f'{name}: glasses belong to game state, not the pose')

master = unhide(ET.parse('helenka.svg').getroot())
if {node.get('id') for node in master.iter() if node.get('id')} != set(parts):
    sys.exit('Source and rig part inventories differ')
with tempfile.TemporaryDirectory(dir='out/.tmp') as tmp:
    for part in parts:
        pair = []
        for index, drawing in enumerate((isolate(master, part),
                compose(rig, rest_pose(rig, part), textures, only=part))):
            png = Path(tmp, f'{index}.png')
            subprocess.run(['resvg', '--resources-dir', '.', '--zoom', '2', '-', png],
                           input=ET.tostring(drawing), check=True)
            pair.append(subprocess.check_output(['magick', png, '-depth', '8', 'rgba:-']))
        changed, largest = colour_change(*pair, rig['size'][0] * 2)
        if changed > COLOUR_PIXELS:
            sys.exit(f'{part}: {changed} changed rest pixels; largest channel change {largest}/255')
print(f'{len(parts)} isolated rest textures passed')

# Check every selected drawing alone, even when the normal pose hides it.
# Other selectors cannot affect an isolated sibling, so each member needs
# just one comparison, not a Cartesian product of identical renders.
from concurrent.futures import ThreadPoolExecutor
from compare import compare_part, shown, stacking


def check_isolated_pose(job):
    name, pose = job
    source = ET.parse(Path('posed', f'helenka-{name}.svg')).getroot()
    for state in glasses:
        for node in source.iter():
            if node.get('id') in glasses:
                node.set('display', 'inline' if node.get('id') == state else 'none')
        motion = dict(pose['parts'])
        for part in glasses:
            motion[part] = {**motion.get(part, {}), 'visible': part == state}
        drawn = []
        compose(rig, dict(pose, parts=motion), textures, drawn=drawn)
        order = shown(source, [])
        if order != drawn:
            return f'{name}/{state}: {stacking(order, drawn)}'

    source = unhide(source)
    motion = {p: {**pose['parts'].get(p, {}), 'visible': True} for p in parts}
    w, h = (n * 2 for n in rig['size'])
    with tempfile.TemporaryDirectory(dir='out/.tmp') as folder:
        png = Path(folder, 'part.png')
        for part in parts:
            eyes = part if part in rig['variants']['eyes'] else pose['eyes']
            selected = dict(pose, parts=motion, eyes=eyes)
            planes = []
            for svg in (isolate(source, part), compose(rig, selected, textures, only=part)):
                subprocess.run(['resvg', '--resources-dir', '.', '--zoom', '2', '-', png],
                               input=ET.tostring(svg), check=True)
                planes.append(subprocess.check_output(
                    ['magick', png, '-alpha', 'extract', '-depth', '8', 'gray:-']))
            if any(len(data) != w*h for data in planes):
                return f'{name}/{part}: unexpected render size'
            if planes[0] != planes[1]:
                failure = compare_part(part, *planes, w, h)
                if failure:
                    return f'{name}: {failure}'


with ThreadPoolExecutor(max_workers=4) as pool:
    failures = list(filter(None, pool.map(check_isolated_pose, poses.items())))
if failures:
    sys.exit('\n'.join(failures))
print(f'{len(parts) * len(poses)} isolated posed parts passed, all variants included')
