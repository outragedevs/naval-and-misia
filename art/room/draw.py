"""Draw the room's original cut-paper shapes at scene scale."""
from pathlib import Path
from shutil import copyfile
import json
import subprocess
from math import sin, cos, pi

def rect(x,y,w,h,r,c):
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{c}"/>'
def oval(x,y,a,b,c):
    return f'<ellipse cx="{x}" cy="{y}" rx="{a}" ry="{b}" fill="{c}"/>'
def path(d,c):
    return f'<path d="{d}" fill="{c}"/>'
def line(d,c,w):
    return f'<path d="{d}" stroke="{c}" stroke-width="{w}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'
def group(s,t):
    return f'<g transform="{t}">{s}</g>'
def doc(w,h,s):
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">{s}</svg>'
def save(folder,name,w,h,s):
    Path(folder,name+'.svg').write_text(doc(w,h,s))
layers={}
def prop(name,w,h,x,y,z,s,tap=True):
    save('props',name,w,h,s)
    layers[name]=dict(x=x,y=y,z=z,relative_to_cats='front' if z>50 else 'behind',tappable=tap)
cream='#fff0cb'
wood='#986749'
oak='#bd895e'
sage='#83a399'
deep='#516e68'
SIDE_MARGIN=12
bounds=dict(x=0,y=-1100,width=2000,height=3200)
def save_scene(folder,name,shapes):
    svg=doc(bounds['width'],bounds['height'],shapes).replace('viewBox="0 0', f'viewBox="{bounds["x"]} {bounds["y"]}',1)
    Path(folder,name+'.svg').write_text(svg)

def detail(shape, x):
    # Small marks lose contrast towards the ends of each course.
    distance=min(x, bounds['width']-x)
    t=max(0, min(1, (distance-SIDE_MARGIN)/280))
    opacity=t*t*(3-2*t)
    if opacity == 1:
        return shape
    return f'<g opacity="{opacity:.4f}">{shape}</g>' if opacity else ''

ceiling='#f4e6cc'
foreground='#e7c6a3'
dim_color,dim_alpha='#526580',.14
dusk_color,dusk_alpha='#9d6559',.36

wall=rect(0,-1100,2000,1712,0,'#f1dfbd')
# Spaced sprigs printed on the plaster above the chair rail.
for j in range(-13,7):
    for i in range(30):
        x=i*77+(j%2)*38
        if not SIDE_MARGIN+9 <= x <= bounds['width']-SIDE_MARGIN-11:
            continue
        wall+=detail(group(path('M0 8Q-9 4 -8 -2Q0 -2 1 5Q3 -5 9 -7Q11 2 0 8Z','#e6d2b1'),f'translate({x} {24+j*82})'),x)
wall+=rect(0,-1100,2000,99,0,ceiling)+rect(0,-1003,2000,16,0,'#d6c3a3')
wall+=rect(0,-1001,2000,8,0,'#f7ebd2')
wall+=rect(0,515,2000,97,0,'#ded1ae')+rect(0,512,2000,8,0,'#cfbd9c')
for x in range(12,2000,96):
    wall+=detail(rect(x,521,3,76,1,'#d4c5a4'),x)
wall+=rect(0,586,2000,26,0,'#b18b65')+rect(0,584,2000,6,0,'#d6b992')
floor=rect(0,612,2000,388,0,'#d6ad84')
for j,(a,b) in enumerate([(612,650),(650,702),(702,772),(772,867),(867,1000)]):
    color=['#d5ac83','#dbb68f','#dfbc96','#e1be99','#e6c49f'][j]
    floor+=rect(0,a,2000,b-a,0,color)+rect(0,a,2000,2,0,'#caa480')
    for x in range(-250+j%2*175,2200,435):
        floor+=detail(line(f'M{x} {a}l{(x-990)*(b-a)/1450:.1f} {b-a}','#caa480',2),x+(x-990)*(b-a)/1450)
        floor+=detail(line(f'M{x+70} {a+(b-a)*.64}q48 -3 80 -1','#d4af89',2),x+110)
