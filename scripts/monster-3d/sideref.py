"""옆면 다시 그리기용 참조: 왼쪽 = 지금 앞 그림, 오른쪽 = 3D 몸을 옆(몸 앞이 화면 왼쪽)에서 본 회색 모습"""
import numpy as np, trimesh
from PIL import Image, ImageDraw
G="C:/Users/ghkfk/tekken-web/public/"
OUT="D:/ai/train/firefly-side/"
BG=(222,222,222)
H=760
for mid in ['goblin','bandit','ogre','darkKnight','reedCrab','bogToad','mistWraith','riverSerpent']:
    m=trimesh.load(G+f"models/monsters/{mid}.glb",force='mesh'); V=m.vertices; F=m.faces; N=m.face_normals
    # 카메라 +x 에서 -x 를 봄: 화면 가로 = -z (몸 앞 +z 가 왼쪽), 깊이 = x
    u=-V[:,2]; y=V[:,1]
    lo,hi=u.min(),u.max(); W=int((hi-lo)*H)+2
    S=Image.new('RGB',(W+40,H+40),BG); dr=ImageDraw.Draw(S)
    P=np.stack([(u-lo)*H+20,(1-y)*H+20],1)
    order=np.argsort(V[F].mean(1)[:,0])  # 먼 쪽(-x)부터
    L=np.array([0.5,0.6,0.62]); L/=np.linalg.norm(L)
    for fi in order:
        f=F[fi]; n=N[fi]
        if n[0] < -0.05: continue
        c=int(95+140*max(0,n@L))
        dr.polygon([tuple(P[f[0]]),tuple(P[f[1]]),tuple(P[f[2]])],fill=(c,c,c))
    fr=Image.open(G+f"field/monsters/{mid}-front.webp").convert('RGBA')
    fr=fr.resize((int(fr.width*H/fr.height),H))
    A=Image.new('RGB',(fr.width+40,H+40),BG); A.paste(fr,(20,20),fr)
    C=Image.new('RGB',(A.width+S.width+60,H+40),BG); C.paste(A,(0,0)); C.paste(S,(A.width+60,0))
    C.save(OUT+f"{mid}-ref.jpg",quality=92)
    print(mid,C.size)
