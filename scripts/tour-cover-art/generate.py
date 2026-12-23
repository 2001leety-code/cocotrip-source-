# 투어 대표 그림 4장(코코트립이 그린 그림, 사진 아님)의 원본. 바꿀 때: python3 scripts/tour-cover-art/generate.py <SVG 폴더>,
# 그다음 1600x1000 webp로 바꿔 public/tour-covers/에 넣고 scripts/build-responsive-tour-images.mjs를 다시 돌린다.
import math, random, sys, os
W,H=1600,1000
out=sys.argv[1]; os.makedirs(out,exist_ok=True)

def svg(defs,body): return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}"><defs><filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="2" seed="7"/><feColorMatrix values="0 0 0 0 .35  0 0 0 0 .3  0 0 0 0 .25  0 0 0 .55 -.18"/></filter>{defs}</defs>{body}<rect width="{W}" height="{H}" filter="url(#grain)" opacity=".28"/></svg>'
def grad(i,stops,x2=0,y2=1): return f'<linearGradient id="{i}" x1="0" y1="0" x2="{x2}" y2="{y2}">'+''.join(f'<stop offset="{o}" stop-color="{c}"/>' for o,c in stops)+'</linearGradient>'
def pts(p): return ' '.join(f'{x:.1f},{y:.1f}' for x,y in p)
def poly(p,fill,**k): return f'<polygon points="{pts(p)}" fill="{fill}"'+''.join(f' {a.replace("_","-")}="{v}"' for a,v in k.items())+'/>'
def path(d,fill='none',**k): return f'<path d="{d}" fill="{fill}"'+''.join(f' {a.replace("_","-")}="{v}"' for a,v in k.items())+'/>'
def circ(x,y,r,fill,**k): return f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r:.1f}" fill="{fill}"'+''.join(f' {a.replace("_","-")}="{v}"' for a,v in k.items())+'/>'
def rect(x,y,w,h,fill,**k): return f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" fill="{fill}"'+''.join(f' {a.replace("_","-")}="{v}"' for a,v in k.items())+'/>'
def ridge(y,amp,seed,step=40,rough=1.0,base=H):
    r=random.Random(seed); ph=[r.uniform(0,6.28) for _ in range(5)]
    P=[(x,y-amp*(.55*math.sin(x/310+ph[0])+.3*math.sin(x/140+ph[1])+.15*math.sin(x/61+ph[2]))-rough*r.uniform(-6,6)) for x in range(-40,W+80,step)]
    return P+[(W+80,base),(-40,base)]
def smooth(P):
    d=f'M{P[0][0]:.1f},{P[0][1]:.1f}'
    for i in range(1,len(P)-1):
        mx=(P[i][0]+P[i+1][0])/2; my=(P[i][1]+P[i+1][1])/2
        d+=f' Q{P[i][0]:.1f},{P[i][1]:.1f} {mx:.1f},{my:.1f}'
    return d+f' L{P[-1][0]:.1f},{P[-1][1]:.1f}'
def hill(y,amp,seed,fill,**k):
    P=ridge(y,amp,seed,60,0)[:-2]; return path(smooth(P)+f' L{W+80},{H} L-40,{H} Z',fill,**k)
def pine(x,y,h,c,c2=None,snow=None):
    s=''; w=h*.42
    s+=rect(x-h*.025,y-h*.08,h*.05,h*.1,'#5b4636')
    for i in range(4):
        t=y-h*(.06+.21*i); ww=w*(1-.2*i); hh=h*.36
        s+=poly([(x-ww/2,t),(x,t-hh),(x+ww/2,t)],c)
        s+=poly([(x,t-hh),(x+ww/2,t),(x+ww*.06,t)],c2 or c,opacity='.55')
        if snow: s+=path(f'M{x-ww/2:.1f},{t:.1f} L{x:.1f},{t-hh:.1f} L{x+ww/2:.1f},{t:.1f} Q{x+ww*.3:.1f},{t-hh*.26:.1f} {x+ww*.14:.1f},{t-hh*.3:.1f} Q{x:.1f},{t-hh*.12:.1f} {x-ww*.16:.1f},{t-hh*.32:.1f} Q{x-ww*.3:.1f},{t-hh*.2:.1f} {x-ww/2:.1f},{t:.1f} Z',snow)
    return s
