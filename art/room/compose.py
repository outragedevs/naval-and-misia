"""Compose preview scenes of the layered room with both cats. Run from art/room."""
import json
import re
import subprocess
import tempfile
from math import floor
from pathlib import Path
from xml.etree import ElementTree as ET

SVG = 'http://www.w3.org/2000/svg'
ET.register_namespace('', SVG)
XLINK='http://www.w3.org/1999/xlink'
ET.register_namespace('xlink', XLINK)
layout = json.loads(Path('layout.json').read_text())
props = layout['props']
Path('comp').mkdir(exist_ok=True)

def placed(filename, x=0, y=0, prefix=''):
    node = ET.parse(filename).getroot()
    node.set('x', str(x))
    node.set('y', str(y))
    if prefix:
        for child in node.iter():
            if 'id' in child.attrib:
                child.set('id',prefix+'-'+child.get('id'))
    return node

def check_prop(name, directory, expected_size=None):
    source = Path('props', name + '.svg')
    root = ET.parse(source).getroot()
    w, h = (int(root.get(k)) for k in ('width', 'height'))
    if expected_size is not None and (w, h) != expected_size:
        raise SystemExit(f'{name}: expected {expected_size[0]}×{expected_size[1]}, got {w}×{h}')
    margin = max(w, h)
    small, large = (directory / f'{size}.png' for size in ('small', 'large'))
    subprocess.run(['resvg', '--zoom', '2', source, small], check=True)
    root.attrib.update(width=str(w+2*margin), height=str(h+2*margin),
                       viewBox=f'{-margin} {-margin} {w+2*margin} {h+2*margin}')
    subprocess.run(['resvg', '--resources-dir', '.', '--zoom', '2', '-', large], input=ET.tostring(root), check=True)
    # Include antialiased strokes. The clear one-pixel border also handles props
    # that paint the entire viewport. Bounds and padding are in 2x raster pixels.
    def bounds(image):
        value = subprocess.check_output(['magick', image, '-alpha', 'extract', '-threshold', '0',
                '-bordercolor', 'black', '-border', '1', '-format', '%@', 'info:'], text=True)
        width, height, x, y = map(int, re.fullmatch(r'(\d+)x(\d+)\+(\d+)\+(\d+)', value).groups())
        if width == 0 or height == 0:
            raise SystemExit(f'{name}: prop has no painted pixels')
        return x-1, y-1, x-1+width, y-1+height
    clipped = bounds(small)
    expanded = tuple(v - 2*margin for v in bounds(large))
    if any(abs(a-b) > 1 for a,b in zip(clipped, expanded)):
        raise SystemExit(f'{name}: clipped prop; bounds at 2x {clipped}, expanded {expanded}')

with tempfile.TemporaryDirectory() as folder:
    for prop_name in props:
        check_prop(prop_name, Path(folder))
    check_prop('box-tail', Path(folder), (100, 148))

def scene_layer(filename, bounds, tall):
    node=placed(filename,bounds['x'],bounds['y'])
    if not tall:
        # Clip each landscape layer at its original canvas before compositing.
        w,h=layout['canvas']
        node.attrib.update(x='0',y='0',width=str(w),height=str(h),viewBox=f'0 0 {w} {h}')
    return node

# The preview stage has its own working directory. Resolve the source from this script.
layout_source = Path(__file__).resolve().parents[2] / 'src/game/layout.ts'
try:
    layout_text = layout_source.read_text()
except OSError as error:
    raise SystemExit(f'Cannot read safe-area dimensions from {layout_source}: {error}')

def safe_dimension(name):
    matches = re.findall(rf'^export const {name} = ([1-9][0-9]*);[ \t]*$', layout_text, re.M)
    if len(matches) != 1:
        raise SystemExit(f'{layout_source}: expected one positive integer declaration for {name}')
    return int(matches[0])

width, height = map(safe_dimension, ('SAFE_WIDTH', 'SAFE_HEIGHT'))
canvas_width, canvas_height = layout['canvas']
safe = ((canvas_width-width)/2, (canvas_height-height)/2, width, height)
EDGE_BAND_ROWS = 16

def world_crop(aspect):
    x, y, width, height = safe
    world_width = max(width, floor(height * aspect + 0.5))
    world_height = max(height, floor(width / aspect + 0.5))
    return x + (width-world_width)/2, y + (height-world_height)/2, world_width, world_height

