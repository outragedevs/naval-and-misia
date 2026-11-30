"""Composite only the exported rig, poses and PNG textures at 2x."""
import base64
import json
import subprocess
from pathlib import Path
import xml.etree.ElementTree as ET


def load(folder):
    """Rig, poses and base64 textures of one exported cat."""
    rig = json.loads((folder/"rig.json").read_text())
    poses = json.loads((folder/"poses.json").read_text())
    textures = {p["id"]:base64.b64encode((folder/p["image"]).read_bytes()).decode() for p in rig["parts"]}
    return rig, poses, textures


def compose(rig, pose, textures, only=None, drawn=None, marker=None):
    """Build one pose as SVG; with `only`, draw just that part's texture but keep every transform.
    Visible part ids are appended to `drawn` in drawing order."""
    w,h = rig["size"]
    parts = rig["parts"]
    root = ET.Element("svg", xmlns="http://www.w3.org/2000/svg", width=str(w), height=str(h))
    root.set("xmlns:xlink","http://www.w3.org/1999/xlink")
    def draw(parent, container):
        # Stacking rule (same as pose.py): siblings by rest z, then parts with "front" after
        # their siblings in the order their entries appear in the pose; only within one parent.
        front = [k for k,v in pose["parts"].items() if v.get("front")]
        def order(part):
            return (1, front.index(part["id"])) if part["id"] in front else (0, part["z"])
        for p in sorted((p for p in parts if p["parent"] == parent),key=order):
            key = p["id"]
            motion = pose["parts"].get(key,{})
            visible = key == pose["eyes"] if key in rig["variants"]["eyes"] else motion.get("visible", p["visible"])
            if not visible:
                continue
            if drawn is not None:
                drawn.append(key)
            dx,dy = motion.get("translate",[0,0])
            x,y = p["pivot"]
            sx,sy = motion.get("scale",[1,1])
            angle = motion.get("rotate",0)
            group = ET.SubElement(container,"g",transform=f"translate({x+dx} {y+dy}) rotate({angle}) scale({sx} {sy})")
            if only in (None, key):
                iw,ih = p["size"]
                ox,oy = p["origin"]
                ET.SubElement(group,"image",x=str(-ox*iw),y=str(-oy*ih),width=str(iw),height=str(ih),
                              attrib={"xlink:href":"data:image/png;base64,"+textures[key]})
            if marker and key == marker["part"]:
                x, y = marker["offset"]
                ET.SubElement(group, "circle", cx=str(x), cy=str(y), r="3", fill="#e34053")
            draw(key, group)
    draw(None,root)
    return root


def verify(folder):
    rig, poses, textures = load(folder)
    dest = folder/"verify"
    dest.mkdir(exist_ok=True)
    for name,pose in poses.items():
        subprocess.run(["resvg","--resources-dir",str(folder),"--zoom",str(rig["pixelRatio"]),"-",dest/f"{name}.png"],
                       input=ET.tostring(compose(rig, pose, textures)),check=True)


if __name__ == "__main__":
    for path in sorted(Path("export").glob("*/rig.json")):
        verify(path.parent)