def roof(cx,y,w,h,c,line,ridgec=None):
    """기와지붕: 처마가 살짝 들린 곡선"""
    e=h*.34
    d=f'M{cx-w/2:.1f},{y-e:.1f} Q{cx-w*.36:.1f},{y+h*.04:.1f} {cx-w*.27:.1f},{y-h*.82:.1f} L{cx-w*.24:.1f},{y-h:.1f} L{cx+w*.24:.1f},{y-h:.1f} L{cx+w*.27:.1f},{y-h*.82:.1f} Q{cx+w*.36:.1f},{y+h*.04:.1f} {cx+w/2:.1f},{y-e:.1f} Q{cx+w*.3:.1f},{y+h*.16:.1f} {cx:.1f},{y+h*.14:.1f} Q{cx-w*.3:.1f},{y+h*.16:.1f} {cx-w/2:.1f},{y-e:.1f} Z'
    s=path(d,c)
    n=max(7,int(w/18))
    for i in range(1,n):
        t=i/n-.5
        s+=path(f'M{cx+t*w*.5:.1f},{y-h*.95:.1f} Q{cx+t*w*.62:.1f},{y-h*.3:.1f} {cx+t*w*.86:.1f},{y+h*.06*(1-abs(t))-abs(t)*h*.12:.1f}',stroke=line,stroke_width='1.6',opacity='.5')
    s+=rect(cx-w*.255,y-h*1.08,w*.51,h*.13,ridgec or line,rx=3)
    return s
def pavilion(cx,base,w,roofh,colh,rc,rl,cc,deck,green='#4f7a68'):
    s=rect(cx-w*.42,base-8,w*.84,14,deck)
    s+=rect(cx-w*.36,base-colh-10,w*.72,12,green)
    s+=rect(cx-w*.36,base-colh+2,w*.72,4,'#c9764a')
    for i in range(5): s+=rect(cx-w*.36+i*(w*.72-9)/4,base-colh,9,colh,cc)
    s+=rect(cx-w*.38,base-colh*.3,w*.76,5,cc)
    return s+roof(cx,base-colh-6,w*1.08,roofh,rc,rl)

