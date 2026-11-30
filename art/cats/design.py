"""Build original paper-cut rigs and export the trial poses."""
import json
from pathlib import Path
import xml.etree.ElementTree as ET
from pose import apply

def group(name, pivot, art, attrs=""):
    return f'<g id="{name}" data-pivot="{pivot}" {attrs}>{art}</g>'

def p(d, c):
    return f'<path d="{d}" fill="{c}"/>'

def line(d, c, w):
    return f'<path d="{d}" fill="none" stroke="{c}" stroke-width="{w}" stroke-linecap="round" stroke-linejoin="round"/>'

def oval(x,y,rx,ry,c):
    return f'<ellipse cx="{x}" cy="{y}" rx="{rx}" ry="{ry}" fill="{c}"/>'

def make(n):
    naval = n=='naval'
    coat,shade,light,ink,iris,shine,ear = ('#998678','#76665d','#e7d1ae','#423d38','#bfd285','#fff4d9','#c49382') if naval else ('#343944','#262a34','#535966','#191c25','#f2bb61','#fff4d9','#79676d')
    def leg(name,x,y,end,far):
        w = 14 if naval else 10
        y -= 15 if name in ('fl','fr') else 0
        c = shade if far else coat
        knee = end - (35 if name[0] == 'b' else 38)
        hind = name[0] == 'b'
        kx = x + (5 if hind else 0)
        radius = w - 2
        upper = f'M{x-w-3} {y} Q{x-w-4} {y-24} {x+7} {y-18} Q{x+w+13} {y-13} {x+w+6} {y+10} L{kx+radius} {knee+2} Q{kx} {knee+radius+5} {kx-radius} {knee+2} Z'
        lower = f'M{kx-radius} {knee} Q{kx-radius} {knee-radius} {kx} {knee-radius} Q{kx+radius} {knee-radius} {kx+radius} {knee} Q{x+6} {end-13} {x+10} {end-11} Q{x+24} {end-9} {x+21} {end-3} Q{x+20} {end+2} {x+3} {end+1} Q{x-12} {end+1} {x-12} {end-6} Z'
        foot = p(lower,c) + (line(f'M{x+7} {end-6} q3 0 4 4',shade,2) if not far else '')
        return group('leg-'+name,f'{x},{y}',p(upper,c)+group('paw-'+name,f'{kx},{knee}',foot))
    legs1=leg('br',116,192,246,True)+leg('fr',194,185,247,True)
    legs2=leg('bl',94,191,257,False)+leg('fl',174,183,259,False)
    tail1='M106 175 Q75 193 55 164 Q41 144 48 133 Q55 124 62 139 Q77 166 99 151 Z' if naval else 'M102 162 Q66 163 60 130 Q56 111 65 107 Q74 103 76 121 Q78 145 99 144 Z'
    tail1=tail1.replace('99 151 Z','95 152 Q108 147 108 162 Q109 170 106 175Z').replace('99 144 Z','95 144 Q104 142 105 152 Q106 158 102 162Z')
    tip='M61 147 Q47 156 38 135 Q27 106 40 94 Q51 88 55 99 Q56 103 52 111 Q48 123 61 137 Z' if naval else 'M72 124 Q58 131 56 115 Q51 88 66 69 Q76 55 69 44 Q62 36 68 32 Q78 27 84 44 Q92 62 78 82 Q67 99 72 124 Z'
    joint='54,141' if naval else '66,117'
    tail=group('tail','95,157',group('tail-1','95,157',p(tail1,shade if naval else light)+group('tail-2',joint,p(tip,shade if naval else light)+(p('M35 103 Q39 91 46 93 Q56 94 55 102 Q52 109 48 113 Q41 113 35 108Z',ink) if naval else ''))))
    torso=p('M73 171 C75 137 101 116 138 121 Q168 128 188 104 Q207 87 217 112 Q233 150 208 184 Q189 209 150 213 Q113 220 87 208 Q69 198 73 171Z' if naval else 'M81 166 Q89 135 122 134 Q154 137 184 108 Q208 91 212 123 Q220 151 195 174 Q177 187 152 192 Q130 197 115 207 Q91 220 80 197 Q74 183 81 166Z',coat)
    if naval:
        torso+=p('M178 123 Q194 103 211 110 Q228 136 211 168 Q203 180 193 186 L194 178 L183 183 Q185 167 175 154 Q168 137 178 123Z',light)
        for x,y in [(103,134),(121,128),(140,130)]:
            torso+=p(f'M{x} {y} q5 -3 12 -2 q0 11 -6 17 q-5 5 -6 11 q-2 -7 2 -16 q2 -6 -2 -10Z',shade)
    else:
        torso+=p('M92 154 Q102 139 121 139 Q140 140 154 133 Q144 144 126 146 Q106 146 92 154Z',light)
    def earpart(name,d,inside,joint):
        return group('ear-'+name,joint,p(d,coat)+p(inside,ear))
    ears=earpart('l','M162 77 Q151 42 153 27 Q154 19 161 23 Q183 32 200 57Z','M163 58 Q158 42 159 32 Q172 38 185 53Z','178,64')+earpart('r','M218 56 Q239 26 252 22 Q260 20 258 35 L253 73Z','M232 54 Q241 39 252 32 L248 59Z','238,62')
    face=p('M154 87 C155 65 173 47 201 46 Q236 40 254 60 Q267 73 266 88 Q267 98 275 106 L268 108 L272 113 Q265 126 247 134 Q215 153 185 141 Q163 134 152 123 L157 121 L145 116 Q151 105 154 87Z',coat)
    if naval:
        face+=p('M184 51 Q190 47 196 48 L199 70 Q189 65 184 51Z M201 46 Q209 44 214 46 L211 65 Q206 62 201 46Z M220 45 L231 47 Q230 57 220 65Z M155 94 Q171 94 180 103 Q164 102 154 101Z M152 107 Q166 107 175 114 Q160 114 151 113Z',shade)
    else:
        face+=p('M165 72 Q176 52 198 51 Q188 55 185 61 Q176 61 165 72Z',light)
    eyes=''
    for x,y,rx,ry in ([(205,89,14,12),(247,85,11,11)] if naval else [(205,89,14,16),(247,85,11,14)]):
        eyes+=oval(x,y,rx,ry,ink)+oval(x,y+1,rx-1,ry-2,iris)+oval(x+3,y,rx*.43,ry*.75,ink)+oval(x+1,y-5,2.9,3.1,shine)
    features=group('eyes-open','225,88',eyes)+group('eyes-closed','225,88',line('M193 89 Q205 98 216 87 M238 85 Q247 92 255 82',ink if naval else '#a69aa0',4.5),'display="none"')+group('eyes-happy','225,88',line('M192 91 Q204 74 216 87 M237 86 Q246 72 255 83',ink if naval else '#9d9196',4.2),'display="none"')
    muzzle=light
    details=p('M201 114 Q203 103 218 103 Q227 101 233 105 Q245 97 254 104 Q263 115 249 122 Q242 126 234 122 Q222 132 210 125 Q203 122 201 114Z',muzzle)
    details+=group('mouth','234,110',p('M226 105 Q230 102 238 103 Q242 104 239 108 L235 112 Q231 113 226 108 Q224 106 226 105Z',ink)+line('M234 111 Q235 118 228 118 M234 114 Q239 119 244 114',ink,2.4))
    details+=line('M193 111 Q177 107 164 108 M193 117 Q177 116 168 120 M254 107 L272 101 M255 113 L274 112',shade if naval else light,2)
    wide = half = ''
    for x,y,rx in [(205,89,15),(247,85,12)]:
        wide += oval(x,y,rx,rx+2,ink)+oval(x,y,rx-1,rx+1,iris)+oval(x+1,y,rx*.60,rx*.85,ink)+oval(x-2,y-5,4.3,4.3,shine)
        half += p(f'M{x-rx} {y} Q{x} {y-5} {x+rx} {y-1} Q{x+3} {y+16} {x-rx} {y}Z',iris)+line(f'M{x-rx} {y} Q{x} {y-5} {x+rx} {y-1}',ink,3)+oval(x+2,y+1,3,3,ink)
    wide += line('M194 70 Q201 70 207 66 M244 63 Q250 66 255 65',shade if naval else light,2.8)
    features += group('eyes-wide','225,88',wide,'display="none"')+group('eyes-half','225,88',half,'display="none"')
    # Bake the original head tilt into the geometry and joints so each hinge
    # uses the same rest axes as the engine.
    import math
    angle=math.radians(7)
    def mapped(x,y):
        if naval: return (185+(x-194)*1.06,117+(y-115)*.99)
        return (194+(x-194)*math.cos(angle)-(y-130)*math.sin(angle),130+(x-194)*math.sin(angle)+(y-130)*math.cos(angle))
    tr='translate(185 117) scale(1.06 .99) translate(-194 -115)' if naval else 'rotate(7 194 130)'
    tree=ET.fromstring('<g>'+ears+group('cheeks','194,130',face)+features+details+'</g>')
    # Use translucent warm paper for the charcoal cat's eyelids.
    for stroke in tree.iter('path'):
        if stroke.get('stroke') in ('#a69aa0','#9d9196'):
            stroke.set('stroke',shine)
            stroke.set('stroke-opacity','.54')
    for node in tree.iter():
        if node.get('data-pivot'):
            node.set('data-pivot',','.join(f'{v:.5f}' for v in mapped(*map(float,node.get('data-pivot').split(',')))))
        elif node.tag in ('path','ellipse'):
            node.set('transform',tr)
    for index,node in enumerate(list(tree)):
        if node.tag in ('path','ellipse'):
            layer=ET.Element('g',{'id':'muzzle' if node.get('fill')!='none' else 'whiskers' ,'data-pivot':','.join(str(v) for v in mapped(229,113))})
            tree.remove(node)
            layer.append(node)
            if not naval and layer.get('id')=='muzzle':
                overlay=ET.fromstring(ET.tostring(node))
                overlay.set('fill',shine)
                overlay.set('fill-opacity','.15')
                layer.append(overlay)
            tree.insert(index,layer)
    head=group('head','194,130',''.join(ET.tostring(i,encoding='unicode') for i in tree))
    body=group('body','147,177',legs1+tail+group('torso','146,194',torso)+legs2+head)
    view='0 0 305 282'
    width,height=(305,282) if naval else (235,217)
    palette=[coat,shade,light,ink,iris,shine,ear]
    Path(n+'.svg').write_text(f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="{view}">\n<!-- Fur and face palette: {", ".join(palette)}. -->\n{body}</svg>\n')
    def rot(a,dx=0,dy=0,scale=(1,1)):
        return dict(rotate=a,translate=[dx,dy],scale=scale)
    sit={'body':rot(-32,4,16.5),'head':rot(27),'tail':rot(-55,8,10,(.72,.76)),'leg-bl':rot(31,8,6,(1.24,.32)),'leg-br':rot(28,1,5,(1,.25)),'leg-fl':rot(32,-2,-2,(1,.96)),'leg-fr':rot(32,-3,-5,(1,.98))}
    sleep={'body':rot(0,-1,50.5,(1.10,.86)),'torso':rot(6,0,3,(1,.81)),'head':rot(9,-1,70,(-.87,.84)),'tail':rot(180,-10,42 if naval else 26,(1,.85 if naval else .54)),'tail-2':rot(-73 if naval else -82),'leg-fl':rot(5,4,9,(1,.34)),'leg-fr':rot(0,0,0,(1,.32)),'leg-bl':rot(-12,7,3,(1,.32)),'leg-br':rot(-12,7,3,(1,.32)),'eyes-open':{'visible':False},'eyes-closed':{'visible':True}}
    sleep['tail']['front']=True
    sleep['tail']=dict(rot(158,-4,39,(.86,.74 if naval else .49)),front=True)
    sleep['tail-2']=rot(-41 if naval else -58)
    for folded in ('leg-fl','leg-fr','leg-bl','leg-br'):
        sleep[folded] = {'visible': False}
    def expression(name):
        return {'eyes-open':{'visible':False},'eyes-'+name:{'visible':True}}
    def walk(sign):
        pose={'body':rot(sign*2,0,3 if sign == 1 else -1),'head':rot(-sign*3,2,0),'tail':rot(sign*7)}
        for side,direction in [('fl',1),('fr',-1),('bl',-1),('br',1)]:
            forward=direction*sign>0
            fore=side[0]=='f'
            pose['leg-'+side]=rot((-28 if fore else -33) if forward else (13 if fore else 24))
            pose['paw-'+side]=rot((18 if fore else 33) if forward else (24 if fore else -13))
        return pose
    scared={'body':rot(0,0,18),'head':rot(-4,-5,20),'ear-l':rot(-37,4,5,(.91,.87)),'ear-r':rot(-54,2,9,(.92,.91)),
            'tail':dict(rot(142,-2,50 if naval else 31,(1,.85 if naval else .62)),front=True),'tail-2':rot(-56 if naval else -66),**expression('wide')}
    eat={'body':rot(2,-2,-13.5),'head':rot(3 if naval else -3,24,123,(.98,.96)),'torso':rot(32,-5,24,(1,.76)),
         'tail':rot(-8,4,14),'leg-bl':rot(4,2,4,(1,.94)),'leg-fl':rot(9,-9,28,(1,.71)),'leg-fr':rot(-8,2,24,(1,.71)),**expression('closed')}
    scared.update({'leg-fl':rot(14,0,0,(1,.81)),'paw-fl':rot(-30),'leg-fr':rot(13,0,0,(1,.8)),'paw-fr':rot(-27),'leg-bl':rot(-17,0,1,(1,.69)),'paw-bl':rot(39),'leg-br':rot(-19,0,0,(1,.68)),'paw-br':rot(36)})
    bump={'body':rot(5,0,-3.5),'head':rot(24,4,19) if naval else rot(6,5,-3),'tail':rot(6),**expression('happy')}
    push={'body':rot(9,-10,11),'head':rot(-9,14,5),'leg-fl':rot(-71,0,23),'paw-fl':rot(-14),'leg-fr':rot(-65,0,9),'paw-fr':rot(-21),'leg-bl':rot(20),'paw-bl':rot(-32),'leg-br':rot(26),'paw-br':rot(-29),'tail':rot(-12)}
    # Scene 2: open eyes and one long probing foreleg distinguish reach from eat.
    reach={'body':rot(0,-8,-2),'torso':rot(27,0,24,(1,.84)),'head':rot(9,14,78,(.86,.83)),
           'leg-fl':rot(-80,24,53,(1,1.16)),'paw-fl':rot(65,0,0,(1,.77)),'leg-fr':rot(18,-5,38,(1,.64)),
           'leg-bl':rot(12,0,3),'paw-bl':rot(-18),'tail':rot(-31,3,12,(.90,.68))}
    carry={'head':rot(-13 if naval else -17,7,-4),'tail':rot(29 if naval else 18),'tail-2':rot(-9 if naval else -12),'ear-l':rot(6)}
    def stride(sign):
        return {**walk(sign), **carry, 'head':{**carry['head'],'rotate':carry['head']['rotate']-sign*2}}
    look={'head':rot(22,11,21,(.87,.98)),'ear-l':rot(20),'ear-r':rot(13),
          **{part:{'translate':[5,2]} for part in ('eyes-wide','muzzle','mouth','whiskers')},'eyes-open':{'visible':False}}
    look['eyes-wide']['visible']=True
    look['whiskers']={'translate':[2,1]}
    scene={'reach-under':reach,'carry':carry,'carry-walk-a':stride(1),'carry-walk-b':stride(-1),'look':look}
    for name,pose in {**scene,'stand':{},'sit':sit,'walk-a':walk(1),'walk-b':walk(-1),'sleep':sleep,'happy':{**expression('happy'),'head':rot(-6),'tail':rot(24)},'scared':scared,'eat':eat,'headbump':bump,'push':push}.items():
        Path(f'poses/{n}-{name}.json').write_text(json.dumps(pose,indent=2)+'\n')
        ET.ElementTree(apply(n+'.svg',pose)).write(f'posed/{n}-{name}.svg',encoding='unicode')

for name in ('naval','misia'):
    make(name)
parts=[]
for name,x,y in [('naval',4,0),('misia',303,60)]:
    root=ET.parse(name+'.svg').getroot()
    root.set('x',str(x))
    root.set('y',str(y))
    for g in root.iter():
        if g.get('id'): g.set('id',name+'-'+g.get('id'))
    parts.append(ET.tostring(root,encoding='unicode'))
Path('both.svg').write_text('<svg xmlns="http://www.w3.org/2000/svg" width="550" height="281"><rect width="550" height="281" fill="#f3e2c7"/><path d="M0 260H550" stroke="#cbb596" stroke-width="2"/>'+''.join(parts)+'</svg>\n')
