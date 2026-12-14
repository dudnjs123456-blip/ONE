import * as THREE from 'three';

/**
 * 환영 소녀 (공 W 로 흘린 자리에 서리가 남긴다): 캐릭터 모델의 재질을 연보랏빛 반투명 그림자로 바꿔 끼운다.
 * 원래 무늬(얼굴 · 옷)는 흐릿하게 남아서 "그 아이"로 보인다. 외곽선은 감춘다.
 * 옷은 모델보다 늦게 붙을 수 있어서, 보이는 동안 프레임마다 불러도 되게 이미 바꾼 것은 건너뛴다.
 */
const ILLUSION_COLOR = 0xc9a4ff;

type ToonLike = THREE.Material & { map?: THREE.Texture | null; isOutline?: boolean };

export class Illusion {
  private made = new Map<THREE.Material, THREE.MeshBasicMaterial>();
  private ghosts = new Set<THREE.Material>();
  private originals = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();

  /** 아직 바뀌지 않은 재질을 환영으로 바꾸고, 전체 진하기를 맞춘다 */
  apply(root: THREE.Object3D, opacity: number) {
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const now = mesh.material;
      if (Array.isArray(now) ? now.every((m) => this.ghosts.has(m)) : this.ghosts.has(now)) return;
      this.originals.set(mesh, now);
      mesh.castShadow = false;
      mesh.material = Array.isArray(now) ? now.map((m) => this.ghostOf(m, mesh)) : this.ghostOf(now, mesh);
    });
    for (const g of this.made.values()) g.opacity = opacity;
  }

  private ghostOf(m: THREE.Material, mesh: THREE.Mesh): THREE.Material {
    if (this.ghosts.has(m)) return m;
    let g = this.made.get(m);
    if (!g) {
      const src = m as ToonLike;
      g = new THREE.MeshBasicMaterial({ map: src.map ?? null, color: ILLUSION_COLOR, transparent: true, side: src.side, alphaTest: src.alphaTest });
      g.visible = src.visible && !src.isOutline && !mesh.userData.isOutline;
      this.made.set(m, g);
      this.ghosts.add(g);
    }
    return g;
  }

  /** 원래 재질을 돌려 끼우고 (모델이 스스로 치우게) 환영 재질만 지운다 */
  dispose() {
    for (const [mesh, m] of this.originals) mesh.material = m;
    this.originals.clear();
    for (const g of this.made.values()) g.dispose();
    this.made.clear();
    this.ghosts.clear();
  }
}
