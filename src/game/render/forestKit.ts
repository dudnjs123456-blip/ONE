import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * 프롤로그 숲과 차원 사냥터가 같이 쓰는 숲 그림 도구 (Firefly 로 그린 나무·덤불 그림, public/prologue).
 */

/** 바람에 흔들리는 시간 (숲 판들이 같이 쓴다) */
export const WIND = { value: 0 };

/** 위치 · 표면 방향 · 그림 좌표 · 흔들림(세기, 박자)을 쌓아 한 덩어리 모양을 만든다 */
export class MeshBuilder {
  private pos: number[] = [];
  private nrm: number[] = [];
  private uv: number[] = [];
  private sway: number[] = [];
  private idx: number[] = [];
  count = 0;
  vert(p: THREE.Vector3, n: THREE.Vector3, u: number, v: number, sway: number, phase: number) {
    this.pos.push(p.x, p.y, p.z);
    this.nrm.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.sway.push(sway, phase);
    return this.count++;
  }
  quad(a: number, b: number, c: number, d: number) {
    this.idx.push(a, b, c, a, c, d);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aSway', new THREE.Float32BufferAttribute(this.sway, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/**
 * 숲의 그림판 재질 (나무 가지 · 줄기 · 덤불 · 풀): 달빛 · 하늘빛을 받는 입체 재질.
 * 그림에 칠해진 색은 조금 스스로 빛나게 남기고(어두워도 붓질이 읽히게), 표면 방향은 판의 앞뒤와 상관없이
 * 미리 굽혀 둔 둥근 방향을 그대로 쓴다 (뒷면이라고 뒤집지 않아야 덩어리 전체가 한 빛을 받는다). 바람에 끝이 흔들린다.
 */
export function litCardMaterial(tex: THREE.Texture, tint: number, selfLight: number, cutout: boolean) {
  const m = new THREE.MeshLambertMaterial({
    map: tex,
    color: tint,
    emissive: 0xffffff,
    emissiveMap: tex,
    emissiveIntensity: selfLight,
    alphaTest: cutout ? 0.45 : 0,
    side: THREE.DoubleSide,
  });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uWind = WIND;
    sh.vertexShader = 'uniform float uWind;\nattribute vec2 aSway;\n' + sh.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      transformed.x += sin(uWind * 0.9 + aSway.y) * 0.09 * aSway.x;
      transformed.z += cos(uWind * 0.7 + aSway.y * 1.3) * 0.06 * aSway.x;`,
    );
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''),
    ).replace(
      '#include <clipping_planes_fragment>',
      // 카메라 바로 앞(3m 안)의 가지 · 덤불은 촘촘한 점으로 솎아 비치게 (카메라가 숲을 지나갈 때 화면을 가리지 않게)
      `#include <clipping_planes_fragment>
      float camNear = smoothstep(1.0, 3.2, length(vViewPosition));
      if (camNear < 1.0 && fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453) > camNear) discard;`,
    );
  };
  m.customProgramCacheKey = () => 'forest-lit-card';
  return m;
}

/** 그림 모양대로 그림자를 드리우는 깊이 재질 (투명한 곳은 그림자도 없다) */
export function cardDepthMaterial(tex: THREE.Texture) {
  return new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: tex, alphaTest: 0.5 });
}


/** 숲 나무 그림 (cu = 그림 속 줄기 가운데(가로 0~1), trunk = 줄기 반지름 / 나무 높이, fins = 가지 판 수) */
export const FOREST_TREES = [
  { url: '/prologue/trees/tree-1.webp', aspect: 441 / 1024, cu: 0.493, trunk: 0.022, fins: 8 },
  { url: '/prologue/trees/tree-2.webp', aspect: 382 / 1024, cu: 0.531, trunk: 0.02, fins: 8 },
  { url: '/prologue/trees/tree-3.webp', aspect: 266 / 1024, cu: 0.505, trunk: 0.016, fins: 6 },
  { url: '/prologue/trees/tree-4.webp', aspect: 440 / 1024, cu: 0.494, trunk: 0.021, fins: 8 },
  { url: '/prologue/trees/tree-5.webp', aspect: 342 / 1024, cu: 0.51, trunk: 0, fins: 6 },
] as const;

/** 숲 바닥 그림 (이름 → 가로/세로) */
export const FOREST_PROPS: Record<string, number> = {
  'bush-1': 512 / 384,
  'bush-2': 512 / 376,
  'bush-3': 512 / 414,
  'bush-4': 512 / 440,
  'fern-1': 512 / 389,
  'fern-2': 512 / 396,
  'grass-1': 512 / 394,
  'grass-2': 508 / 448,
  mush: 328 / 225,
};

/** 다른 곳 그림을 포기 그림판으로 쓸 때 (이름 → 주소 · 가로/세로). 예: 강변 갈대 */
export const EXTRA_CARDS: Record<string, { url: string; aspect: number }> = {};

export interface TreeSpot {
  /** FOREST_TREES 순번 */
  kind: number;
  x: number;
  z: number;
  h: number;
}

const up = new THREE.Vector3(0, 1, 0);

/**
 * 입체 나무: 그림을 줄기 축에서 반으로 갈라 그 반쪽 판(가지)을 줄기 둘레에 별 모양으로 꽂고, 진짜 원기둥 줄기를 세운다.
 * 판이 땅에 박혀 있어 쿼터뷰에서도 부피가 보이고, 바람에 끝이 흔들린다. 그림마다 한 덩어리로 합쳐 그린다
 */
export function finTrees(s: THREE.Object3D, spots: TreeSpot[], rng: () => number, tint = 0xc8d6e2, selfLight = 0.32) {
  FOREST_TREES.forEach((t, i) => {
    const mine = spots.filter((p) => p.kind === i);
    if (!mine.length) return;
    const tex = new THREE.TextureLoader().load(t.url);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const fin = new MeshBuilder();
    const bark = new MeshBuilder();
    for (const tr of mine) {
      const y0 = -tr.h * 0.015;
      const base = new THREE.Vector3(tr.x, y0, tr.z);
      const yaw0 = rng() * Math.PI * 2;
      const ph = rng() * 6.28;
      for (let f = 0; f < t.fins; f++) {
        const a = yaw0 + (f / t.fins) * Math.PI * 2 + (rng() - 0.5) * 0.35;
        const right = f % 2 === 1;
        const uIn = t.cu;
        const uOut = right ? 1 : 0;
        const hk = tr.h * (0.94 + rng() * 0.08);
        const wk = hk * t.aspect * Math.abs(uOut - uIn) * (0.9 + rng() * 0.2);
        const d = new THREE.Vector3(Math.sin(a), 0, Math.cos(a));
        const droop = 0.04 * hk;
        const nrm = d.clone().multiplyScalar(0.8).addScaledVector(up, 0.55).normalize();
        const rows = 5;
        const cols = 2;
        const start = fin.count;
        for (let r = 0; r <= rows; r++)
          for (let c = 0; c <= cols; c++) {
            const fu = c / cols;
            const fv = r / rows;
            const p = base.clone().addScaledVector(d, fu * wk + tr.h * t.trunk * 0.2).add(new THREE.Vector3(0, fv * hk - fu * droop * (1 - fv * 0.5), 0));
            const nn = nrm.clone().lerp(d, 0.4 - fu * 0.4).normalize();
            fin.vert(p, nn, uIn + (uOut - uIn) * fu, fv, fv * fv * (0.25 + fu * 0.75), ph + a * 0.3);
          }
        for (let r = 0; r < rows; r++)
          for (let c = 0; c < cols; c++) {
            const k = start + r * (cols + 1) + c;
            fin.quad(k, k + 1, k + cols + 2, k + cols + 1);
          }
      }
      if (t.trunk > 0) {
        const R = tr.h * t.trunk;
        const seg = 8;
        const hs = 4;
        const start = bark.count;
        const tw = 0.05;
        for (let r = 0; r <= hs; r++) {
          const fv = r / hs;
          const rad = R * (1 - fv * 0.7) * (r === 0 ? 1.6 : 1);
          for (let c = 0; c <= seg; c++) {
            const a = (c / seg) * Math.PI * 2 + yaw0;
            const nx = Math.sin(a);
            const nz = Math.cos(a);
            bark.vert(new THREE.Vector3(tr.x + nx * rad, y0 + fv * tr.h * 0.8 - (r === 0 ? 0.15 : 0), tr.z + nz * rad), new THREE.Vector3(nx, 0.15, nz).normalize(), t.cu - tw + (c % 2 === 0 ? 0 : tw * 2), 0.05 + fv * 0.08, 0, 0);
          }
        }
        for (let r = 0; r < hs; r++)
          for (let c = 0; c < seg; c++) {
            const k = start + r * (seg + 1) + c;
            bark.quad(k, k + seg + 1, k + seg + 2, k + 1);
          }
      }
    }
    const finMesh = new THREE.Mesh(fin.build(), litCardMaterial(tex, tint, selfLight, true));
    finMesh.castShadow = true;
    finMesh.receiveShadow = true;
    finMesh.customDepthMaterial = cardDepthMaterial(tex);
    s.add(finMesh);
    if (bark.count) {
      const barkMesh = new THREE.Mesh(bark.build(), litCardMaterial(tex, 0xb8c6d2, 0.3, false));
      barkMesh.castShadow = true;
      barkMesh.receiveShadow = true;
      s.add(barkMesh);
    }
  });
}

export interface CardSpot {
  /** FOREST_PROPS 이름 */
  name: string;
  x: number;
  z: number;
  h: number;
  /** 엇갈려 세울 판 수 (기본 3) */
  planes?: number;
}

/** 덤불 · 고사리 · 풀포기 · 버섯: 그림판을 엇갈려 세운 입체 포기 (그림마다 한 덩어리). 버섯은 스스로 빛난다 */
export function cardClumps(s: THREE.Object3D, spots: CardSpot[], rng: () => number) {
  const byName = new Map<string, CardSpot[]>();
  for (const c of spots) {
    if (!byName.has(c.name)) byName.set(c.name, []);
    byName.get(c.name)!.push(c);
  }
  for (const [name, list] of byName) {
    const extra = EXTRA_CARDS[name];
    const aspect = extra?.aspect ?? FOREST_PROPS[name];
    const tex = new THREE.TextureLoader().load(extra?.url ?? `/prologue/props/${name}.webp`);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const mb = new MeshBuilder();
    for (const it of list) {
      const planes = it.planes ?? 3;
      const w = it.h * aspect;
      const a0 = rng() * Math.PI;
      const ph = rng() * 6.28;
      const y = -it.h * 0.04;
      for (let p = 0; p < planes; p++) {
        const a = a0 + (p / planes) * Math.PI + (rng() - 0.5) * 0.3;
        const rx = new THREE.Vector3(Math.cos(a), 0, -Math.sin(a));
        const flip = rng() < 0.5 ? -1 : 1;
        const k = mb.count;
        for (let r = 0; r <= 1; r++)
          for (let c = 0; c <= 2; c++) {
            const fu = c / 2;
            const p3 = new THREE.Vector3(it.x, y, it.z).addScaledVector(rx, (fu - 0.5) * w * flip).add(new THREE.Vector3(0, r * it.h, 0));
            const nn = rx.clone().multiplyScalar((fu - 0.5) * flip * 1.2).addScaledVector(up, 0.5).normalize();
            mb.vert(p3, nn, fu, r, r * 0.35, ph);
          }
        mb.quad(k, k + 1, k + 4, k + 3);
        mb.quad(k + 1, k + 2, k + 5, k + 4);
      }
    }
    const glow = name === 'mush';
    const m = new THREE.Mesh(mb.build(), litCardMaterial(tex, glow ? 0x404040 : 0xa4b0bc, glow ? 0.7 : 0.24, true));
    m.receiveShadow = !glow;
    m.castShadow = name.startsWith('bush') || name.startsWith('fern');
    m.customDepthMaterial = cardDepthMaterial(tex);
    // 키 큰 갈대 같은 다른 곳 그림은 눈을 살짝만 (기본값이면 하얗게 덮인다)
    if (extra) (m.material as THREE.Material).userData.snow = 0.3;
    s.add(m);
  }
}

/** 울퉁불퉁하게 일그러뜨린 진짜 바위 덩어리 (위쪽엔 이끼, 옆과 아래는 젖은 돌). 한 덩어리로 합쳐 그린다 */
export function lumpRocks(s: THREE.Object3D, rocks: { x: number; z: number; r: number; moss: number }[], rng: () => number) {
  if (!rocks.length) return;
  const v = new THREE.Vector3();
  const geos: THREE.BufferGeometry[] = [];
  const stone = new THREE.Color(0x3a4146);
  const stoneDark = new THREE.Color(0x1e2328);
  const mossC = new THREE.Color(0x2f5044);
  for (const rk of rocks) {
    const g = new THREE.IcosahedronGeometry(1, rk.r > 0.25 ? 2 : 1);
    const pp = g.attributes.position as THREE.BufferAttribute;
    const sx = 1 + rng() * 0.5;
    const sz = 0.8 + rng() * 0.4;
    const sy = 0.55 + rng() * 0.25;
    const s1 = rng() * 10;
    const s2 = rng() * 10;
    for (let k = 0; k < pp.count; k++) {
      v.fromBufferAttribute(pp, k);
      const n = 1 + Math.sin(v.x * 2.3 + s1) * Math.sin(v.y * 2.9 + s2) * 0.18 + Math.sin(v.z * 4.1 + v.x * 3.3 + s2) * 0.08;
      v.multiplyScalar(n);
      if (v.y < -0.2) v.y = -0.2 + (v.y + 0.2) * 0.3;
      pp.setXYZ(k, v.x * sx * rk.r, v.y * sy * rk.r, v.z * sz * rk.r);
    }
    g.rotateY(rng() * 6.28);
    g.translate(rk.x, rk.r * sy * 0.12, rk.z);
    g.computeVertexNormals();
    const nn = g.attributes.normal as THREE.BufferAttribute;
    const cols = new Float32Array(pp.count * 3);
    for (let k = 0; k < pp.count; k++) {
      const ny = nn.getY(k);
      const cc = new THREE.Color().copy(stoneDark).lerp(stone, 0.5 + ny * 0.5);
      cc.lerp(mossC, Math.max(0, Math.min(1, (ny - 0.35) * 2.2)) * rk.moss);
      cc.toArray(cols, k * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    geos.push(g.toNonIndexed());
    g.dispose();
  }
  const merged = mergeGeometries(geos);
  geos.forEach((g) => g.dispose());
  const m = new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 }));
  m.castShadow = true;
  m.receiveShadow = true;
  s.add(m);
}