# ── 1. 설악산·속초 ─────────────────────────────────────────
def seorak():
    d=grad('sky',[(0,'#7fb2c6'),(.45,'#cfe0d8'),(.75,'#fbe6c6'),(1,'#fbd9ae')])+grad('rock',[(0,'#f3ead9'),(.5,'#c9bba6'),(1,'#8e8a80')])+grad('rock2',[(0,'#dfe3df'),(1,'#9fb4b4')])+grad('sea',[(0,'#5ea3b0'),(1,'#1f5f74')])+grad('fall',[(0,'#d9793a'),(1,'#a8482c')])
    b=rect(0,0,W,H,'url(#sky)')+circ(1290,235,72,'#fff4d8')+circ(1290,235,120,'#fff4d8',opacity='.28')
    r=random.Random(3)
    # 먼 능선
    b+=poly(ridge(470,60,5,46,1.5),'#a9c3c2',opacity='.75')
    # 울산바위 같은 바위 봉우리
    def crag(x0,x1,base,top,seed,fill,shade):
        q=random.Random(seed); n=13; P=[(x0,base)]; S=''
        for i in range(n+1):
            t=i/n; env=math.sin(math.pi*(t*.86+.07))**.8
            x=x0+(x1-x0)*t; y=base-(base-top)*env*q.uniform(.78,1.03)
            P+=[(x-q.uniform(8,20),y+q.uniform(26,60)),(x,y),(x+q.uniform(10,18),y+q.uniform(6,22))]
            S+=poly([(x,y),(x+14,y+20),(x+q.uniform(16,34),base),(x+4,base)],shade,opacity='.33')
            S+=path(f'M{x-6:.0f},{y+40:.0f} L{x-14:.0f},{y+(base-y)*.6:.0f}',stroke='#6d675e',stroke_width='2.4',opacity='.35')
        return poly(P+[(x1,base)],fill)+S
    b+=crag(820,1500,560,330,8,'url(#rock2)','#6f8e92')
    b+=crag(60,900,690,175,21,'url(#rock)','#6b6459')
    # 단풍·숲
    b+=hill(640,34,11,'#7c8f5a'); 
    for i in range(120):
        x=r.uniform(-20,W+20); y=640+r.uniform(-18,70); b+=circ(x,y,r.uniform(16,34),r.choice(['#c8642f','#dc8a3c','#b04a2c','#8d9a55','#5f7f55','#e3a64a']),opacity='.92')
    b+=hill(730,20,14,'#3f6650')
    # 케이블카
    b+=path('M-20,210 Q520,330 1010,585',stroke='#4a4a46',stroke_width='4')+path('M-20,226 Q520,346 1010,600',stroke='#4a4a46',stroke_width='2',opacity='.6')
    x,y=560,356
    b+=path(f'M{x},{y} L{x},{y+38}',stroke='#3c3c3a',stroke_width='6')+rect(x-52,y+36,104,74,'#d8432f',rx=14)+rect(x-42,y+50,84,30,'#eaf4f3',rx=6)+rect(x-2,y+50,4,30,'#d8432f')+rect(x-52,y+90,104,7,'#fff0da')
    # 바다
    b+=rect(0,770,W,230,'url(#sea)')
    for i in range(46):
        x=r.uniform(-60,W); y=782+r.random()**1.4*200; w=r.uniform(50,190); b+=path(f'M{x:.0f},{y:.0f} q{w/4:.0f},-7 {w/2:.0f},0 t{w/2:.0f},0',stroke='#d9efec',stroke_width=f'{1.5+(y-780)/90:.1f}',opacity='.5',stroke_linecap='round')
    b+=''.join(rect(1290-w/2,784+i*19,w,5,'#fff1cf',rx=2,opacity='.65') for i,w in enumerate([150,96,128,70,100,52]))
    # 절벽 위 정자
    b+=path('M930,1000 L960,850 Q985,800 1060,790 L1120,748 Q1240,722 1400,740 L1620,716 L1620,1000 Z','#7a6b58')+path('M1120,748 Q1240,722 1400,740 L1620,716 L1620,770 Q1400,782 1130,792 L1060,790 Z','#4e7350')
    for x0,y0 in [(1000,850),(1100,830),(1230,820),(1370,828),(1500,810)]: b+=path(f'M{x0},{y0} l-26,70 l20,60',stroke='#54483c',stroke_width='4',opacity='.45')
    b+=pavilion(1262,742,232,78,86,'#3e4a50','#1f282d','#a5402d','#8d7a63')
    for x,y,h in [(1420,752,170),(1500,748,215),(1580,742,180),(1110,770,110)]: b+=pine(x,y,h,'#2f5a48','#1f4437')
    return svg(d,b)