previews = [
    ('', (0, 0, *layout['canvas'])),
    ('-safe', safe),
    ('-wide', world_crop(433 / 200)),
    ('-ultrawide', world_crop(32 / 9)),
    ('-tall', world_crop(9 / 22)),
    ('-extreme', world_crop(9 / 30)),
]
def check_edges(filename, bounds, edges):
    png=subprocess.check_output(['resvg',filename,'-c'])
    width,height=bounds['width'],bounds['height']
    rgba=subprocess.check_output(['magick','png:-','-depth','8','rgba:-'],input=png)
    margin=bounds['side_margin']*4
    # Compare visible paint over black and white, allowing two 8-bit steps
    # for quantization. Sample the whole approach to catch a narrow stripe
    # even when both endpoint columns agree. The background probes sit on
    # plain plaster, trim and floor outside the silhouettes and grain.
    probe_rows={-1070,-995,-965,-580,0, 660, 720, 820, 1010, 1200, 1450, 1700, 2080}
    def tone(pixel):
        alpha=pixel[3]
        black=[round(c*alpha/255) for c in pixel[:3]]
        return black+[c+255-alpha for c in black]
    for y in range(height):
        row=rgba[y*width*4:(y+1)*width*4]
        for side,strip in [('left',row[:margin]),('right',row[-margin:])]:
            if strip != strip[:4]*bounds['side_margin']:
                raise SystemExit(f'{filename}: {side} margin varies at rendered row {y}')
            world_y=y+bounds['y']
            # At panel height the door and bench cover most of the probes.
            # Check the exposed plaster up to each silhouette as well.
            panel=world_y==560 and filename.startswith('bg/')
            if filename.startswith('light/') or world_y in probe_rows or panel:
                x=bounds['side_margin'] if side=='left' else width-1-bounds['side_margin']
                step=1 if side=='left' else -1
                length=(32-x if side=='left' else x-1985) if panel else 101
                reference=tone(strip[:4])
                region=row[4*x:4*(x+length)] if step==1 else row[4*(x-length+1):4*(x+1)]
                for pixel in set(zip(*[iter(region)]*4)):
                    if any(abs(a-b)>2 for a,b in zip(reference,tone(pixel))):
                        raise SystemExit(f'{filename}: {side} tone changes near row {y}')
    for side,start in [('top',0),('bottom',height-EDGE_BAND_ROWS)]:
        paint=edges[side]
        color,alpha=(paint,1) if isinstance(paint,str) else (paint['color'],paint['opacity'])
        expected=bytes.fromhex(color[1:])+bytes([round(alpha*255)])
        flat_row=expected*width
        for y in range(start,start+EDGE_BAND_ROWS):
            if rgba[y*width*4:(y+1)*width*4] != flat_row:
                raise SystemExit(f'{filename}: {side} row {y} must be uniformly #{expected.hex()} (RGBA)')


def append_layer(root, filename, bounds, edges, crop, upright):
    x,y,w,h=crop
    top=bounds['y']
    bottom=top+bounds['height']
    node=scene_layer(filename,bounds,upright)
    left=bounds['x']
    right=left+bounds['width']
    if x < left or x+w > right:
        node=scene_layer(filename,bounds,True)
        combined=ET.Element('{'+SVG+'}g')
        # Join within the verified margin so the fractional boundary pixel
        # receives either the scene or its extension, exactly once.
        inset=bounds['side_margin']/2
        lo=left+inset if x < left else left
        hi=right-inset if x+w > right else right
        mask_id=Path(filename).stem+'-sides'
        mask=ET.SubElement(combined,'{'+SVG+'}mask',dict(id=mask_id,maskUnits='userSpaceOnUse',
            x=str(x),y=str(top),width=str(w),height=str(bottom-top)))
        ET.SubElement(mask,'{'+SVG+'}rect',dict(x=str(lo),y=str(top),width=str(hi-lo),
            height=str(bottom-top),fill='white',**{'shape-rendering':'crispEdges'}))
        layer_id=mask_id+'-art'
        definitions=ET.SubElement(combined,'{'+SVG+'}defs')
        ET.SubElement(definitions,'{'+SVG+'}g',id=layer_id).append(node)
        def use_layer(parent):
            ET.SubElement(parent,'{'+SVG+'}use',{'{'+XLINK+'}href':'#'+layer_id})
        use_layer(ET.SubElement(combined,'{'+SVG+'}g',dict(mask=f'url(#{mask_id})')))
        for side,start,end in [('left',x,lo),('right',hi,x+w)]:
            if start >= end:
                continue
            # Magnify one flat vector column horizontally. Rendering it at
            # the scene's vertical scale preserves subpixel rail coverage.
            sample=left+2 if side=='left' else right-8
            clip_id=f'{mask_id}-{side}'
            clip=ET.SubElement(combined,'{'+SVG+'}mask',dict(id=clip_id,maskUnits='userSpaceOnUse',
                x=str(x),y=str(top),width=str(w),height=str(bottom-top)))
            ET.SubElement(clip,'{'+SVG+'}rect',dict(x=str(start),y=str(top),width=str(end-start),
                height=str(bottom-top),fill='white',**{'shape-rendering':'crispEdges'}))
            extension=ET.SubElement(combined,'{'+SVG+'}g',dict(mask=f'url(#{clip_id})'))
            column=ET.SubElement(extension,'{'+SVG+'}svg',dict(x=str(start-2),y=str(top),
                width=str(end-start+4),height=str(bottom-top),
                viewBox=f'{sample} {top} {inset} {bottom-top}',preserveAspectRatio='none'))
            use_layer(column)
        node=combined
    if y >= top and y+h <= bottom:
        root.append(node)
        return
    # Cut within the solid margins. Use complementary hard masks so a
    # fractional device pixel belongs to exactly one paint, even at low zoom.
    upper=top+EDGE_BAND_ROWS if y < top else top
    lower=bottom-EDGE_BAND_ROWS if y+h > bottom else bottom
    mask_id='edge-mask-'+Path(filename).stem
    mask=ET.SubElement(root,'{'+SVG+'}mask',dict(id=mask_id,maskUnits='userSpaceOnUse',
                       x=str(x),y=str(y),width=str(w),height=str(h)))
    def band(parent,start,end,color,alpha):
        ET.SubElement(parent,'{'+SVG+'}rect',{'x':str(x),'y':str(start),'width':str(w),
                      'height':str(end-start),'fill':color,'opacity':str(alpha),
                      'shape-rendering':'crispEdges'})
    band(mask,upper,lower,'white',1)
    for side,start,end in [('top',y,upper),('bottom',lower,y+h)]:
        if end <= start:
            continue
        paint=edges[side]
        color,alpha=(paint,1) if isinstance(paint,str) else (paint['color'],paint['opacity'])
        band(root,start,end,color,alpha)
    clipped=ET.SubElement(root,'{'+SVG+'}g',dict(mask=f'url(#{mask_id})'))
    clipped.append(node)

