"""Export trimmed 2x textures and a nested, joint-relative game rig."""
import copy
import json
import math
import re
import subprocess
import tempfile
from pathlib import Path
import xml.etree.ElementTree as ET

ET.register_namespace("", "http://www.w3.org/2000/svg")

# Leave out timestamps so a rebuild gives byte-identical textures.
STABLE_PNG = ["-define", "png:exclude-chunks=date,time"]


def write_json(path, data):
    path.write_text(json.dumps(data, indent=2) + "\n")


def opaque_bounds(png):
    """Bounding box of all non-transparent pixels as text and as (w, h, left, top)."""
    bounds = subprocess.check_output(["magick", png, "-channel", "A", "-separate", "+channel", "-threshold", "0", "-format", "%@", "info:"], text=True)
    return bounds, tuple(map(int, re.fullmatch(r"(\d+)x(\d+)\+(\d+)\+(\d+)", bounds).groups()))


def canvas_mapping(root, w, h):
    """Scale and (x, y) offset that place master user units on the w x h canvas: pixel = unit*scale + offset.
    Follows the SVG viewBox rules, including its origin and preserveAspectRatio (default xMidYMid meet)."""
    if root.get("viewBox") is None:
        return 1.0, (0.0, 0.0)
    min_x, min_y, vw, vh = map(float, root.get("viewBox").replace(",", " ").split())
    align, _, mode = root.get("preserveAspectRatio", "xMidYMid meet").strip().partition(" ")
    # Only uniform scaling keeps rotations round, so "none" (and anything unknown) stops the export.
    found = re.fullmatch(r"x(Min|Mid|Max)Y(Min|Mid|Max)", align)
    if not found or mode.strip() not in ("", "meet", "slice"):
        raise SystemExit(f"unsupported preserveAspectRatio: {root.get('preserveAspectRatio')}")
    scale = (max if mode.strip() == "slice" else min)(w / vw, h / vh)
    share = {"Min": 0, "Mid": 0.5, "Max": 1}
    offset = tuple(share[a] * (size - extent * scale) - start * scale
                   for a, size, extent, start in zip(found.groups(), (w, h), (vw, vh), (min_x, min_y)))
    return scale, offset


def export(cat):
    root = ET.parse(f"{cat}.svg").getroot()
    w, h = (int(root.get(key)) for key in ("width", "height"))
    # Pivots and the ground line are written in canvas pixels; pose translations only need the scale.
    scale, offset = canvas_mapping(root, w, h)
    dest = Path("export") / cat
    (dest / "parts").mkdir(exist_ok=True, parents=True)
    parts = []
    with tempfile.TemporaryDirectory(dir=".") as folder:
        tmp = Path(folder)
        def visit(node, parent, parent_xy):
            name = node.attrib["id"]
            xy = [float(v) * scale + off for v, off in zip(node.attrib["data-pivot"].split(","), offset)]
            source = ET.Element(root.tag, root.attrib)
            source.extend(copy.deepcopy(child) for child in node if "id" not in child.attrib)
            image = f"parts/{name}.png"
            if len(source):
                ET.ElementTree(source).write(tmp / "layer.svg")
                subprocess.run(["resvg", "--zoom", "2", tmp / "layer.svg", tmp / "layer.png"], check=True)
                bounds, (iw, ih, left, top) = opaque_bounds(tmp / "layer.png")
                subprocess.run(["magick", tmp / "layer.png", "-crop", bounds, "+repage", *STABLE_PNG, dest / image], check=True)
                origin = [(2*xy[0]-left)/iw, (2*xy[1]-top)/ih]
            else:
                iw = ih = 1
                origin = [0, 0]
                subprocess.run(["magick", "-size", "1x1", "xc:none", *STABLE_PNG, dest / image], check=True)
            parts.append(dict(id=name, parent=parent, image=image, z=len(parts),
                              pivot=[a-b for a,b in zip(xy,parent_xy)], origin=origin,
                              size=[iw/2, ih/2], visible=node.get("display") != "none"))
            for child in node:
                if child.get("id"):
                    visit(child, name, xy)
        for child in root:
            visit(child, None, [0,0])
        # Scale reference: silhouette height of the stand pose from the ground line to the ear tips.
        subprocess.run(["resvg", "--zoom", "2", f"posed/{cat}-stand.svg", tmp / "stand.png"], check=True)
        top = opaque_bounds(tmp / "stand.png")[1][3] / 2
    ground = 260*scale + offset[1]
    eyes = [p["id"] for p in parts if p["id"].startswith("eyes-")]
    # The default eye variant is the one the master shows (exactly one may be visible).
    shown = [p["id"] for p in parts if p["id"] in eyes and p["visible"]]
    if len(shown) != 1:
        raise SystemExit(f"{cat}.svg must show exactly one eye variant, found {shown}")
    # Lip contact is (236,116) in the unbaked face, relative to mouth pivot (234,110).
    a = math.radians(7)
    lip = (2*1.06, 6*.99) if cat == "naval" else (2*math.cos(a)-6*math.sin(a), 2*math.sin(a)+6*math.cos(a))
    anchors = {"mouth":{"part":"mouth","offset":[d*scale for d in lip]}}
    write_json(dest/"rig.json", dict(size=[w,h], ground=ground, standingHeight=ground-top,
                                     pixelRatio=2, variants={"eyes":eyes}, anchors=anchors, parts=parts))
    result = {}
    for path in sorted(Path("poses").glob(f"{cat}-*.json")):
        recipe = json.loads(path.read_text())
        transforms = {}
        for name, value in recipe.items():
            # Eye variants keep their transforms; the "eyes" field selects the visible one.
            if name in eyes:
                value = {k: v for k, v in value.items() if k != "visible"}
                if not value:
                    continue
            transforms[name] = dict(value)
            if "translate" in value:
                transforms[name]["translate"] = [d*scale for d in value["translate"]]
        # Start from the master's visibility, then apply the pose's overrides, as pose.py does.
        visible = [eye for eye in eyes if recipe.get(eye, {}).get("visible", eye in shown)]
        if len(visible) != 1:
            raise SystemExit(f"pose {path.name} must show exactly one eye variant, found {visible}")
        result[path.stem[len(cat)+1:]] = dict(parts=transforms, eyes=visible[0])
    write_json(dest/"poses.json",result)


if __name__ == "__main__":
    for cat in ("naval","misia"):
        export(cat)