# ── 2. 경주 ─────────────────────────────────────────
def gyeongju():
    d=grad('sky',[(0,'#3f4f7d'),(.42,'#b9788a'),(.68,'#f2a878'),(1,'#fbd6a0')])+grad('pond',[(0,'#f0b083'),(.35,'#a8707f'),(1,'#2f3d63')])+grad('m1',[(0,'#a9b568'),(1,'#5d7d4a')])+grad('m2',[(0,'#8aa25c'),(1,'#46683f')])+grad('stone',[(0,'#e8d8bd'),(1,'#a3907a')],1,0)+'<radialGradient id="lamp"><stop offset="0" stop-color="#ffe9a8" stop-opacity=".95"/><stop offset="1" stop-color="#ffd27a" stop-opacity="0"/></radialGradient>'
    r=random.Random(9)
    b=rect(0,0,W,H,'url(#sky)')
    for _ in range(46): b+=circ(r.uniform(0,W),r.uniform(0,230),r.uniform(1,2.6),'#fff3da',opacity=f'{r.uniform(.3,.9):.2f}')
    b+=path('M330,159 A46,46 0 1 0 374,222 A40,40 0 0 1 330,159 Z','#fff1cf')
    b+=poly(ridge(500,46,31,60,.6),'#7a5d7c',opacity='.7')+hill(545,26,33,'#5f5672')
    # 왕릉
    def mound(cx,base,w,h,f):
        s=path(f'M{cx-w/2},{base} C{cx-w*.36},{base-h*.25} {cx-w*.26},{base-h} {cx},{base-h} C{cx+w*.26},{base-h} {cx+w*.36},{base-h*.25} {cx+w/2},{base} Z',f)
        return s+path(f'M{cx+w*.02},{base-h*.985} C{cx+w*.26},{base-h*.98} {cx+w*.36},{base-h*.25} {cx+w/2},{base} L{cx+w*.2},{base} C{cx+w*.2},{base-h*.5} {cx+w*.12},{base-h*.85} {cx+w*.02},{base-h*.985} Z','#2f4a3a',opacity='.25')
    b+=mound(1370,680,640,210,'url(#m2)')+mound(150,680,620,225,'url(#m2)')+mound(520,690,620,265,'url(#m1)')
    b+=path(f'M-20,672 Q700,650 1620,668 L1620,760 L-20,760 Z','#6d7f48')
    # 첨성대
    cx,base=905,716
    L=[(-74,0),(-72,-40),(-66,-90),(-56,-140),(-47,-190),(-43,-232)]
    d0='M'+' L'.join(f'{cx+x},{base+y}' for x,y in L)+' L'+' L'.join(f'{cx-x},{base+y}' for x,y in reversed(L))+' Z'
    b+=circ(cx,base-110,190,'url(#lamp)',opacity='.55')+path(d0,'url(#stone)')
    for i in range(1,17):
        y=-i*14; t=-y/232; hw=74-31*(t**.8); b+=path(f'M{cx-hw:.1f},{base+y} L{cx+hw:.1f},{base+y}',stroke='#7d6c5a',stroke_width='1.8',opacity='.6')
        for k in range(5): xx=cx-hw+(k+.5*(i%2)+.5)*(2*hw/5.5); b+=path(f'M{xx:.1f},{base+y} l0,14',stroke='#7d6c5a',stroke_width='1.4',opacity='.4')
    b+=rect(cx-15,base-134,30,30,'#3c3240')+rect(cx-92,base-4,184,16,'#b7a48a')+rect(cx-52,base-246,104,15,'#d9c8ab')+rect(cx-40,base-258,80,13,'#c7b496')
    # 연못과 누각
    b+=path('M-20,770 Q300,742 760,752 T1620,746 L1620,1000 L-20,1000 Z','url(#pond)')+path('M-20,770 Q300,742 760,752 T1620,746',stroke='#d8c7a4',stroke_width='10')
    g=pavilion(1278,752,330,100,96,'#3a4152','#1d2333','#b04a35','#c5b08d')
    b+=circ(1278,690,230,'url(#lamp)',opacity='.8')+g+rect(1160,664,236,74,'#ffdf94',opacity='.42')
    b+=f'<g transform="translate(0,1508) scale(1,-1)" opacity=".42">{g}</g>'
    b+=pavilion(330,764,210,66,66,'#3a4152','#1d2333','#b04a35','#c5b08d')+circ(330,730,130,'url(#lamp)',opacity='.6')
    for i in range(44):
        x=r.uniform(-40,W); y=775+r.random()**1.3*215; w=r.uniform(40,170); b+=rect(x,y,w,r.uniform(1.5,4),'#ffe2b0',rx=2,opacity=f'{r.uniform(.12,.42):.2f}')
    # 앞쪽 소나무 가지
    for x,y,s in [(40,330,1),(130,392,.8),(-10,420,.9),(215,345,.55)]:
        for k in range(26): a=math.pi*k/25; b+=path(f'M{x},{y} l{math.cos(a)*92*s:.0f},{-math.sin(a)*46*s:.0f}',stroke='#263a35',stroke_width='5',stroke_linecap='round')
    b+=path('M-20,470 Q60,430 120,395 T240,345',stroke='#3a2b2a',stroke_width='13',stroke_linecap='round')
    return svg(d,b)