bg=layout['background']
light=layout['light']
check_edges('bg/room-bg.svg',bg,bg['edge'])
for name in ('dim','sunny','evening'):
    filename=f'light/light-{name}.svg'
    check_edges(filename,light,light['edge'][name])

def compose(state):
    morning = state == 'morning'
    curtain = 'closed' if morning else 'open'
    names = ['rug','shelf','cup','dresser','dresser-front','basket',
             'box','box-front','yarn','curtain-rod','windowsill','pear-print','geranium',
             'curtain-left-'+curtain,'curtain-right-'+curtain,
             'window-sash-'+('ajar' if state=='sunny' else 'closed'),
             'glasses-peek' if morning else 'glasses']
    if state=='sunny':
        names.extend(['sun-patch','bowl'])
    if state=='evening':
        names.append('box-two-holes')
    layers=[]
    for name in names:
        p=props[name]
        x,y=p.get('positions',{}).get(state,(p['x'],p['y']))
        layers.append((p['z'],placed('props/'+name+'.svg',x,y)))
    if state=='sunny':
        p=props['treat']
        for dx,dy in [(0,-2),(20,-5),(39,-3),(55,0),(15,2),(36,2)]:
            layers.append((p['z'],placed('props/treat.svg',p['x']+dx,p['y']+dy)))
    positions={'morning':[(627,522),(896,587)],'sunny':[(583,501),(925,531)],
               'evening':[(605,527),(929,505)]}
    for name,(x,y) in zip(('naval','misia'),positions[state]):
        width,height=(198,17) if name=='naval' else (141,13)
        cx,cy=(x+157,y+253) if name=='naval' else (x+124,y+195)
        shadow=ET.Element('{'+SVG+'}ellipse',dict(cx=str(cx),cy=str(cy),rx=str(width/2),ry=str(height/2),fill='#655c50',opacity='.18'))
        layers.append((layout['cat_z']-1,shadow))
        layers.append((layout['cat_z'],placed('../cats/'+name+'.svg',x,y,name)))
    objects=[v for _,v in sorted(layers,key=lambda a:a[0])]
    name={'morning':'dim','sunny':'sunny','evening':'evening'}[state]
    lightfile=f'light/light-{name}.svg'
    for suffix,(x,y,w,h) in previews:
        root=ET.Element('{'+SVG+'}svg',dict(width=str(w),height=str(h),viewBox=f'{x} {y} {w} {h}'))
        tall=suffix in ('-tall','-extreme')
        append_layer(root,'bg/room-bg.svg',bg,bg['edge'],(x,y,w,h),tall)
        root.extend(objects)
        append_layer(root,lightfile,light,light['edge'][name],(x,y,w,h),tall)
        ET.ElementTree(root).write(f'comp/comp-{state}{suffix}.svg',encoding='utf-8')
for state in ('morning','sunny','evening'):
    compose(state)

def compose_box_tail():
    box, front = props['box'], props['box-front']
    x, y = box['x'], box['y']
    view = (x - 20, y - 16, 272, 228)
    root = ET.Element('{'+SVG+'}svg', dict(width=str(view[2]), height=str(view[3]),
                      viewBox=' '.join(map(str, view))))
    append_layer(root, 'bg/room-bg.svg', bg, bg['edge'], view, False)
    root.append(placed('props/box.svg', x, y))
    # Match RoomProps: the SVG's joint (39, 139) sits at (102, 175) on the box.
    root.append(placed('props/box-tail.svg', x + 63, y + 36))
    root.append(placed('props/box-front.svg', front['x'], front['y']))
    append_layer(root, 'light/light-dim.svg', light, light['edge']['dim'], view, False)
    ET.ElementTree(root).write('comp/box-tail.svg', encoding='utf-8')

compose_box_tail()
