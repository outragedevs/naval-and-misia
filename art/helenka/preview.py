"""Render the authored poses and stage them at design and device scale."""
import json,subprocess
from pathlib import Path
import xml.etree.ElementTree as E
from pose import apply
def run(*args,**kw):subprocess.run(args,check=True,**kw)
def svg(root,name):
 run('resvg','--resources-dir','.','-',name,input=E.tostring(root))
out=Path('out');out.mkdir(exist_ok=True)
posed=Path('posed');posed.mkdir(exist_ok=True)
names='stand walk-a walk-b touch-nose pat-spot bend-down take delighted reach-up pocket give carry place-high'.split()
poses=[]
for n in names:
 name='helenka-'+n
 recipe=json.loads(Path('poses',name+'.json').read_text())
 root=apply('helenka.svg',recipe)
 for prefix in ('mouth','eyes','glasses'):
  assert sum(x.get('display')!='none' for x in root.iter() if x.get('id','').startswith(prefix+'-'))==1
 file=posed/(name+'.svg');E.ElementTree(root).write(file);poses.append(file)
run('../../tools/art/render.sh',*poses)
phone=out/'phone';phone.mkdir(exist_ok=True)
def montage(files,size,dest,tile='5x',bg='#f3e2c7'):
 run('magick','montage',*files,'-tile',tile,'-background',bg,'-geometry',size+'+2+2',dest)
for w in [167,267]:
 for n in names:
  run('magick',out/('helenka-'+n+'@1x.png'),'-resize',f'{w}x',phone/f'{n}-{w}.png')
 montage([phone/f'{n}-{w}.png' for n in names],f'{w}x',out/f'sheet-{w}.png',bg='#423e45' if w==267 else '#f3e2c7')
montage([out/('helenka-'+n+'@1x.png') for n in names],'215x',out/'contact.png')
room=Path('../room');layout=json.loads((room/'layout.json').read_text())
def placed(f,x,y):
 node=E.parse(f).getroot();node.set('x',str(x));node.set('y',str(y));return node
for state in ['sunny','evening']:
 props='rug shelf cup dresser dresser-front basket box box-front yarn curtain-rod windowsill pear-print geranium curtain-left-open curtain-right-open'.split()
 props+=['window-sash-'+('ajar' if state=='sunny' else 'closed')]
 props+=['sun-patch','bowl'] if state=='sunny' else ['box-two-holes']
 layers=[]
 for n in props:
  p=layout['props'][n];xy=p.get('positions',{}).get(state,[p['x'],p['y']]);layers.append((p['z'],placed(room/'props'/(n+'.svg'),xy[0]-72 if n=='cup' else xy[0],xy[1])))
 for n,x,y in [('helenka',411,178),('naval',738,514),('misia',1001,571)]:
  f=posed/'helenka-stand.svg' if n=='helenka' else Path('../cats',n+'.svg')
  cx,cy,rx={'helenka':(252,583,72),'naval':(157,253,99),'misia':(124,195,70)}[n]
  layers.append((49,E.Element('ellipse',{'cx':str(x+cx),'cy':str(y+cy),'rx':str(rx),'ry':'9','fill':'#655c50','opacity':'.18'})))
  node=placed(f,x,y)
  if n=='helenka':
   for part in node.iter():
    if part.get('id') in ('glasses-on','glasses-off'):part.set('display','inline' if part.get('id')=='glasses-on' else 'none')
  layers.append((60 if n=='helenka' else 50,node))
 for w,h in [(1280,800),(812,375),(375,667)]:
  scale=min(w/1280,h/800);ww,hh=w/scale,h/scale
  root=E.Element('svg',xmlns='http://www.w3.org/2000/svg',width=str(w),height=str(h),viewBox=f'{1000-ww/2} {500-hh/2} {ww} {hh}')
  root.append(placed(room/'bg/room-bg.svg',0,-1100));root.extend(v for _,v in sorted(layers,key=lambda a:a[0]));root.append(placed(room/f'light/light-{state}.svg',0,-1100))
  svg(root,out/f'{state}-{w}x{h}.png')
montage([out/f'{s}-{w}x{h}.png' for w,h in [(1280,800),(812,375),(375,667)] for s in ['sunny','evening']],'405x333',out/'rooms.png','2x')
sil=[]
for n in names:
 f=phone/f'{n}-sil.png';run('magick',phone/f'{n}-167.png','-channel','RGB','-evaluate','set','0','+channel',f);sil.append(f)
montage(sil,'110x',out/'silhouettes.png')