# ── 3. 수원화성·민속촌 ─────────────────────────────────────────
def suwon():
    d=grad('sky',[(0,'#9fc8d6'),(.6,'#eaf0df'),(1,'#fdf0d2')])+grad('wall',[(0,'#e3d3b6'),(1,'#b09a7c')])+grad('g1',[(0,'#b8c77a'),(1,'#7f9f58')])+grad('g2',[(0,'#93b065'),(1,'#5c8449')])+grad('thatch',[(0,'#e2bf78'),(1,'#b98943')])
    r=random.Random(4); b=rect(0,0,W,H,'url(#sky)')
    for x,y,s in [(260,170,1),(1180,130,1.25),(760,235,.7)]: b+=f'<g transform="translate({x},{y}) scale({s})" fill="#fffaf0" opacity=".9"><ellipse cx="0" cy="0" rx="120" ry="24"/><ellipse cx="-34" cy="-18" rx="56" ry="28"/><ellipse cx="34" cy="-26" rx="64" ry="34"/></g>'
    b+=poly(ridge(440,50,51,60,.6),'#a8c0a8',opacity='.75')+hill(520,40,52,'url(#g1)')
    # 성벽: 언덕을 따라
    top=lambda x: 520-62*math.sin((x+140)/360)-26*math.sin(x/170+1)
    P=[(x,top(x)) for x in range(-20,W+40,20)]
    b+=poly(P+[(x,y+74) for x,y in reversed(P)],'url(#wall)')
    for row in range(1,5):
        b+=path('M'+' L'.join(f'{x},{y+14*row:.1f}' for x,y in P),stroke='#8f7b61',stroke_width='1.6',opacity='.45')
    for i,(x,y) in enumerate(P):
        for row in range(5):
            xx=x+(10 if row%2 else 0); b+=path(f'M{xx},{y+14*row:.1f} l0,14',stroke='#8f7b61',stroke_width='1.3',opacity='.35')
    for x in range(-10,W+20,46):
        y=top(x+16); b+=rect(x,y-24,34,28,'#cdb994')+rect(x-2,y-29,38,7,'#6d6a63')+rect(x+13,y-15,7,10,'#5a5046')
    b+=path('M-20,600 '+' '.join(f'L{x},{top(x)+72:.0f}' for x in range(-20,W+40,40))+f' L{W+40},{H} L-20,{H} Z','url(#g2)')
    # 문루(2층)
    cx=800; base=640
    b+=rect(cx-190,base-150,380,170,'#cbb795')
    for row in range(12): b+=path(f'M{cx-190},{base-150+14*row} l380,0',stroke='#8f7b61',stroke_width='1.6',opacity='.5')
    for row in range(12):
        for k in range(13): b+=path(f'M{cx-190+k*31+(15 if row%2 else 0)},{base-150+14*row} l0,14',stroke='#8f7b61',stroke_width='1.3',opacity='.4')
    b+=path(f'M{cx-58},{base+20} L{cx-58},{base-54} A58,58 0 0 1 {cx+58},{base-54} L{cx+58},{base+20} Z','#4a3c34')+path(f'M{cx-44},{base+20} L{cx-44},{base-50} A44,44 0 0 1 {cx+44},{base-50} L{cx+44},{base+20} Z','#8c3b2c')+rect(cx-2,base-92,4,112,'#4a3c34')
    b+=pavilion(cx,base-154,400,86,78,'#454d52','#22292d','#a8432f','#d8c7a4')
    b+=pavilion(cx,base-300,300,92,58,'#454d52','#22292d','#a8432f','#5d6b62')
    for x,c in [(300,'#d8432f'),(470,'#2f6f9f'),(1130,'#e0a530'),(1310,'#d8432f')]:
        y=top(x); b+=path(f'M{x},{y} l0,-128',stroke='#5b4636',stroke_width='5')+path(f'M{x},{y-128} q34,-14 62,4 t44,4 l0,46 q-26,8 -44,-4 t-62,-2 Z',c)
    # 길과 초가집
    b+=path('M770,660 Q760,760 560,860 T420,1010 L1010,1010 Q930,860 850,780 T832,660 Z','#ead9b4')
    def choga(x,y,s):
        g=rect(-92,-66,184,74,'#efe0c2')+rect(-92,-66,184,8,'#8a6a48')
        for k in (-92,-34,26,84): g+=rect(k,-66,8,74,'#8a6a48')
        g+=rect(-22,-46,42,54,'#7a5a3f')+rect(40,-46,36,28,'#fbf3df')+path('M40,-32 l36,0 M52,-46 l0,28 M64,-46 l0,28',stroke='#8a6a48',stroke_width='2.4')
        g+=path('M-132,-52 Q-120,-104 -70,-140 Q0,-166 70,-140 Q120,-104 132,-52 Q66,-70 0,-68 Q-66,-70 -132,-52 Z','url(#thatch)')
        for k in range(-5,6): g+=path(f'M{k*11},-154 Q{k*18},-110 {k*24},-64',stroke='#8f6a34',stroke_width='2.2',opacity='.45')
        g+=path('M-74,-140 Q0,-172 74,-140',stroke='#8f6a34',stroke_width='7')
        return f'<g transform="translate({x},{y}) scale({s})">{g}</g>'
    b+=choga(250,800,1.25)+choga(1290,790,1.15)+choga(1480,880,1.4)
    for x,y in [(420,850),(456,858),(492,850),(1080,850),(1118,858)]: b+=path(f'M{x-15},{y-34} Q{x-24},{y-10} {x-13},{y} L{x+13},{y} Q{x+24},{y-10} {x+15},{y-34} Z','#6b4632')+rect(x-17,y-40,34,8,'#4f3325',rx=3)
    for x,y,s in [(90,720,1),(1130,735,.8),(60,930,1.5),(620,735,.6)]:
        b+=rect(x-7*s,y-90*s,14*s,92*s,'#6b4a35')
        for dx,dy,rr in [(-34,-110,44),(30,-118,48),(0,-158,50),(-4,-96,42)]: b+=circ(x+dx*s,y+dy*s,rr*s,r.choice(['#e3a03a','#d9792f','#efbf57']))
    return svg(d,b)

