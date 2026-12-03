"""Pack Blender's PNG renders into a Phaser JSON hash atlas (Pillow)."""
import json
import sys
from pathlib import Path
from PIL import Image, ImageDraw

def pack(output):
    frames = output / "frames"
    imgs = []
    for frame in range(1, 19):
        with Image.open(frames / f"jump-{frame:04}.png") as image:
            imgs.append(image.convert("RGBA"))
    gap = 2
    rows = []
    entries = {}
    x = y = row_height = width = 0
    for i, img in enumerate(imgs):
        box = img.getchannel("A").getbbox()
        assert box and 0 < box[0] < box[2] < img.width and 0 < box[1] < box[3] < img.height
        glyph = img.crop(box)
        w,h = glyph.size
        if x + w + gap * 2 > 1300:
            y += row_height
            x = row_height = 0
        pos = x+gap,y+gap
        rows.append((glyph,pos))
        entries[f"jump-{i:02}"] = dict(frame=dict(x=pos[0],y=pos[1],w=w,h=h),rotated=False,
            trimmed=True, spriteSourceSize=dict(x=box[0],y=box[1],w=w,h=h),
            sourceSize=dict(w=img.width,h=img.height))
        x += w+gap*2
        width = max(width,x)
        row_height = max(row_height,h+gap*2)
    height = y+row_height
    assert max(height,width) <= 2048
    atlas = Image.new("RGBA",(width,height))
    for glyph,pos in rows:
        atlas.paste(glyph,pos)
    file = 'naval-box-jump'
    atlas.save(output / (file+'.png'),optimize=True)
    metadata = dict(frames=entries,meta=dict(image=file+'.png',format="RGBA8888",size=dict(w=width,h=height),scale="1"))
    (output / (file+'.json')).write_text(json.dumps(metadata,indent=2)+'\n')
    sheet = Image.new("RGB",(4*210,2*179),"#e9dcc7")
    draw=ImageDraw.Draw(sheet)
    for i,(frame,label) in enumerate([(0,"01  Ready"),(3,"04  Gather"),(5,"06  Push-off"),(8,"09  Tuck"),
                                       (10,"11  Apex"),(13,"14  Reach"),(15,"16  Cushion"),(17,"18  Sit")]):
        x=i%4*210
        y=i//4*179
        small=imgs[frame].resize((200,160),Image.Resampling.LANCZOS)
        sheet.paste(small,(x+5,y),small)
        draw.text((x+10,y+157),label,fill="#463c37")
    sheet.save(output / "contact-sheet.png")

if __name__ == "__main__":
    pack(Path(sys.argv[1]))
