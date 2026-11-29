"""분전함 실물 사진(photos/box-6.webp)을 정면으로 펴서 잘라 낸다 → src/box-front.png (투명 배경)."""
import numpy as np
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter
H = Path(__file__).resolve().parent
def coeffs(dst, src):
    A=[];B=[]
    for (x,y),(u,v) in zip(dst,src):
        A.append([x,y,1,0,0,0,-u*x,-u*y]);A.append([0,0,0,x,y,1,-v*x,-v*y]);B+= [u,v]
    return np.linalg.solve(np.array(A,float),np.array(B,float))
def warp(img, quad, size):
    w,h=size
    return img.transform(size, Image.PERSPECTIVE, coeffs([(0,0),(w,0),(w,h),(0,h)],quad), Image.BICUBIC)
if __name__=="__main__":
    src=Image.open(H.parent/"photos/box-6.webp").convert("RGB")
    W,Hh=812,1030
    box=warp(src,[(66,163),(884,163),(840,1183),(118,1183)],(W,Hh))
    box.save(H/"box-rect-debug.png")