# Bleed: recessed door and a low upholstered bench.
door=rect(32,104,245,510,9,'#c5b694')+rect(44,115,220,490,5,'#d6c9a9')
for y,h in [(142,250),(416,153)]:
    door+=rect(61,y,182,h,10,'#c6b998')+rect(67,y+6,170,h-14,7,'#d5c8aa')
door+=oval(232,387,9,11,'#9f8564')
bench=rect(1740,466,237,123,34,'#a1b1a0')+rect(1748,554,229,43,17,'#869e90')
for x in [1760,1947]:
    bench+=rect(x,590,14,59,5,wood)
bench+=rect(1743,546,232,25,12,'#b0bdab')+rect(1734,516,21,61,10,'#90a793')+rect(1964,516,21,61,10,'#90a793')
for x in (1809,1905):
    bench+=oval(x,505,4,4,'#91a593')
# View through the window: sleepy houses, clouds and rounded tree canopies.
view=rect(807,139,376,340,10,'#bad7d7')
for x,y in [(836,212),(1013,178)]:
    view+=group(path('M0 15Q2 6 16 7Q23 -8 41 1Q48 5 49 9Q64 7 69 16Q34 19 0 15Z','#e9e9d6'),f'translate({x} {y})')
for x,y,col in [(821,350,'#e5c8a2'),(1032,336,'#d9c8ae')]:
    view+=rect(x,y,106,125,0,col)+path(f'M{x-8} {y+4}l34 -37h60l30 37Z','#bb9990')
    for k in range(3):
        view+=rect(x+12+k*30,y+20,12,23,3,'#a9b6aa')
view+=path('M808 438Q810 396 849 412Q859 368 900 384Q929 342 964 376Q995 359 1011 397Q1042 387 1055 420Q1100 398 1124 420Q1150 386 1182 395V474H808Z','#9eb7a0')
wall+=rect(792,126,407,369,16,'#c4ad89')+rect(799,132,393,354,13,cream)+view
boards=''
for row,(top,bottom) in enumerate([(1000,1190),(1190,1410),(1410,1650),(1650,1900),(1900,2100)]):
    color=['#e3c09c','#e6c5a2','#e4c29f','#e8c7a4',foreground][row]
    seam='#d8b693' if row==4 else '#caa480'
    boards+=rect(0,top,2000,bottom-top,0,color)+rect(0,top,2000,2,0,seam)
    for x in range(-180+row%2*300,2200,615):
        drift=(x-990)*(bottom-top)/1450
        boards+=detail(line(f'M{x} {top}l{drift:.1f} {bottom-top}','#caa480',2),x+drift)
        boards+=detail(line(f'M{x+140+row*35} {top+(bottom-top)*(.47+.09*(row%3))}q64 -4 107 -1','#d4af89',2),x+193+row*35)
# Let the nearest board lose its grain before it continues beyond the drawing.
boards+='<defs><linearGradient id="floor-fade" x2="0" y2="1">'+f'<stop stop-color="{foreground}" stop-opacity="0"/><stop offset="1" stop-color="{foreground}"/></linearGradient></defs>'
boards+=rect(0,1860,2000,200,0,'url(#floor-fade)')+rect(0,2060,2000,40,0,foreground)
floor+='<svg x="0" y="1000" width="2000" height="1100" viewBox="0 1000 2000 1100">'+boards+'</svg>'
save_scene('bg','room-bg',wall+floor+door+bench)

# A squat old chest with two recessed drawers and turned feet.
chest=''
for x in (18,348):
    chest+=group(path('M0 170H31L26 215Q21 227 25 244L20 361Q22 370 15 372H5Q0 371 3 361L5 245Q10 229 3 215Z',wood),f'translate({x} 0)')
