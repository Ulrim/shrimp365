"""실물 분전함 사진을 현장 사진에 합성한다.
   먼저 render.mjs hmi 로 out/02-터치화면-HMI.png 를 구워 둔다(함 화면에 넣을 그림)."""
import random
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageEnhance, ImageChops
from rectify import warp, coeffs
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
    lab = Image.open(H/"label.png").convert("RGB").resize((514,160), Image.LANCZOS).filter(ImageFilter.GaussianBlur(.6))
    lab = lab.rotate(-.6, Image.BICUBIC, expand=True, fillcolor=None)
    lm = Image.new("L",(514,160),255).rotate(-.6, Image.BICUBIC, expand=True)
    box.paste(ImageEnhance.Brightness(lab).enhance(.97), (161,742), lm)
    m = Image.new("L",(W*2,Hh*2),0)
    ImageDraw.Draw(m).rounded_rectangle((6,6,W*2-7,Hh*2-7), radius=58, fill=255)
    box.putalpha(m.resize((W,Hh), Image.LANCZOS))
    return box

def bez(p0,p1,p2,n=60):
    return [((1-t)**2*p0[0]+2*(1-t)*t*p1[0]+t*t*p2[0],(1-t)**2*p0[1]+2*(1-t)*t*p1[1]+t*t*p2[1]) for t in [i/n for i in range(n+1)]]

def place(photo, out, xy, w, cables, tone=(.90,.97,1.0,.96), S=2, skew=0, shadow=(.55,.5), front=None):
    bg = Image.open(P/photo).convert("RGB"); bg = bg.resize((bg.width*S,bg.height*S), Image.LANCZOS)
    box = box_front(); h = round(w*Hh/W)
    box = box.resize((w*S,h*S), Image.LANCZOS)
    if skew:   # 오른쪽이 살짝 멀어지는 원근
        bw,bh = box.size; dd = bh*skew
        box = box.transform((bw,bh), Image.PERSPECTIVE, coeffs([(0,0),(bw*(1-skew),dd),(bw*(1-skew),bh-dd),(0,bh)],[(0,0),(bw,0),(bw,bh),(0,bh)]), Image.BICUBIC)
    a = box.getchannel("A"); rgb = ImageEnhance.Brightness(box.convert("RGB")).enhance(tone[0])
    r,g,b = rgb.split(); rgb = Image.merge("RGB",(r.point(lambda v:v*tone[1]),g.point(lambda v:v*tone[2]),b.point(lambda v:v*tone[3])))
    rgb = rgb.filter(ImageFilter.GaussianBlur(.7))
    x,y = xy[0]*S, xy[1]*S
    # 케이블(함 뒤로 들어가게 먼저 그린다)
    lay = Image.new("RGBA", bg.size, (0,0,0,0)); d = ImageDraw.Draw(lay)
    for pts,wd in cables:
        if pts == "duct":
            a0,b0,a1,b1 = [v*S for v in wd]
            d.rectangle((a0+4,b0+3,a1+6,b1+3), fill=(0,0,0,60))
            d.rectangle((a0,b0,a1,b1), fill=(214,212,203,255))
            d.line((a0+2,b0,a0+2,b1), fill=(240,239,232,255), width=2)
            d.line((a1-2,b0,a1-2,b1), fill=(168,166,158,255), width=2)
            continue
        line = [(px*S,py*S) for px,py in bez(*pts)]
        d.line([(px+3,py+4) for px,py in line], fill=(0,0,0,70), width=wd*S+2, joint="curve")
        d.line(line, fill=(24,24,27,255), width=wd*S, joint="curve")
        d.line([(px-1,py) for px,py in line], fill=(70,70,76,150), width=1, joint="curve")
    bg.paste(lay.filter(ImageFilter.GaussianBlur(.9)), (0,0), lay.filter(ImageFilter.GaussianBlur(.9)))
    # 벽에 지는 그림자
    sh = Image.new("L", bg.size, 0); sh.paste(a.point(lambda v:int(v*shadow[0])), (x+7*S, y+9*S))
    bg.paste((12,12,10), (0,0), sh.filter(ImageFilter.GaussianBlur(9*S)))
    sh2 = Image.new("L", bg.size, 0); sh2.paste(a.point(lambda v:int(v*shadow[1])), (x+2*S, y+3*S))
    bg.paste((8,8,8), (0,0), sh2.filter(ImageFilter.GaussianBlur(2*S)))
    bg.paste(rgb, (x,y), a.filter(ImageFilter.GaussianBlur(.8)))
    if front:   # 함 앞을 지나는 물체(봉)를 원본 화소로 되살리고, 함 위에 그 그림자를 얹는다
        orig = Image.open(P/photo).convert("RGB"); orig = orig.resize(bg.size, Image.LANCZOS)
        m = Image.new("L", bg.size, 0); sm = Image.new("L", bg.size, 0)
        dm, ds = ImageDraw.Draw(m), ImageDraw.Draw(sm)
        for it in front:
            if it[0] == "poly":
                dm.polygon([(px_*S,py_*S) for px_,py_ in it[1]], fill=255); continue
            (fx0,fy0),(fx1,fy1),th = it[1:]
            dm.line((fx0*S,fy0*S,fx1*S,fy1*S), fill=255, width=int(th*S))
            ds.line((fx0*S+3,fy0*S+th*S+5,fx1*S+3,fy1*S+th*S+5), fill=110, width=int(th*S)+2)
        box_area = Image.new("L", bg.size, 0); box_area.paste(a, (x,y))
        bg.paste((20,18,14),(0,0), ImageChops.multiply(sm.filter(ImageFilter.GaussianBlur(3)), box_area))
        bg.paste(orig,(0,0), ImageChops.multiply(m.filter(ImageFilter.GaussianBlur(.7)), box_area))
    bg.save(out); print("✓", out.name)

