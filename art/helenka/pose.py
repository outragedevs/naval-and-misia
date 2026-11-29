"""Apply a cut-out pose: python3 pose.py master.svg pose.json output.svg."""
import json
import sys
from pathlib import Path
import xml.etree.ElementTree as ET

ET.register_namespace("", "http://www.w3.org/2000/svg")


def apply(master, pose):
    root = ET.parse(master).getroot()
    groups = {node.get("id"): node for node in root.iter() if node.get("id")}
    for name, values in pose.items():
        node = groups[name]
        x, y = map(float, node.attrib["data-pivot"].split(","))
        dx, dy = values.get("translate", [0, 0])
        sx, sy = values.get("scale", [1, 1])
        angle = values.get("rotate", 0)
        node.set("transform", f"translate({dx} {dy}) translate({x} {y}) rotate({angle}) scale({sx} {sy}) translate({-x} {-y})")
        # Stacking rule (same as verify.py): a "front" part moves after its siblings within its
        # own parent; several front parts end up in the order of their entries in the pose.
        if values.get("front"):
            parent = next(parent for parent in root.iter() if node in list(parent))
            parent.remove(node)
            parent.append(node)
        if "visible" in values:
            node.set("display", "inline" if values["visible"] else "none")
    return root


if __name__ == "__main__":
    master, pose, output = sys.argv[1:]
    ET.ElementTree(apply(master, json.loads(Path(pose).read_text()))).write(output, encoding="unicode")
