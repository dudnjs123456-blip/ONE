# 그림판을 입체로: 오려 낸 그림(투명 배경) → 높이 지도(몸이 가운데로 불룩) + 표면 지도(노멀)
# 서리 8방향 그림 · 프롤로그 그림자 짐승에 쓴 방식 그대로. 게임 안 그림판은 이 두 지도로 판을 실제로 부풀리고
# 해 · 하늘빛을 받아 납작한 2D 판처럼 보이지 않는다.
#
#   D:/ai/sd-scripts/venv/Scripts/python.exe scripts/relief-maps.py public/field/monsters/goblin.webp [...]
#   → goblin-height.webp · goblin-normal.webp (같은 폴더)
import sys
import numpy as np
from PIL import Image, ImageFilter


def blur(arr, r):
    return np.asarray(Image.fromarray((np.clip(arr, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r))).astype(np.float32) / 255


def relief(path):
    im = Image.open(path).convert('RGBA')
    w, h = im.size
    a = np.asarray(im).astype(np.float32) / 255
    mask = a[..., 3]
    inside = mask > 0.5
    # 큰 덩어리 둥글림 + 중간(팔·머리) + 작은(손·무기) 둥글림을 섞는다 → 거리 변환 비슷한 돔
    big = blur(mask, w * 0.16)
    mid = blur(mask, w * 0.06)
    sm = blur(mask, w * 0.02)
    dome = 0.5 * big + 0.35 * mid + 0.15 * sm
    dome = np.clip(dome / max(1e-3, dome[inside].max()), 0, 1)
    # 선(어두운 곳)은 살짝 들어가게: 옷 주름 · 근육 · 경계가 입체로 보인다
    lum = 0.299 * a[..., 0] + 0.587 * a[..., 1] + 0.114 * a[..., 2]
    lumb = blur(lum, 1.2)
    detail = (lumb - lumb[inside].mean()) * 0.12
    # 윤곽 밖까지 높이를 부드럽게 이어 둔다 (뚝 떨어지면 비스듬한 카메라에서 가장자리가 늘어나 들쭉날쭉)
    hgt = blur(np.clip(dome + detail * mask, 0, 1), 2.0)
    base = path.rsplit('.', 1)[0]
    Image.fromarray((hgt * 255).astype(np.uint8)).save(f'{base}-height.webp', quality=90)
    # 노멀: 높이 기울기 (판 두께 비율을 감안한 세기)
    gy, gx = np.gradient(hgt)
    s = 3.0
    nx, ny, nz = -gx * s * w / 40, gy * s * w / 40, np.ones_like(hgt)
    n = np.sqrt(nx ** 2 + ny ** 2 + nz ** 2)
    nm = np.stack([nx / n, ny / n, nz / n], -1) * 0.5 + 0.5
    Image.fromarray((nm * 255).astype(np.uint8)).save(f'{base}-normal.webp', quality=92)
    print(path, '→ height · normal')


for p in sys.argv[1:]:
    relief(p)
