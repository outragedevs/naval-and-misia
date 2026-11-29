"""Fail unless every pose rebuilt from the export matches its source render, as a whole and part by
part, and every exported texture keeps the colours of its source drawing."""
import copy
import operator
import os
import re
import subprocess
import sys
import tempfile
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path
import xml.etree.ElementTree as ET
from export import opaque_bounds
from verify import compose, load

# Colour distance below which two pixels count as equal.
FUZZ = "5%"
# Differing pixels at 2x left after removing 1-2 px wide anti-aliasing seams. Clean builds stay at
# 21 or below. The opening also hides shifted thin details, so the per-part check below covers those.
TOLERANCE = 64
# Per-part limits at 2x. A part's export render may sit at most OFFSET px away from its source
# render (best alignment, searched up to REACH px each way), and without a shift the alpha
# difference may reach MISFIT of their combined coverage. Clean builds stay at 0.4 px and 0.09;
# a part moved by 1 design pixel sits 2 px away.
OFFSET = 1.0
REACH = 8
MISFIT = 0.25
# Colour limits at 2x. At rest every texture lands 1:1 on the pixel grid, so a part drawn alone from
# the export must repeat the same part drawn alone from the master SVG. A pixel counts as changed when
# one premultiplied RGBA channel moves by more than COLOUR_LEVEL of 255, and a part fails with more
# than COLOUR_PIXELS changed pixels. Clean builds differ by 0 levels in every pixel of every part.
# The smallest change tested, a quarter of Naval's 4 px wide paw stroke in red, changes 10 pixels;
# the faintest, Misia's darkest fur 8 % brighter, moves over 20000 pixels by 3 to 8 levels.
COLOUR_LEVEL = 2
COLOUR_PIXELS = 4
# Pose fields that only move, hide or restack a part. Textures belong to the rig, so as long as a pose
# carries nothing else, every pose shows the textures the colour check verified at rest.
POSE_FIELDS = {"translate", "rotate", "scale", "visible", "front"}


def geometry(png):
    w, h, x, y = subprocess.check_output(["magick", "identify", "-format", "%w %h %X %Y", png], text=True).split()
    return int(w), int(h), int(x), int(y)


def difference(source, rebuilt, tmp):
    """Count differing pixels once both images sit on one canvas at their page offsets."""
    sizes = [geometry(p) for p in (source, rebuilt)]
    x0, y0 = min(s[2] for s in sizes), min(s[3] for s in sizes)
    w, h = max(s[2]+s[0] for s in sizes) - x0, max(s[3]+s[1] for s in sizes) - y0
    aligned = []
    for i, (path, (_, _, x, y)) in enumerate(zip((source, rebuilt), sizes)):
        aligned.append(tmp / f"{i}.png")
        subprocess.run(["magick", "-size", f"{w}x{h}", "xc:none", "(", path, "-repage", f"+{x-x0}+{y-y0}", ")",
                        "-layers", "flatten", aligned[-1]], check=True)
    mask = tmp / "mask.png"
    compare = subprocess.run(["magick", "compare", "-fuzz", FUZZ, "-metric", "AE", "-compose", "src",
                              "-highlight-color", "white", "-lowlight-color", "black", *aligned, mask],
                             capture_output=True, text=True)
    if compare.returncode > 1:
        sys.exit(compare.stderr)
    # Opening with a 3x3 square drops thin seams and keeps every blob at least 3 px wide.
    count = subprocess.check_output(["magick", mask, "-alpha", "off", "-colorspace", "gray", "-morphology", "Open",
                                     "Square:1", "-format", "%[fx:round(mean*w*h)]", "info:"], text=True)
    return int(count)


def shown(node, ids):
    """Append the ids of all displayed groups in drawing order."""
    if node.get("display") == "none":
        return ids
    if node.get("id"):
        ids.append(node.get("id"))
    for child in node:
        shown(child, ids)
    return ids


def isolate(root, part):
    """Copy of a posed SVG in which only `part` keeps its own drawing; all transforms stay."""
    root = copy.deepcopy(root)
    for node in list(root.iter()):
        if node.get("id") != part:
            for child in [c for c in node if not c.get("id")]:
                node.remove(child)
    return root


