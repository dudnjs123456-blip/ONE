"""3D 몸 실루엣과 앞 · 옆 · 뒤 그림 윤곽을 맞춰 투영 값을 찾는다 -> public/models/monsters/<id>.proj.json
옆 그림이 왼쪽(-x 화면)을 보면 sideFacesLeft. 몸 앞 = +z. 카메라가 +x 쪽(yaw 90)에서 보면 몸 앞은 화면 왼쪽."""
import json, sys
import numpy as np, trimesh, pymeshlab
from PIL import Image, ImageDraw
GAME = "C:/Users/ghkfk/tekken-web"
mid, faces_left = sys.argv[1], sys.argv[2] == "1"
m = trimesh.load(f"{GAME}/public/models/monsters/{mid}.glb", force="mesh")
ms = pymeshlab.MeshSet(); ms.add_mesh(pymeshlab.Mesh(m.vertices, m.faces)); ms.meshing_decimation_quadric_edge_collapse(targetfacenum=3000)
V = ms.current_mesh().vertex_matrix(); F = ms.current_mesh().face_matrix()
RES = 200
# 이름: (그림, 기본 각도, 좌우 뒤집기). 옆 그림이 왼쪽을 보면 yaw 90(몸 오른쪽... 카메라 +x)에서 그대로
side_plain = 90 if faces_left else -90
VIEWS = {"front": ("front", 0, False), "back": ("back", 180, False),
         "side": ("side", side_plain, False), "sidem": ("side", -side_plain, True)}

def proj(yaw):
    a = np.radians(yaw); d = np.array([np.sin(a), 0, np.cos(a)]); r = np.cross([0, 1, 0], d); r /= np.linalg.norm(r)
    return V @ r, V[:, 1]

def raster(u, y, b, W, H):
    lo, hi, ylo, yhi = b
    px = (u - lo) / (hi - lo) * (W - 1); py = (1 - (y - ylo) / (yhi - ylo)) * (H - 1)
    im = Image.new("L", (W, H), 0); dr = ImageDraw.Draw(im); P = np.stack([px, py], 1)
    for f in F: dr.polygon([tuple(P[f[0]]), tuple(P[f[1]]), tuple(P[f[2]])], fill=255)
    return np.array(im) > 127

res = {}
for name, (img, nom, mir) in VIEWS.items():
    rgba = Image.open(f"{GAME}/public/field/monsters/{mid}-{img}.webp").convert("RGBA")
    al = np.array(rgba)[..., 3] > 127
    if mir: al = al[:, ::-1]
    ys, xs = np.where(al)
    # 그림 속 몸이 그림 가장자리에서 얼마나 떨어져 있는지 (텍스처 좌표로 돌려줄 때 씀)
    H0, W0 = al.shape
    crop = (xs.min() / W0, (xs.max() + 1) / W0, 1 - (ys.max() + 1) / H0, 1 - ys.min() / H0)
    al = al[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    h, w = al.shape; W = max(8, int(RES * w / h))
    tgt = np.array(Image.fromarray(al.astype(np.uint8) * 255).resize((W, RES), Image.BILINEAR)) > 127
    best = None
    for yaw in np.arange(nom - 24, nom + 25, 4):
        u, y = proj(yaw)
        lo, hi, ylo, yhi = u.min(), u.max(), y.min(), y.max()
        for sx in (0.85, 0.92, 1.0, 1.08, 1.16):
            for ox in (-0.06, -0.03, 0, 0.03, 0.06):
                c = (lo + hi) / 2 + ox * (hi - lo); half = (hi - lo) / 2 * sx
                b = (c - half, c + half, ylo, yhi)
                s = raster(u, y, b, W, RES)
                iou = (s & tgt).sum() / max(1, (s | tgt).sum())
                if best is None or iou > best[0]: best = (iou, float(yaw), [float(x) for x in b])
    res[name] = {"yaw": best[1], "box": best[2], "crop": [float(x) for x in crop], "mirror": mir, "iou": round(float(best[0]), 3)}
    print(mid, name, res[name]["yaw"], res[name]["iou"], flush=True)
json.dump(res, open(f"{GAME}/public/models/monsters/{mid}.proj.json", "w"), indent=1)
