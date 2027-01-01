"""몬스터 앞 그림 -> TripoSG 3D 몸 (바닥 y0 · 키 1 · 가운데 정렬) -> public/models/monsters/<id>.glb"""
import os, sys
ROOT = "D:/ai/triposg"
sys.path.insert(0, ROOT); sys.path.insert(0, ROOT + "/scripts"); os.chdir(ROOT)
import numpy as np, torch, trimesh
from PIL import Image
from triposg.pipelines.pipeline_triposg import TripoSGPipeline
from image_process import prepare_image
from inference_triposg import simplify_mesh

GAME = "C:/Users/ghkfk/tekken-web"
OUT = sys.argv[1]
ids = sys.argv[2:]
pipe = TripoSGPipeline.from_pretrained(ROOT + "/pretrained_weights/TripoSG").to("cuda", torch.float16)
for mid in ids:
    dst = f"{GAME}/public/models/monsters/{mid}.glb"
    if os.path.exists(dst):
        print("skip", mid, flush=True); continue
    png = f"{OUT}/{mid}-front.png"
    im = Image.open(f"{GAME}/public/field/monsters/{mid}-front.webp").convert("RGBA")
    W, H = im.size; S = int(max(W, H) * 1.15)
    sq = Image.new("RGBA", (S, S), (0, 0, 0, 0)); sq.paste(im, ((S - W) // 2, (S - H) // 2)); sq.save(png)
    img = prepare_image(png, bg_color=np.array([1.0, 1.0, 1.0]), rmbg_net=None)
    with torch.no_grad():
        o = pipe(image=img, generator=torch.Generator(device="cuda").manual_seed(42),
                 num_inference_steps=50, guidance_scale=7.0, use_flash_decoder=False).samples[0]
    mesh = trimesh.Trimesh(o[0].astype(np.float32), np.ascontiguousarray(o[1]))
    mesh = simplify_mesh(mesh, 14000)
    # 제일 큰 덩어리만 (떠다니는 부스러기 버림)
    parts = mesh.split(only_watertight=False)
    if len(parts) > 1:
        mesh = max(parts, key=lambda p: len(p.faces))
    v = mesh.vertices
    lo, hi = v.min(0), v.max(0)
    v = v - np.array([(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2])
    v = v / (hi[1] - lo[1])
    mesh.vertices = v
    mesh.export(dst)
    mesh.export(f"{OUT}/{mid}.glb")
    print("done", mid, mesh.faces.shape, round(torch.cuda.max_memory_allocated() / 1e9, 2), "GB", flush=True)
    torch.cuda.empty_cache()