chest+=rect(8,12,373,174,12,wood)
for y in (24,99):
    chest+=rect(18,y,352,66,10,'#a87854')+rect(22,y+2,345,59,9,'#c2936b')
    for x in (99,290):
        chest+=oval(x,y+32,13,12,'#a07650')+oval(x,y+29,10,9,'#e1bd7e')+oval(x-3,y+26,3,2,'#f4d69c')
chest+=path('M6 168H382V193Q379 203 363 198Q338 180 312 188Q197 204 78 188Q50 181 26 200Q12 207 6 197Z','#aa7956')
cap=rect(0,2,390,19,8,'#a57854')+rect(0,0,390,12,6,'#dbb48b')
prop('dresser',390,373,1221,338,18,'<g opacity=".70">'+path('M20 172H369L354 282L329 336Q160 351 44 334L28 278Z','#705c49')+path('M44 334Q163 342 329 331L355 354Q171 371 26 352Z','#9c7c5d')+'</g>'+chest+cap)
# Foreground apron and near feet mask a crouching cat entering the gap.
front=chest[:chest.index('<rect')]+chest[chest.rfind('<path'):]
prop('dresser-front',390,205,1221,506,53,group(front,'translate(0 -168)'),False)
prop('shelf',262,53,427,337,12,rect(20,10,19,40,6,wood)+rect(220,10,19,40,6,wood)+path('M21 20H72L34 44Z',oak)+path('M197 20H241V43Z',oak)+rect(0,0,262,18,7,oak)+rect(1,0,260,7,4,'#dab18a'))
cup=line('M60 18C110 0 98 66 62 55','#608b83',10)+path('M2 11Q2 6 8 6H68Q74 6 72 15L65 52Q61 69 39 69Q15 70 10 54Z','#7fa89f')+oval(37,9,35,8,'#afcbc0')+oval(37,9,28,4,'#776c55')+path('M16 32Q27 40 36 32Q47 22 59 30L58 36Q46 29 37 38Q26 47 17 39Z',cream)
prop('cup',100,70,527,268,16,cup)
prop('cup-fallen',86,98,528,597,24,group(cup,'translate(2 96) rotate(-82)'),True)
# Reversible window leaves.
frame=rect(0,0,10,335,3,cream)+rect(354,0,10,335,3,cream)+rect(172,0,15,335,3,cream)+rect(2,104,358,11,3,cream)
prop('window-sash-closed',364,335,814,142,4,frame)
ajar=rect(0,104,179,11,3,cream)+rect(170,0,12,335,2,cream)+path('M357 0L266 25V307L357 335Z','#d8e2ce')+path('M352 12L278 33V298L352 319Z','#b2cccc')+path('M274 118L355 102V114L274 129Z',cream)+path('M265 24L279 22V311L265 307Z',cream)+rect(277,169,12,6,3,wood)
prop('window-sash-ajar',364,335,814,142,4,ajar)
prop('windowsill',425,21,783,475,12,rect(5,6,415,15,6,'#bc986f')+rect(0,0,425,13,6,'#f6e4c2'))
# Curtains: a scalloped linen hem, a narrow woven stripe, and gathered folds.
for side in ('left','right'):
    for state in ('closed','open'):
        w=215 if state=='closed' else 99
        d=(f'M4 4Q{w/2} -2 {w-8} 4L{w-1} 336Q{w-11} 348 {w-23} 339' +
           ''.join(f'Q{(w-23)*(1-(i-.5)/4):.1f} 352 {(w-23)*(1-i/4):.1f} 338' for i in range(1,5))+'Z') if state=='closed' else 'M4 3Q48 -1 97 4Q86 101 34 179Q32 196 40 216Q59 284 68 336Q53 348 41 338Q27 351 15 339Q7 346 0 336Z'
        s=path(d,'#afbea6')
        for k in (0.25,.65):
            x=w*k
            fold=f'M{x} 5Q{x+7} 130 {x-5} 337' if state=='closed' else f'M{x} 6Q{x} 88 {15+12*k} 181Q{16+6*k} 235 {x*.65} 337'
            s+=line(fold,'#93a990',6)
        if state=='closed':
            for fx in (15,79,154):
                s+=path(f'M{fx} 4q-5 64 -2 122q7 116 -8 209q9 6 15 1q9 -116 -1 -217q-5 -59 4 -115Z','#9bad95')
            for fx in (28,93,168):
                s+=line(f'M{fx} 5q-5 49 -2 74','#c7cfb2',3)
        if state=='open': s+=line('M3 180L34 174','#d5ad72',9)
        else: s+=path(f'M1 315Q{w*.5} 325 {w-2} 315V320Q{w*.5} 331 1 321Z','#d8ddbf')
        if state=='closed':
            for n in range(8):
                s+=group(path('M0 0q-6 -1 -6 -6q5 0 6 4q1 -5 6 -6q0 6 -6 8Z','#d7dcc0'),f'translate({14+26*n} 309)')
            s+=line('M4 12Q56 20 103 14T205 13','#9fb199',3)
        else:
            s+=path('M2 314Q31 324 60 313L62 319Q34 331 2 320Z','#d7dcc0')
        pos=782 if side=='left' else 1206-w
        drawing = s if side == 'left' else group(s,f'translate({w} 0) scale(-1 1)')
        if state == 'open':
            w += 2
            if side == 'left':
                pos -= 2
                drawing = group(drawing,'translate(2 0)')
        prop('curtain-'+side+'-'+state,w,348,pos,126,9,drawing)
