"""Render scale-one contact studies from the same posed parts and anchors as the game."""
import json
import math
from pathlib import Path
import runpy
import subprocess
from tempfile import TemporaryDirectory
import xml.etree.ElementTree as ET

room = Path(__file__).resolve().parent
art = room.parent
# Load the read-only export compositor without running its build or caching bytecode.
export = runpy.run_path(str(art / 'helenka/verify.py'))
prop = Path('props/glasses-held.svg')
grip = json.loads(Path('layout.json').read_text())['held']['glasses-held']['grip']
out = Path('out')
out.mkdir(exist_ok=True)


def posed_anchor(rig, pose, name):
    """Lift the local offset through each joint, including the root."""
    parts = {p['id']: p for p in rig['parts']}
    anchor = rig['anchors'][name]
    key = anchor['part']
    x, y = anchor['offset']
    while key is not None:
        p = parts[key]
        motion = pose['parts'].get(key, {})
        sx, sy = motion.get('scale', [1, 1])
        dx, dy = motion.get('translate', [0, 0])
        a = math.radians(motion.get('rotate', 0))
        c, s = math.cos(a), math.sin(a)
        x, y = (p['pivot'][0] + dx + c*sx*x - s*sy*y,
                p['pivot'][1] + dy + s*sx*x + c*sy*y)
        key = p['parent']
    return x, y


def panel(folder, pose_name, anchor, crop, target):
    rig, poses, textures = export['load'](folder)
    pose = poses[pose_name]
    actor = export['compose'](rig, pose, textures)
    x, y = posed_anchor(rig, pose, anchor)
    glasses = ET.parse(prop).getroot()
    glasses.set('x', str(x - grip[0]))
    glasses.set('y', str(y - grip[1]))
    # Crop the assembled actor and prop together; never snap the grip to a pixel.
    actor.set('viewBox', f'{crop[0]} {crop[1]} 284 224')
    actor.set('width', '284')
    actor.set('height', '224')
    actor.insert(len(actor) if anchor == 'mouth' else 0, glasses)
    subprocess.run(['resvg', '--background', '#efdfc2', '--resources-dir', '.', '-', target],
                   input=ET.tostring(actor), check=True)
    print(f'{pose_name}/{anchor}: ({x:.4f}, {y:.4f})')


with TemporaryDirectory(dir='.') as tmp:
    cat, hand = (Path(tmp, name + '.png') for name in ('cat', 'hand'))
    panel(art/'cats/export/misia', 'carry', 'mouth', (43, 0), cat)
    panel(art/'helenka/export/helenka', 'take', 'hold-near', (210, 282), hand)
    subprocess.run(['resvg', '--zoom', '6', prop, out/'glasses-held-large.png'], check=True)
    context = out/'glasses-held-context.png'
    subprocess.run(['magick', cat, hand, '+append', context], check=True)
    subprocess.run(['magick', context, '-resize', '30%', out/'glasses-held-phone.png'], check=True)