# ── 4. 겨울 ─────────────────────────────────────────
def winter():
    d=grad('sky',[(0,'#13224a'),(.5,'#33508a'),(.8,'#8f8fc0'),(1,'#e9b6b8')])+grad('snow',[(0,'#ffffff'),(1,'#b9cdea')])+grad('snow2',[(0,'#dbe7f7'),(1,'#8ea7d3')])+'<radialGradient id="lamp"><stop offset="0" stop-color="#ffe9a8" stop-opacity=".9"/><stop offset="1" stop-color="#ffd27a" stop-opacity="0"/></radialGradient>'
    r=random.Random(12); b=rect(0,0,W,H,'url(#sky)')
    for _ in range(120): b+=circ(r.uniform(0,W),r.uniform(0,400),r.uniform(.9,2.6),'#fff',opacity=f'{r.uniform(.35,1):.2f}')
    b+=circ(1230,170,58,'#fff6dc')+circ(1230,170,130,'url(#lamp)',opacity='.5')
    # 눈 덮인 산
    M=[(-40,560),(110,400),(200,455),(360,270),(480,400),(560,350),(720,520),(860,380),(980,455),(1160,300),(1300,430),(1400,370),(1640,560),(1640,700),(-40,700)]
    b+=poly(M,'#5a74ae')
    for x,y in [(110,400),(360,270),(560,350),(860,380),(1160,300),(1400,370)]:
        s=(560-y)/290; b+=poly([(x,y),(x+70*s,y+78*s),(x+34*s,y+66*s),(x+14*s,y+104*s),(x-16*s,y+70*s),(x-48*s,y+96*s),(x-66*s,y+72*s)],'#f3f7ff',opacity='.95')
    b+=hill(590,28,61,'url(#snow2)')
    for i in range(34): x=r.uniform(-10,W); b+=pine(x,612+r.uniform(-14,34),r.uniform(56,98),'#2d4c6e','#1f3858','#eaf2ff')
    # 별빛정원: 색 전구 나무들
    cols=['#ffd66b','#ff8fa3','#7fe0d0','#b79bff','#ffb35c','#8fc7ff']
    b+=path('M820,700 Q1100,610 1640,640 L1640,1000 L820,1000 Z','url(#snow2)')
    for x,y,h,c in [(960,715,150,0),(1075,700,190,1),(1200,712,235,2),(1335,706,205,3),(1460,722,255,4),(1570,712,190,5)]:
        b+=circ(x,y-h*.45,h*.72,'url(#lamp)',opacity='.5')+poly([(x-h*.3,y),(x,y-h),(x+h*.3,y)],'#23406a')
        for k in range(1,8):
            t=k/8; hw=h*.3*t; yy=y-h+h*t; b+=path(f'M{x-hw:.1f},{yy-6:.1f} Q{x:.1f},{yy+12:.1f} {x+hw:.1f},{yy-6:.1f}',stroke=cols[(c+k)%6],stroke_width='2',opacity='.55')
            n=2+k
            for j in range(n): tt=j/(n-1)*2-1; b+=circ(x+hw*tt,yy-6+9*(1-tt*tt),4.4,cols[(c+k)%6])
        b+=path(f'M{x},{y-h-22} l6,14 l15,1 l-12,9 l4,15 l-13,-9 l-13,9 l4,-15 l-12,-9 l15,-1 Z','#ffe9a8')
    # 아치 조명길
    for i in range(5):
        x=1010+i*8; w=250-i*42; y=860-i*24; 
        for k in range(23): a=math.pi*k/22; b+=circ(1250+math.cos(a)*w*.72,y-math.sin(a)*w*.72,4.6-i*.6,cols[(i*2)%6])
    b+=path('M1090,1010 L1190,790 L1310,790 L1430,1010 Z','#ffe7b3',opacity='.5')
    # 썰매 언덕
    b+=path('M-40,560 Q170,590 420,700 T940,905 L1060,1010 L-40,1010 Z','url(#snow)')+path('M60,640 Q330,700 560,810 T900,960',stroke='#9db6de',stroke_width='7',opacity='.55')+path('M-10,700 Q250,760 460,860 T760,1000',stroke='#9db6de',stroke_width='7',opacity='.55')
    def tube(x,y,s,c,c2,hat):
        return f'<g transform="translate({x},{y}) rotate(23) scale({s})"><ellipse cx="0" cy="20" rx="86" ry="17" fill="#8ea7d3" opacity=".55"/><ellipse cx="0" cy="0" rx="78" ry="28" fill="{c}"/><ellipse cx="0" cy="-8" rx="46" ry="13" fill="#243a63"/><path d="M-28,-6 Q-34,-62 4,-64 Q38,-60 28,-6 Z" fill="{c2}"/><path d="M-22,-44 l-34,-34 M24,-44 l36,-30" stroke="{c2}" stroke-width="15" stroke-linecap="round"/><circle cx="-58" cy="-81" r="9" fill="#fff"/><circle cx="62" cy="-77" r="9" fill="#fff"/><circle cx="4" cy="-84" r="24" fill="#f6d2b4"/><path d="M-22,-88 Q-18,-120 5,-120 Q30,-118 30,-88 Z" fill="{hat}"/><circle cx="5" cy="-122" r="9" fill="#fff"/><path d="M-22,-66 q26,14 50,0 l0,13 q-26,12 -50,0 Z" fill="{hat}"/><path d="M20,-40 l70,-6" stroke="{hat}" stroke-width="11" stroke-linecap="round" opacity=".9"/></g>'
    b+=tube(620,812,1.25,'#e8503f','#ffb938','#2f8f86')+tube(300,690,.88,'#2f8f86','#e8503f','#ffb938')+tube(130,612,.55,'#ffb938','#4a62b5','#e8503f')
    for x,y,h in [(40,980,230),(190,1005,180),(900,1000,130)]: b+=pine(x,y,h,'#28507a','#1b3a60','#f4f8ff')
    for _ in range(150): b+=circ(r.uniform(0,W),r.uniform(0,H),r.uniform(1.8,5),'#fff',opacity=f'{r.uniform(.45,.95):.2f}')
    return svg(d,b)

for n,f in [('seoraksan-sokcho',seorak),('gyeongju-from-busan',gyeongju),('suwon-folk-village',suwon),('winter-snow',winter)]:
    open(os.path.join(out,n+'.svg'),'w',encoding='utf8').write(f())