wallrod=rect(0,0,449,8,4,wood)+oval(6,4,6,4,oak)+oval(443,4,6,4,oak)
prop('curtain-rod',449,8,770,122,10,wallrod,False)
# Large oval braided wool mat.
rug=oval(287,70,286,69,'#8fa59a')+oval(287,68,277,61,'#c0c8ad')+oval(287,68,268,55,'#90a99e')+oval(287,67,252,47,'#a9bdb0')
for i in range(56):
    angle=i*2*pi/56
    x,y=287+273*cos(angle),69+58*sin(angle)
    rug+=line(f'M{x:.1f} {y:.1f}l{-4*sin(angle)+2*cos(angle):.1f} {2*cos(angle)+2*sin(angle):.1f}','#819e91',2)
prop('rug',574,140,624,718,2,rug)
basket=path('M5 37Q74 19 157 37L144 110Q139 123 83 124Q20 123 17 112Z','#b78651')+line('M35 38C31 -6 126 -6 128 38','#986c44',9)
for i in range(3):
    basket+=line(f'M{13+i*3} {54+i*22}Q80 {70+i*22} {151-i*4} {54+i*22}','#d7ad73',8)
for x in range(29,150,23):
    basket+=line(f'M{x} 45l{(80-x)*.15:.1f} 63','#c99c63',5)