if __name__ == "__main__":
    box_front().save(H/"box-front.png")
    place("site-2.webp", H/"bg-site2.png", (262,148), 186, [
        ("duct",(338,402,354,628)),                                   # 전원·통신 몰딩(아래로)
        (((372,402),(380,470),(478,486)),3),                          # 약품 제어반·pH 컨트롤러 쪽 — 보드 뒤로
        (((384,402),(400,440),(478,452)),3),
        (((300,402),(250,560),(96,612)),3),                           # 반응기 pH·온도 센서 케이블
        (((312,402),(290,600),(120,630)),2)])
    # 반응기: 부스 프레임 기둥(가운데 흰 기둥)에 눈높이로. 유리 앞이라 벽 그림자는 없고,
    # 앞을 지나는 봉과 모니터가 함을 가린다(원본 화소 복원). 케이블은 모니터 뒤로 내려가 보이지 않는다.
    place("site-1.webp", H/"bg-site1.png", (380,172), 168, [], tone=(1.0,.985,1.0,1.03), skew=.02,
          shadow=(0,.28), front=[("line",(372,301.2),(556,313),5.2), ("poly",[(370,378.6),(574,384.4),(574,450),(370,450)])])

def interior():
    """내부 사진(box-9)에 릴레이 출력부를 얹는다 — 릴레이는 고객 제어반 사진(site-3)에서 잘라 온 실물."""
    S = 2
    bg = Image.open(P/"box-9.webp").convert("RGB"); bg = bg.resize((bg.width*S,bg.height*S), Image.LANCZOS)
    rel = warp(Image.open(P/"site-3.webp").convert("RGB"), [(338,588),(522,588),(522,690),(338,690)], (184,102))
    rel = ImageEnhance.Brightness(rel.resize((128*S,71*S), Image.LANCZOS)).enhance(1.08)
    lay = Image.new("RGBA", bg.size, (0,0,0,0)); d = ImageDraw.Draw(lay)
    for k,(col,pts) in enumerate([((205,170,45),((640,738),(636,800),(622,880))), ((205,170,45),((662,738),(650,810),(628,882))),
                                  ((30,30,32),((690,738),(676,820),(634,884))), ((190,40,40),((612,700),(600,712),(588,716)))]):
        line = [(x*S,y*S) for x,y in bez(*pts)]
        d.line([(x+2,y+3) for x,y in line], fill=(0,0,0,70), width=5, joint="curve")
        d.line(line, fill=col+(255,), width=4, joint="curve")
    w = lay.filter(ImageFilter.GaussianBlur(.8)); bg.paste(w,(0,0),w)
    x,y = 602*S, 668*S
    sh = Image.new("L", bg.size, 0); ImageDraw.Draw(sh).rectangle((x+6,y+8,x+rel.width+6,y+rel.height+8), fill=120)
    bg.paste((10,10,10),(0,0),sh.filter(ImageFilter.GaussianBlur(8)))
    bg.paste(rel.filter(ImageFilter.GaussianBlur(.6)), (x,y))
    bg.save(H/"bg-inside.png"); print("✓ bg-inside.png")

if __name__ == "__main__":
    interior()
