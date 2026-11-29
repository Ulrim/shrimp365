"""실물 분전함 사진을 현장 사진에 합성한다.
   먼저 render.mjs hmi 로 out/02-터치화면-HMI.png 를 구워 둔다(함 화면에 넣을 그림)."""
import random
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageEnhance, ImageChops
from rectify import warp
H = Path(__file__).resolve().parent; P = H.parent/"photos"; O = H.parent/"out"
W, Hh = 812, 1120                      # 펴 놓은 함 앞면 크기
SCREEN = (189, 216, 631, 474)          # 그 안의 화면 표시 영역

def box_front():
    src = Image.open(P/"box-6.webp").convert("RGB")
    box = warp(src, [(66,163),(884,163),(840,1183),(118,1183)], (W,Hh))
    x0,y0,x1,y1 = SCREEN
    hmi = Image.open(O/"02-터치화면-HMI.png").convert("RGB").resize((x1-x0,y1-y0), Image.LANCZOS)
    glare = box.crop(SCREEN).filter(ImageFilter.GaussianBlur(14))
    hmi = ImageChops.screen(ImageEnhance.Brightness(hmi).enhance(.92), ImageEnhance.Brightness(glare).enhance(.22))
    box.paste(hmi, (x0,y0))
    m = Image.new("L",(W*2,Hh*2),0)
    ImageDraw.Draw(m).rounded_rectangle((6,6,W*2-7,Hh*2-7), radius=58, fill=255)
    box.putalpha(m.resize((W,Hh), Image.LANCZOS))
    return box

def bez(p0,p1,p2,n=60):
    return [((1-t)**2*p0[0]+2*(1-t)*t*p1[0]+t*t*p2[0],(1-t)**2*p0[1]+2*(1-t)*t*p1[1]+t*t*p2[1]) for t in [i/n for i in range(n+1)]]

def place(photo, out, xy, w, cables, tone=(.90,.97,1.0,.96), S=2):
    bg = Image.open(P/photo).convert("RGB"); bg = bg.resize((bg.width*S,bg.height*S), Image.LANCZOS)
    box = box_front(); h = round(w*Hh/W)
    box = box.resize((w*S,h*S), Image.LANCZOS)
    a = box.getchannel("A"); rgb = ImageEnhance.Brightness(box.convert("RGB")).enhance(tone[0])
    r,g,b = rgb.split(); rgb = Image.merge("RGB",(r.point(lambda v:v*tone[1]),g.point(lambda v:v*tone[2]),b.point(lambda v:v*tone[3])))
    rgb = rgb.filter(ImageFilter.GaussianBlur(.7))
    x,y = xy[0]*S, xy[1]*S
    # 케이블(함 뒤로 들어가게 먼저 그린다)
    lay = Image.new("RGBA", bg.size, (0,0,0,0)); d = ImageDraw.Draw(lay)
    for pts,wd in cables:
        line = [(px*S,py*S) for px,py in bez(*pts)]
        d.line([(px+3,py+4) for px,py in line], fill=(0,0,0,70), width=wd*S+2, joint="curve")
        d.line(line, fill=(24,24,27,255), width=wd*S, joint="curve")
        d.line([(px-1,py) for px,py in line], fill=(70,70,76,150), width=1, joint="curve")
    bg.paste(lay.filter(ImageFilter.GaussianBlur(.9)), (0,0), lay.filter(ImageFilter.GaussianBlur(.9)))
    # 벽에 지는 그림자
    sh = Image.new("L", bg.size, 0); sh.paste(a.point(lambda v:int(v*.55)), (x+7*S, y+9*S))
    bg.paste((12,12,10), (0,0), sh.filter(ImageFilter.GaussianBlur(9*S)))
    sh2 = Image.new("L", bg.size, 0); sh2.paste(a.point(lambda v:int(v*.5)), (x+2*S, y+3*S))
    bg.paste((8,8,8), (0,0), sh2.filter(ImageFilter.GaussianBlur(2*S)))
    bg.paste(rgb, (x,y), a.filter(ImageFilter.GaussianBlur(.8)))
    bg.save(out); print("✓", out.name)

if __name__ == "__main__":
    box_front().save(H/"box-front.png")
    place("site-2.webp", H/"bg-site2.png", (262,148), 186, [
        (((300,400),(292,520),(306,628)),3), (((328,400),(338,500),(330,628)),3),
        (((356,400),(350,540),(372,628)),3), (((384,400),(410,500),(404,628)),3)])
    place("site-1.webp", H/"bg-site1.png", (1090,62), 172, [
        (((1115,300),(1100,350),(1088,392)),3), (((1140,300),(1130,360),(1100,392)),3),
        (((1200,300),(1205,330),(1180,345)),3)], tone=(.86,.99,1.0,.97))
