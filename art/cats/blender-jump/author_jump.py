"""Generate and render Naval's orthographic cutout jump in Blender.

blender -b -P author_jump.py -- /path/to/project_happy /path/to/output
"""
import json
import math
import os
import sys
from pathlib import Path

import bpy

project, output = (Path(arg).resolve() for arg in sys.argv[sys.argv.index("--") + 1:])
source = project / "art/cats/export/naval"
rig = json.loads((source / "rig.json").read_text())
sit = json.loads((source / "poses.json").read_text())["sit"]["parts"]
output.mkdir(parents=True, exist_ok=True)
(output / "frames").mkdir(exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
# Keep only the authoring workspace. Factory workspaces can retain personal
# file-browser histories in their fixed-size DNA buffers, even after clearing them.
other_workspaces = [w for w in bpy.data.workspaces if w != bpy.context.workspace]
other_screens = {screen for w in other_workspaces for screen in w.screens}
bpy.data.batch_remove(other_workspaces + list(other_screens))
os.chdir(source)
scene = bpy.context.scene
scene.name = "Naval - jump into the cardboard box"
scene.render.engine = "CYCLES"
scene.cycles.samples = 64
scene.cycles.use_denoising = False
scene.cycles.transparent_max_bounces = 32
scene.render.film_transparent = True
scene.render.resolution_x = 400
scene.render.resolution_y = 320
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
scene.render.fps = 24
scene.frame_start = 1
scene.frame_end = 18
scene.view_settings.view_transform = "Standard"
scene.render.filter_size = 1
scene.render.dither_intensity = 0
bpy.context.preferences.filepaths.save_version = 0

def empty(name):
    obj = bpy.data.objects.new(name, None)
    scene.collection.objects.link(obj)
    obj.empty_display_size = 4
    return obj

camera_data = bpy.data.cameras.new("Sprite frame - orthographic")
camera = bpy.data.objects.new("Camera", camera_data)
scene.collection.objects.link(camera)
camera.location = (157, -136, 50)
camera_data.type = "ORTHO"
camera_data.ortho_scale = 400
scene.camera = camera

def card(part, control):
    width, height = part["size"]
    ox, oy = part["origin"]
    left, top = -ox * width, oy * height
    verts = [(left, top-height, 0), (left+width, top-height, 0),
             (left+width, top, 0), (left, top, 0)]
    mesh = bpy.data.meshes.new(part["id"])
    mesh.from_pydata(verts, [], [(0, 1, 2, 3)])
    uv = mesh.uv_layers.new()
    for loop, co in zip(uv.data, [(0,0), (1,0), (1,1), (0,1)]):
        loop.uv = co
    obj = bpy.data.objects.new("Paint - " + part["id"], mesh)
    scene.collection.objects.link(obj)
    obj.parent = control
    obj.location.z = part["z"] * 0.05
    mat = bpy.data.materials.new(part["id"])
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    nodes.clear()
    link = mat.node_tree.links.new
    tex = nodes.new("ShaderNodeTexImage")
    image = bpy.data.images.load(part["image"])
    image.pack()
    image.filepath = "//packed/" + Path(part["image"]).name
    for packed in image.packed_files:
        packed.filepath = image.filepath
    tex.image = image
    tex.extension = "CLIP"
    trans = nodes.new("ShaderNodeBsdfTransparent")
    emit = nodes.new("ShaderNodeEmission")
    mix = nodes.new("ShaderNodeMixShader")
    out = nodes.new("ShaderNodeOutputMaterial")
    link(tex.outputs["Color"], emit.inputs["Color"])
    link(tex.outputs["Alpha"], mix.inputs[0])
    link(trans.outputs[0], mix.inputs[1])
    link(emit.outputs[0], mix.inputs[2])
    link(mix.outputs[0], out.inputs[0])
    mesh.materials.append(mat)

controls = {}
for part in rig["parts"]:
    ctl = empty(part["id"])
    ctl.parent = controls.get(part["parent"])
    controls[part["id"]] = ctl
    if part["visible"] and max(part["size"]) > 1:
        card(part, ctl)

# Angles are clockwise in the original illustration's downward-y coordinates.
# Each part uses rotation, translation and scale about its original cutout joint.
def pose(body, head, tail, tip, rear, rear_paw, fore, fore_paw, far, ears):
    out = {"body":body, "head":head, "tail":tail, "tail-2":tip,
           "leg-bl":rear, "paw-bl":rear_paw, "leg-fl":fore, "paw-fl":fore_paw,
           "ear-l":ears, "ear-r":ears * .68}
    for near, distant in [("bl","br"), ("fl","fr")]:
        for prefix in ["leg-", "paw-"]:
            current = out[prefix+near]
            values = list(current) if isinstance(current, tuple) else [current]
            values[0] += far if near == "fl" else -far
            out[prefix+distant] = tuple(values)
    return out

# A planted gather, a hind-leg push, a long low reach, then a soft tucked apex.
keys = {
    1: {},
    4: pose((4, -4, 21, 1.03, .90), -9, -13, -9, (-21, 0, 0, 1, .80), 32,
            (11, 0, 0, 1, .80), -12, 4, 3),
    6: pose((-17, -3, -1, 1.055, .98), 6, -21, -16, 43, 13,
            -40, -6, 18, 7),
    9: pose((-16, 0, -4, 1.045, .96), 7, 5, 6, (-44, 0, 0, 1, .80), 78,
            (-25, 0, 0, 1, .87), 55, 16, 8),
    11: pose((-6, 0, -3, 1.02, .94), 4, 15, 11, (-55, 0, 0, 1, .74), 88,
             (-22, 0, 0, 1, .75), 71, 14, 4),
    14: pose((5, 0, 0, 1, 1), -5, 6, 4, (-31, 0, 0, 1, .92), 42,
             -19, 3, 5, -2),
    16: pose((-14, 2, 22, 1.035, .91), 10, (-31, 4, 5, .88, .90), 3, (11, 3, 4, 1.14, .50), 22,
             (6, 0, 0, 1, .83), -7, 3, 3),
    18: {name: (p.get("rotate",0), *p.get("translate",[0,0]), *p.get("scale",[1,1]))
         for name,p in sit.items()}
}
for f, name in [(1,"Ready"),(4,"Gather"),(6,"Hind-leg push"),(9,"Tuck"),
                (11,"Apex"),(14,"Reach"),(16,"Absorb"),(18,"Sit")]:
    scene.timeline_markers.new(name, frame=f)
for part in rig["parts"]:
    name = part["id"]
    ctl = controls[name]
    if not any(name in pose_data for pose_data in keys.values()):
        ctl.location = (part["pivot"][0], -part["pivot"][1], 0)
        continue
    for frame, pose_data in keys.items():
        raw = pose_data.get(name, 0)
        values = list(raw) if isinstance(raw, tuple) else [raw]
        angle, dx, dy, sx, sy = values + [0,0,0,1,1][len(values):]
        ctl.location = (part["pivot"][0]+dx, -part["pivot"][1]-dy, 0)
        ctl.rotation_euler.z = -math.radians(angle)
        ctl.scale = (sx,sy,1)
        for attr in ["location","rotation_euler","scale"]:
            ctl.keyframe_insert(data_path=attr, frame=frame, group=name)
scene.frame_set(1)
scene.render.filepath = "//frames/jump-"
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type == "VIEW_3D":
            area.spaces.active.region_3d.view_perspective = "CAMERA"
            area.spaces.active.shading.type = "MATERIAL"
bpy.ops.wm.save_as_mainfile(filepath=str(output/"naval-box-jump.blend"),relative_remap=False)
scene.render.filepath = str(output / "frames" / "jump-")
bpy.ops.render.render(animation=True)
