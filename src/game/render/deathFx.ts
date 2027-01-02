import * as THREE from 'three';

/**
 * 몬스터 쓰러짐 연출 (2027-01-02 사용자 의견: 그냥 눕기만 해서 2D 같다 → 다채롭게).
 * - 흙먼지: 몸이 바닥에 닿는 순간 발밑에서 사방으로 퍼지는 뽀얀 먼지 (눈밭이라 밝은 회색)
 * - 빛 알갱이: 시체가 사라질 때 몸에서 빛 알갱이가 소용돌이치며 떠오른다 (차원 속 존재가 흩어진다)
 * 몬스터 root 에 붙어 함께 움직이고, 몬스터가 지워질 때 함께 지워진다.
 */

let puffTex: THREE.Texture | null = null;
function puff(): THREE.Texture {
  if (puffTex) return puffTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.45, 'rgba(255,255,255,0.55)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  puffTex = new THREE.CanvasTexture(c);
  return puffTex;
}

interface Dust {
  s: THREE.Sprite;
  vx: number;
  vz: number;
  life: number;
  size: number;
}

const MOTES = 26;

export class DeathFx {
  readonly root = new THREE.Group();
  private dust: Dust[] = [];
  private motes: THREE.Points | null = null;
  private moteSeed: { a: number; r: number; v: number; y0: number; spin: number }[] = [];
  private moteT = 0;

  /** 바닥에 닿았다: 먼지 (big = 날아가 떨어진 큰 착지) */
  land(x: number, z: number, big: boolean) {
    const n = big ? 12 : 8;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.4;
      const sp = (big ? 0.05 : 0.035) * (0.6 + Math.random() * 0.7);
      const mat = new THREE.SpriteMaterial({ map: puff(), color: 0xaab6c8, transparent: true, opacity: 0, depthWrite: false });
      const s = new THREE.Sprite(mat);
      s.position.set(x + Math.cos(a) * 0.25, 0.15, z + Math.sin(a) * 0.25);
      this.root.add(s);
      this.dust.push({ s, vx: Math.cos(a) * sp, vz: Math.sin(a) * sp, life: 0, size: (big ? 0.7 : 0.5) * (0.7 + Math.random() * 0.6) });
    }
  }

  /** 사라지기 시작: 빛 알갱이 (height = 몸 높이, color = 근처 빛깔) */
  dissolve(height: number, color = 0x9fe9ff) {
    if (this.motes) return;
    const pos = new Float32Array(MOTES * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    for (let i = 0; i < MOTES; i++)
      this.moteSeed.push({ a: Math.random() * Math.PI * 2, r: 0.15 + Math.random() * 0.45, v: 0.012 + Math.random() * 0.02, y0: Math.random() * height * 0.5, spin: (Math.random() < 0.5 ? -1 : 1) * (0.03 + Math.random() * 0.04) });
    const mat = new THREE.PointsMaterial({ map: puff(), color, size: 0.16, sizeAttenuation: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    this.motes = new THREE.Points(geo, mat);
    this.motes.frustumCulled = false;
    this.root.add(this.motes);
    this.moteT = 0;
  }

  update(steps: number, cx: number, cz: number) {
    this.dust = this.dust.filter((d) => {
      d.life += steps;
      const t = d.life / 34;
      d.s.position.x += d.vx * steps;
      d.s.position.z += d.vz * steps;
      d.s.position.y += 0.004 * steps;
      d.vx *= Math.pow(0.93, steps);
      d.vz *= Math.pow(0.93, steps);
      d.s.scale.setScalar(d.size * (0.5 + t * 1.3));
      d.s.material.opacity = t < 0.15 ? (t / 0.15) * 0.7 : 0.7 * (1 - (t - 0.15) / 0.85);
      if (t < 1) return true;
      this.root.remove(d.s);
      d.s.material.dispose();
      return false;
    });
    if (this.motes) {
      this.moteT += steps;
      const arr = this.motes.geometry.attributes.position.array as Float32Array;
      for (let i = 0; i < MOTES; i++) {
        const m = this.moteSeed[i];
        const a = m.a + m.spin * this.moteT;
        const r = m.r * (1 + this.moteT * 0.012);
        arr[i * 3] = cx + Math.cos(a) * r;
        arr[i * 3 + 1] = m.y0 + m.v * this.moteT;
        arr[i * 3 + 2] = cz + Math.sin(a) * r;
      }
      this.motes.geometry.attributes.position.needsUpdate = true;
      const mat = this.motes.material as THREE.PointsMaterial;
      const t = this.moteT / 40;
      mat.opacity = t < 0.2 ? t / 0.2 : Math.max(0, 1 - (t - 0.2) / 1.2);
    }
  }

  dispose() {
    for (const d of this.dust) d.s.material.dispose();
    this.dust = [];
    if (this.motes) {
      this.motes.geometry.dispose();
      (this.motes.material as THREE.Material).dispose();
    }
  }
}