def bounds(alpha, w):
    """Bounding box (x0, y0, x1, y1) of all non-transparent pixels, or None."""
    rows = [y for y in range(len(alpha) // w) if alpha[y*w:(y+1)*w].strip(b"\0")]
    if not rows:
        return None
    spans = [(w - len(alpha[y*w:(y+1)*w].lstrip(b"\0")), len(alpha[y*w:(y+1)*w].rstrip(b"\0"))) for y in rows]
    return min(s[0] for s in spans), rows[0], max(s[1] for s in spans), rows[-1] + 1


def misfit(source, rebuilt, w, box, dx, dy):
    """Summed alpha difference inside box once the rebuilt plane is read dx, dy px further on."""
    x0, y0, x1, y1 = box
    return sum(sum(map(abs, map(operator.sub, source[y*w+x0:y*w+x1], rebuilt[(y+dy)*w+x0+dx:(y+dy)*w+x1+dx])))
               for y in range(y0, y1))


def offset(source, rebuilt, w, box):
    """Sub-pixel shift (dx, dy) that best aligns rebuilt with source, and the misfit without a shift."""
    cost = {}
    def at(dx, dy):
        if (dx, dy) not in cost:
            cost[dx, dy] = misfit(source, rebuilt, w, box, dx, dy)
        return cost[dx, dy]
    # Walk downhill from no shift to the best whole-pixel alignment within REACH.
    best = (0, 0)
    while True:
        step = min(((best[0]+i, best[1]+j) for i in (-1, 0, 1) for j in (-1, 0, 1)
                    if max(abs(best[0]+i), abs(best[1]+j)) <= REACH), key=lambda k: (at(*k), k != best))
        if step == best:
            break
        best = step
    # A parabola through the best step and its neighbours on each axis gives the sub-pixel position.
    found = []
    for axis in (0, 1):
        near = [tuple(b + d * (k == axis) for k, b in enumerate(best)) for d in (-1, 0, 1)]
        if all(max(map(abs, n)) <= REACH for n in near):
            low, mid, high = (at(*n) for n in near)
            if low + high > 2 * mid:
                found.append(best[axis] + (low - high) / (2 * (low + high - 2 * mid)))
                continue
        found.append(float(best[axis]))
    return found, cost[0, 0]


def pad(alpha, w, h, margin):
    """Alpha plane with a transparent margin on every side, as (plane, new width)."""
    side = b"\0" * margin
    wide = w + 2 * margin
    rows = b"".join(side + alpha[y*w:(y+1)*w] + side for y in range(h))
    return b"\0" * (margin * wide) + rows + b"\0" * (margin * wide), wide


def compare_part(name, source, rebuilt, w, h):
    """Describe how one part's export render differs from its source render, or return None."""
    box_s, box_e = bounds(source, w), bounds(rebuilt, w)
    if not box_s or not box_e:
        return None if box_s == box_e else f"{name}: drawn on one side only"
    # The box reaches REACH px beyond the drawing and the search reads REACH px further, so a transparent
    # margin of twice REACH lets pixels at the image border be measured like all others.
    margin = 2 * REACH
    (source, _), (rebuilt, w) = (pad(plane, w, h, margin) for plane in (source, rebuilt))
    box = (min(box_s[0], box_e[0]) + margin - REACH, min(box_s[1], box_e[1]) + margin - REACH,
           max(box_s[2], box_e[2]) + margin + REACH, max(box_s[3], box_e[3]) + margin + REACH)
    (dx, dy), cost = offset(source, rebuilt, w, box)
    fit = cost / (sum(source) + sum(rebuilt))
    report = f"{name}: offset {dx:+.2f} {dy:+.2f} px, misfit {fit:.3f}"
    return report if max(abs(dx), abs(dy)) > OFFSET or fit > MISFIT else None


def rest_pose(rig, part):
    """A pose with every part at rest and shown, `part` included even if it is an eye variant."""
    eyes = rig["variants"]["eyes"]
    return {"parts": {p["id"]: {"visible": True} for p in rig["parts"]}, "eyes": part if part in eyes else eyes[0]}


def unhide(root):
    """Copy of a master SVG with every group displayed, so hidden variants render too."""
    root = copy.deepcopy(root)
    for node in root.iter():
        node.attrib.pop("display", None)
    return root


def write_pair(folder, i, source, rebuilt, renders):
    """Write the source and export SVG of one part render and queue both for rendering."""
    for side, svg in (("s", source), ("e", rebuilt)):
        (folder / f"{i}{side}.svg").write_bytes(ET.tostring(svg))
        renders.append(folder / f"{i}{side}")


def check_parts(jobs, exports, tmp):
    """Render every displayed part alone from source and export and compare their alpha shapes per pose;
    render every part alone at rest from both sides and compare its colours."""
    renders, poses, rests = [], [], []
    for cat, pose, posed, (rig, data, textures) in jobs:
        folder = tmp / f"{cat}-{pose}"
        folder.mkdir()
        drawn = []
        compose(rig, data, textures, drawn=drawn)
        source = ET.parse(posed).getroot()
        order = shown(source, [])
        names = [p for p in order if p in drawn]
        for i, part in enumerate(names):
            write_pair(folder, i, isolate(source, part), compose(rig, data, textures, only=part), renders)
        poses.append((cat, pose, folder, order, drawn, names))
    for cat, (rig, _, textures) in exports.items():
        folder = tmp / f"{cat}-rest"
        folder.mkdir()
        master = unhide(ET.parse(f"{cat}.svg").getroot())
        names = [p["id"] for p in rig["parts"]]
        for i, part in enumerate(names):
            write_pair(folder, i, isolate(master, part), compose(rig, rest_pose(rig, part), textures, only=part), renders)
        # Name the poses that show each part, so a colour failure says where it will be seen.
        seen = [[p[1] for p in poses if p[0] == cat and part in p[4]] for part in names]
        rests.append((cat, folder, names, seen))
    with ThreadPoolExecutor(os.cpu_count()) as pool:
        list(pool.map(lambda p: subprocess.run(["resvg", "--zoom", "2", p.with_suffix(".svg"), p.with_suffix(".png")],
                                               check=True), renders))
    # Measuring is pure Python, so it runs in processes rather than threads.
    with ProcessPoolExecutor(os.cpu_count()) as pool:
        found = list(pool.map(check_pose, *zip(*poses))) if poses else []
        found += list(pool.map(check_rest, *zip(*rests))) if rests else []
    return [f for failures in found for f in failures]


def colour_change(source, rebuilt, w):
    """Number of pixels whose premultiplied RGBA moves by more than COLOUR_LEVEL, and the largest move."""
    changed = largest = 0
    row = 4 * w
    for start in range(0, len(source), row):
        # Identical rows are the rule, so only rows that differ are examined pixel by pixel.
        if source[start:start+row] == rebuilt[start:start+row]:
            continue
        for i in range(start, start + row, 4):
            a, b = source[i+3], rebuilt[i+3]
            move = max(abs(a - b), *(abs(source[i+c] * a - rebuilt[i+c] * b) // 255 for c in range(3)))
            changed += move > COLOUR_LEVEL
            largest = max(largest, move)
    return changed, largest


def check_rest(cat, folder, names, seen):
    """Compare the colours of every part drawn alone at rest from the master SVG and from the export."""
    files = [folder / f"{i}{side}.png" for i in range(len(names)) for side in "se"]
    w, h = geometry(files[0])[:2]
    pixels = subprocess.check_output(["magick", *files, "-depth", "8", "rgba:-"])
    size = 4 * w * h
    if len(pixels) != size * len(files):
        return [f"{cat}: rest renders differ in size"]
    failures = []
    for i, name in enumerate(names):
        changed, largest = colour_change(pixels[2*i*size:(2*i+1)*size], pixels[(2*i+1)*size:(2*i+2)*size], w)
        if changed > COLOUR_PIXELS:
            where = f"poses {' '.join(seen[i])}" if seen[i] else "no pose"
            failures.append(f"{cat} {name}: at rest {changed} pixels differ from the source drawing by up to "
                            f"{largest} of 255 (limit {COLOUR_PIXELS} pixels over {COLOUR_LEVEL}), seen in {where}")
    return failures


def stacking(order, drawn):
    """Name the parts drawn on one side only, or the first place where the drawing order differs."""
    only = [f"{side} only: {' '.join(p for p in a if p not in b)}" for side, a, b in
            (("source", order, drawn), ("export", drawn, order)) if set(a) - set(b)]
    if only:
        return "displayed parts differ, " + "; ".join(only)
    i = next(i for i, (a, b) in enumerate(zip(order, drawn)) if a != b)
    return f"drawing order differs: source {' '.join(order[i:])}, export {' '.join(drawn[i:])}"


def check_pose(cat, pose, folder, order, drawn, names):
    """Check one pose's drawing order and compare the alpha planes of its part renders."""
    failures = []
    if order != drawn:
        failures.append(f"{cat} {pose}: {stacking(order, drawn)}")
    if not names:
        return failures
    files = [folder / f"{i}{side}.png" for i in range(len(names)) for side in "se"]
    w, h = geometry(files[0])[:2]
    planes = subprocess.check_output(["magick", *files, "-alpha", "extract", "-depth", "8", "gray:-"])
    if len(planes) != w * h * len(files):
        return failures + [f"{cat} {pose}: part renders differ in size"]
    for i, name in enumerate(names):
        found = compare_part(name, planes[2*i*w*h:(2*i+1)*w*h], planes[(2*i+1)*w*h:(2*i+2)*w*h], w, h)
        if found:
            failures.append(f"{cat} {pose} {found}")
    return failures


def main():
    # The committed recipes poses/<cat>-<pose>.json list every expected pose; renders are generated.
    expected = sorted(re.fullmatch(r"([^-]+)-(.+)", p.stem).groups() for p in Path("poses").glob("*.json"))
    if not expected:
        sys.exit("Export check failed: no pose recipes in poses/")
    failures, jobs, exports = [], [], {}
    with tempfile.TemporaryDirectory() as folder:
        for cat, pose in expected:
            pair = Path("out", f"{cat}-{pose}@2x.png"), Path("export", cat, "verify", f"{pose}.png")
            missing = [str(p) for p in pair if not p.exists()]
            if missing:
                failures.append(f"{cat} {pose}: missing {', '.join(missing)}")
                continue
            count = difference(*pair, Path(folder))
            print(f"{cat} {pose}: {count} differing pixels")
            if count > TOLERANCE:
                failures.append(f"{cat} {pose}: rebuilt pose differs from the source render by {count} pixels (tolerance {TOLERANCE})")
            if cat not in exports:
                exports[cat] = load(Path("export", cat))
            if pose not in exports[cat][1]:
                failures.append(f"{cat} {pose}: missing from export/{cat}/poses.json")
                continue
            rig, poses, textures = exports[cat]
            # The lower edge of the last nontransparent pixel includes antialiasing.
            # Convert texture pixels to design pixels; allow one design pixel of rounding.
            _, (_, height, _, top) = opaque_bounds(pair[1])
            bottom = (top + height) / rig["pixelRatio"]
            ground = rig["ground"]
            if not height or abs(bottom - ground) > 1:
                failures.append(f"{cat} {pose}: silhouette bottom {bottom:.2f}, ground {ground:.2f}")
            extra = sorted({f for f in poses[pose] if f not in ("parts", "eyes")} |
                           {f for motion in poses[pose]["parts"].values() for f in motion if f not in POSE_FIELDS})
            if extra:
                failures.append(f"{cat} {pose}: pose fields beyond moving, hiding and restacking parts: {' '.join(extra)}")
            jobs.append((cat, pose, Path("posed", f"{cat}-{pose}.svg"), (rig, poses[pose], textures)))
        failures += check_parts(jobs, exports, Path(folder))
    if failures:
        sys.exit("Export check failed:\n" + "\n".join(failures))


if __name__ == "__main__":
    main()