basket+=oval(81,37,80,13,'#ddb781')+oval(81,36,70,7,'#836348')
prop('basket',162,125,1355,595,58,basket)
arms=line('M12 41L50 7Q56 1 63 6M96 43L135 12Q144 4 151 12','#d74638',10)
lens=line('M3 37Q17 26 44 34Q51 38 46 51Q40 67 23 63Q9 61 3 37ZM54 38Q73 28 96 35Q99 53 85 62Q63 71 54 38ZM46 39Q51 33 57 39','#7b554a',5)
prop('glasses',158,71,1262,647,54,group(arms+lens,'translate(0 3)'))
# Suspended from the near earpiece. The distant lens turns away from us.
held_grip=[5,7]
held=line('M4 8Q7 2 12 7Q19 16 32 34','#d74638',5)
held+=line('M76 45Q66 34 59 29Q56 27 53 30','#b44c40',3.6)
held+=line('M32 34Q44 32 55 40Q54 55 44 55Q33 53 32 34ZM63 43Q69 41 77 45Q76 58 69 58Q63 57 63 43ZM54 44Q58 39 63 46','#735049',3.8)
save('props','glasses-held',81,62,held)
peek=path('M4 35Q7 23 21 20L95 5Q104 3 105 10Q106 16 98 18L26 32Q20 33 17 41Q14 48 8 46Q1 44 4 35Z','#ee4836')
prop('glasses-peek',110,50,1284,640,54,peek)
# Side-opening carton and its lower lip.
box=path('M0 19L38 0L223 9L232 175L200 192L5 178Z','#bf9465')+path('M0 19L194 29L200 192L5 178Z','#d9b481')+path('M12 30L182 39L188 176L16 167Z','#77634e')+path('M32 45L177 52L181 157L38 150Z','#8a7358')+path('M16 166L38 150L181 157L188 176Z','#b4936c')+path('M0 19L38 0L223 9L194 29Z','#e5c799')+path('M85 6L111 7L82 23L58 22Z','#f0dcb7')
lip=path('M0 0L185 10L215 26Q218 32 212 32L33 24Z','#e2c295')
prop('box',232,192,390,470,20,box)
prop('box-front',218,32,403,633,52,lip,False)
# Hand-drawn layer positioned by the game when the box wobbles.
copyfile(Path(__file__).with_name('box-tail.svg'), Path('props/box-tail.svg'))
gift=path('M0 12L28 0L192 4L196 101L171 113L3 105Z','#b88e61')+path('M1 12L169 18L171 113L3 105Z','#d6af7f')+path('M1 12L28 0L192 4L169 18Z','#ecd2a6')
for x in (48,122):
    gift+=oval(x,59,25,26,'#947552')+oval(x+2,61,22,23,'#705e4c')
prop('box-two-holes',196,113,895,364,17,gift)
yarn=line('M34 53C66 70 73 33 93 46S117 63 125 49','#ae6870',5)+oval(34,34,33,32,'#c98085')
for d in ['M8 21Q24 16 55 43','M5 32Q22 25 50 53','M8 43Q22 38 38 58','M22 8Q47 13 60 31','M38 6Q55 10 62 22']:
    yarn+=line(d,'#e2a4a1',4)
prop('yarn',129,68,492,682,24,yarn)
bowl=path('M15 12Q64 1 111 12L125 47Q125 60 60 61Q0 60 0 49Z','#799e98')+oval(63,12,49,12,'#b3cdc0')+oval(63,12,40,7,'#776854')
prop('bowl',126,62,1474,776,42,bowl)
treat=path('M1 7Q1 3 6 2L11 0Q16 0 18 7Q18 13 11 14L4 13Q0 12 1 7Z','#af7542')+line('M5 6L9 4','#dcac70',2)
prop('treat',19,15,1495,782,43,treat)
sun='<defs><radialGradient id="pool"><stop stop-color="#fff2b9" stop-opacity=".69"/><stop offset="1" stop-color="#ffebac" stop-opacity=".21"/></radialGradient></defs>'+path('M27 62Q-4 60 9 49Q18 42 44 33L110 9Q128 2 153 2L354 7Q389 8 389 14Q390 19 368 30L298 62Q278 72 249 71Z','url(#pool)')
prop('sun-patch',393,74,978,733,3,sun)
# Quiet decorations: framed pear print and a small potted geranium.
picture=rect(0,0,92,112,7,wood)+rect(6,6,80,100,4,'#d4ad7d')+rect(10,10,72,92,3,'#ede4c5')+path('M45 39Q35 36 33 51Q32 58 25 68Q17 88 42 91Q74 91 65 69Q57 59 56 51Q55 40 45 39Z','#afad6d')+line('M46 42Q47 32 54 26',wood,4)+path('M46 37Q29 38 27 25Q41 23 46 37Z',deep)
prop('pear-print',92,112,1445,149,11,picture,False)
plant=''
for x,y in [(17,28),(53,11),(77,33)]:
    plant+=line(f'M46 82Q{x} 55 {x} {y}','#758c6e',4)
    plant+=group(path('M0 1Q-19 4 -20 -10Q-9 -16 0 -4Q5 -19 18 -16Q23 -4 0 1Z','#859d7d'),f'translate({x+1} {y+19})')
    for dx,dy in [(0,-5),(6,0),(0,6),(-6,1)]:
        plant+=oval(x+dx,y+dy,6,6,'#c98b80')
    plant+=oval(x,y,3,3,'#edc592')
