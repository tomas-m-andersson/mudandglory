# Which pixels of a player sheet are the kit. Colours that show up on the shirt and shorts of the
# standing pose, but hardly on the head, are kit colours. Every pixel is matched to its nearest
# known colour. Output: an image where alpha marks kit pixels and red holds the shade (0-255).
import json, sys, math
from PIL import Image
from collections import Counter
d=json.load(open('data/sprites.json'))['players']
def lum(c): return 0.3*c[0]+0.59*c[1]+0.11*c[2]
def sat(c): mx=max(c[:3]); return 0 if mx==0 else (mx-min(c[:3]))/mx
FACE_R={'gnome_a':11,'gnome_b':9}
def mask(n, src):
    im=Image.open(f'{src}/{n}.png').convert('RGBA'); px=im.load()
    idle=d[n]['idle']; X,Y=(idle%8)*32,(idle//8)*32
    bb=im.crop((X,Y,X+32,Y+32)).getbbox(); top,bot=bb[1],bb[3]; h=bot-top
    head=Counter(); body=Counter()
    for y in range(32):
        for x in range(32):
            c=px[X+x,Y+y]
            if c[3]<200: continue
            ry=(y-top)/h
            if n=='gnome_a':
                if ry<0.30: head[c[:3]]+=1
                elif 0.70<=ry<=0.95 and abs(x-16)<=7: body[c[:3]]+=1
            elif ry<(0.15 if n=='centaur_b' else 0.30): head[c[:3]]+=1
            elif n=='centaur_b':
                if 0.18<=ry<=0.42 and 15<=x<=24: body[c[:3]]+=1
                elif ry>0.5: head[c[:3]]+=3
            elif 0.40<=ry<=0.80 and abs(x-16)<=6: body[c[:3]]+=1
    kitcols={c for c,k in body.items() if k>=1 and (n=='gnome_a' or head[c]*3<=k) and lum(c)>=95 and sat(c)<=0.38}
    known={c:(c in kitcols) for c in set(head)|set(body)}
    # every colour in the sheet: kit if its nearest known colour is kit (and it looks like cloth)
    allc={px[x,y][:3] for x in range(256) for y in range(256) if px[x,y][3]>=200}
    kc=list(known)
    iskit={}
    for c in allc:
        if c in known: iskit[c]=known[c]; continue
        near=min(kc,key=lambda k:(k[0]-c[0])**2+(k[1]-c[1])**2+(k[2]-c[2])**2)
        dist=math.dist(near,c)
        kits=[k for k in kc if known[k]]
        nk=min(kits,key=lambda k:math.dist(k,c)) if kits else None
        iskit[c]=lum(c)>=95 and sat(c)<=0.38 and nk is not None and math.dist(nk,c)<45 and math.dist(nk,c)<=dist+12
    if n=='centaur_b':  # grey horse shares colours with the shirt: only the bright whites are kit
        iskit={c:(lum(c)>=165 and sat(c)<=0.15) for c in allc}
    ls=sorted(lum(c) for c in allc if iskit[c])
    ref=ls[int(len(ls)*0.9)] if ls else 255
    out=Image.new('RGBA',im.size,(0,0,0,0)); op=out.load()
    skin={c for c in head if head[c]>=3 and body[c]*2<head[c] and sat(c)>0.25}
    for cy in range(8):
        for cx in range(8):
            X0,Y0=cx*32,cy*32
            face=[(x,y) for y in range(32) for x in range(32) if px[X0+x,Y0+y][3]>=200 and px[X0+x,Y0+y][:3] in skin] if n.startswith('gnome') else []
            fc=(sum(a for a,b in face)/len(face),sum(b for a,b in face)/len(face)) if len(face)>=4 else None
            for y in range(32):
                for x in range(32):
                    c=px[X0+x,Y0+y]
                    if c[3]>=200 and iskit[c[:3]]:
                        if fc and math.dist((x,y),fc)<=FACE_R.get(n,0) and (y<fc[1]+(3 if n=='gnome_b' else 10)): continue
                        if n=='centaur_b':
                            bb=im.crop((X0,Y0,X0+32,Y0+32)).getbbox()
                            if bb and y>bb[1]+(bb[3]-bb[1])*0.62: continue
                        op[X0+x,Y0+y]=(min(255,int(255*lum(c)/ref)),0,0,255)
    # bright specks sitting inside the kit are kit too (highlights that also show up in eyes and teeth)
    for it in range(2):
        add=[]
        for y in range(256):
            for x in range(256):
                c=px[x,y]
                if op[x,y][3] or c[3]<200 or lum(c)<170 or sat(c)>0.18: continue
                k=sum(1 for dx in (-1,0,1) for dy in (-1,0,1) if (dx or dy) and 0<=x+dx<256 and 0<=y+dy<256 and (x+dx)//32==x//32 and (y+dy)//32==y//32 and op[x+dx,y+dy][3])
                if k>=3: add.append((x,y))
        for x,y in add: op[x,y]=(min(255,int(255*lum(px[x,y])/ref)),0,0,255)
    return out
if __name__=='__main__':
    src,dst=sys.argv[1],sys.argv[2]
    import os; os.makedirs(dst,exist_ok=True)
    for n in sorted(d): mask(n,src).save(f'{dst}/{n}.png')