plant+=path('M19 69H75L69 106Q46 114 26 106Z','#77978a')+rect(16,66,62,12,4,'#a1b3a1')
prop('geranium',101,111,1258,227,21,group(plant,'translate(2 0)'),False)
def overlay(name,s):
    save_scene('light','light-'+name,s)
overlay('dim',f'<rect y="-1100" width="2000" height="3200" fill="{dim_color}" opacity="{dim_alpha}"/>')
overlay('sunny','<defs><linearGradient id="ray" x1=".4" y1="0" x2=".59" y2="1"><stop stop-color="#fff6c9" stop-opacity=".25"/><stop offset="1" stop-color="#fff6c9" stop-opacity=".025"/></linearGradient></defs>'+path('M813 168L1147 168L1368 789L979 789Z','url(#ray)'))
dusk=f'<stop stop-color="#ffc687" stop-opacity=".16"/><stop offset="1" stop-color="{dusk_color}" stop-opacity="{dusk_alpha}"/>'
dusk_defs='<defs><radialGradient id="dusk" cx=".47" cy=".40" r=".72">'+dusk+'</radialGradient>'
dusk_defs+='<radialGradient id="outer-dusk" gradientUnits="userSpaceOnUse" gradientTransform="scale(2000 1000)" cx=".47" cy=".40" r=".72">'+dusk+'</radialGradient></defs>'
dusk_bands=[(0,1000,'dusk'),(-1100,1100,'outer-dusk'),(1000,1100,'outer-dusk')]
# Ease the horizontal falloff into a nearly vertical wash on either side.
# Each outer interval views progressively fewer units of the same gradient.
dusk_body=dusk_defs
for y,h,gradient in dusk_bands:
    dusk_body+=path(f'M0 {y}H2000H1680v{h}H320V{y}Z',f'url(#{gradient})')
    for x,width,source_x,source_width in [(0,160,239.99,.01),(160,160,240,80),
                                          (1680,160,1680,80),(1840,160,1760,.01)]:
        scale=width/source_width
        paint=f'dusk-{x}-{y}'
        transform=f'translate({x-scale*source_x} 0) scale({scale*2000} 1000)'
        dusk_body+=f'<defs><radialGradient id="{paint}" gradientUnits="userSpaceOnUse" gradientTransform="{transform}" cx=".47" cy=".40" r=".72">{dusk}</radialGradient></defs>'
        dusk_body+=rect(x,y,width,h,0,f'url(#{paint})')
overlay('evening',dusk_body)
layers['basket']['positions']={'sunny':[1467,598], 'evening':[1467,598]}
# Measure the exported paint, including the rasterizer's alpha quantization.
def sample_edges(filename):
    png=subprocess.check_output(['resvg',filename,'-c'])
    edges={}
    for side,row in [('top',0),('bottom',bounds['height']-1)]:
        pixel=subprocess.check_output(
            ['magick','png:-','-crop',f'1x1+0+{row}','+repage','-depth','8','rgba:-'],
            input=png)
        edges[side]=dict(color='#'+pixel[:3].hex(),opacity=pixel[3]/255)
    return edges

bg_edge={side:paint['color'] for side,paint in sample_edges('bg/room-bg.svg').items()}
light_edge={name:sample_edges(f'light/light-{name}.svg') for name in ('dim','sunny','evening')}
Path('layout.json').write_text(json.dumps(dict(canvas=[2000,1000],background=dict(**bounds,side_margin=SIDE_MARGIN,edge=bg_edge),light=dict(**bounds,side_margin=SIDE_MARGIN,edge=light_edge),anchor='top-left',cat_z=50,props=layers,held={'glasses-held':dict(grip=held_grip)}),indent=2)+'\n')
