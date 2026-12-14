import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Fighter } from '../core/fighter';

/**
 * 차원의 겨울: 사냥터 · 외곽 길 · 경계 마을이 눈에 덮인다.
 * 그림이나 모양을 새로 만들지 않고, 이미 있는 재질에 "위를 보는 면에 눈이 쌓인다"는 조각을 끼운다
 * → 지붕 · 성벽 위 · 바위 · 울타리 · 나뭇가지 모두 같은 눈을 쓴다.
 * 눈 색은 화풍 기준(docs/art/style-bible.md)대로 달밤의 푸른 은빛 — 새하얗게 쨍하지 않게.
 */

const WINTER_MONTHS = [11, 0, 1]; // 12 · 1 · 2월

/** 지금 겨울인가 (실제 한국 날짜). 시험용으로 주소 뒤에 ?snow=1 / ?snow=0 을 붙이면 고정 */
export function isWinter(now = Date.now()): boolean {
  if (typeof window !== 'undefined') {
    const q = new URLSearchParams(window.location.search).get('snow');
    if (q !== null) return q !== '0';
  }
  return WINTER_MONTHS.includes(new Date(now + 9 * 3600_000).getUTCMonth());
}

/** 눈 덮인 때의 하늘 · 안개 색 (달빛이 눈에 되비쳐 조금 밝다) */
export const WINTER_SKY = 0x2a3c54;

const SNOW_GLSL = /* glsl */ `
  varying vec3 vSnowPos;
  uniform float uSnowAmt;
  float snHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float snNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(snHash(i), snHash(i + vec2(1, 0)), u.x), mix(snHash(i + vec2(0, 1)), snHash(i + vec2(1, 1)), u.x), u.y);
  }
  float snFbm(vec2 p) { return snNoise(p) * 0.55 + snNoise(p * 2.3 + 7.1) * 0.3 + snNoise(p * 5.1 + 3.7) * 0.15; }
`;

/** solid = 입체 (위를 보는 면) · card = 나무 · 덤불 그림판 (그림의 밝은 붓질과 가지 끝) */
type SnowMode = 'solid' | 'card';

function addSnow(m: THREE.Material, mode: SnowMode, amount: number) {
  if (m.userData.snowy) return;
  m.userData.snowy = true;
  const prev = m.onBeforeCompile;
  const prevKey = m.customProgramCacheKey.call(m);
  const uSnowAmt = { value: amount };
  m.onBeforeCompile = (sh, renderer) => {
    prev.call(m, sh, renderer);
    sh.uniforms.uSnowAmt = uSnowAmt;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSnowPos;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 snowW = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          snowW = instanceMatrix * snowW;
        #endif
        vSnowPos = (modelMatrix * snowW).xyz;`,
      );
    const mask =
      mode === 'solid'
        ? `float snUp = inverseTransformDirection(normal, viewMatrix).y;
           float snMask = smoothstep(0.32, 0.68, snUp + (snN - 0.5) * 0.35) * smoothstep(0.86 - uSnowAmt, 1.06 - uSnowAmt, snN * 0.5 + 0.35);`
        : `float snLum = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
           float snMask = smoothstep(0.018, 0.085, snLum + (snN - 0.5) * 0.07) * uSnowAmt;`;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + SNOW_GLSL)
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        float snN = snFbm(vSnowPos.xz * ${mode === 'card' ? '1.7' : '0.55'} + vSnowPos.y * ${mode === 'card' ? '1.3' : '0.0'});
        ${mask}
        // 바람에 쓸린 결: 넓은 얼룩으로 살짝 푸른 그늘
        vec3 snCol = mix(vec3(0.27, 0.36, 0.5), vec3(0.5, 0.59, 0.72), snFbm(vSnowPos.xz * 0.23 + 4.0) * 0.7 + snNoise(vSnowPos.xz * 6.0) * 0.3);
        diffuseColor.rgb = mix(diffuseColor.rgb, snCol, snMask);`,
      )
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= 1.0 - snMask * 0.6;');
  };
  m.customProgramCacheKey = () => `${prevKey}|snow-${mode}`;
  m.needsUpdate = true;
}

/**
 * 이 장면의 움직이지 않는 것들을 눈으로 덮는다 (만든 직후 한 번).
 * 스스로 빛나는 것(등불 · 룬 · 창불)과 글자 · 빛무리는 건드리지 않는다.
 * 재질의 userData.snow = 쌓이는 정도 (0 = 안 쌓임 · 1 = 기본 · 밟는 길은 적게), 물건의 userData.summer = 겨울엔 감춘다
 */
export function coverWithSnow(roots: THREE.Object3D[]) {
  for (const root of roots)
    root.traverse((o) => {
      if (o.userData.summer) o.visible = false;
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        const std = m as THREE.MeshStandardMaterial;
        if (!std.isMeshStandardMaterial && !(m as THREE.MeshLambertMaterial).isMeshLambertMaterial) continue;
        const glow = std.emissiveMap ? 0 : Math.max(std.emissive.r, std.emissive.g, std.emissive.b) * std.emissiveIntensity;
        if (glow > 0.2) continue;
        const amt = (m.userData.snow as number | undefined) ?? 1;
        if (amt <= 0) continue;
        const card = m.alphaTest > 0 && !!std.map && m.side === THREE.DoubleSide;
        addSnow(m, card ? 'card' : 'solid', card ? amt * 0.85 : amt);
      }
    });
}

/** 둔덕: 나무 밑 · 담장 아래 · 울타리 곁에 쌓인 눈 더미. 납작해서 밟고 지나간다. 가장자리는 투명하게 녹아들어 둘레 눈과 이어진다 */
export function snowMounds(s: THREE.Object3D, spots: { x: number; z: number; r: number }[], rng: () => number) {
  if (!spots.length) return;
  const RINGS = 7;
  const SEG = 18;
  const geos = spots.map((p) => {
    // 가운데가 봉긋하고 가장자리는 땅과 나란히 눕는 종 모양
    const g = new THREE.RingGeometry(0.001, 1, SEG, RINGS);
    g.rotateX(-Math.PI / 2);
    const pos = g.attributes.position as THREE.BufferAttribute;
    const col = new Float32Array(pos.count * 4);
    const h = Math.min(0.3, p.r * 0.32);
    for (let k = 0; k < pos.count; k++) {
      const d = Math.min(1, Math.hypot(pos.getX(k), pos.getZ(k)));
      const bell = (1 - d * d) ** 2;
      pos.setY(k, bell * h);
      col.set([1, 1, 1, Math.min(1, bell * 3)], k * 4);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 4));
    g.scale(p.r * (1 + rng() * 0.6), 1, p.r);
    g.rotateY(rng() * 6.28);
    g.translate(p.x, 0.013, p.z);
    g.computeVertexNormals();
    return g;
  });
  const merged = mergeGeometries(geos);
  geos.forEach((g) => g.dispose());
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, depthWrite: false, roughness: 1 });
  addSnow(mat, 'solid', 1.2);
  const m = new THREE.Mesh(merged, mat);
  m.receiveShadow = true;
  s.add(m);
}

const PRINTS = 260;
/** 발자국이 눈에 덮여 사라지는 시간 (초) */
const PRINT_LIFE = 14;
const STRIDE = 0.42;

/** 눈 위 발자국: 걷는 사람 · 몬스터 뒤로 좌우 번갈아 남았다가, 내리는 눈에 천천히 덮인다 */
export class Footprints {
  readonly mesh: THREE.InstancedMesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;
  private at: { x: number; z: number; a: number; born: number }[] = [];
  private next = 0;
  private last = new WeakMap<Fighter, { x: number; z: number; side: number }>();
  private mtx = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private p = new THREE.Vector3();
  private sc = new THREE.Vector3();

  constructor() {
    const g = new THREE.CircleGeometry(1, 10);
    g.rotateX(-Math.PI / 2);
    this.mesh = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ color: 0x24344a, transparent: true, opacity: 0.42, depthWrite: false }), PRINTS);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
  }

  update(walkers: Fighter[], sec: number, allowed: (x: number, z: number) => boolean) {
    for (const f of walkers) {
      const l = this.last.get(f);
      if (!l) {
        this.last.set(f, { x: f.x, z: f.z, side: 1 });
        continue;
      }
      const dx = f.x - l.x;
      const dz = f.z - l.z;
      const d = Math.hypot(dx, dz);
      if (d < STRIDE) continue;
      l.x = f.x;
      l.z = f.z;
      // 순간이동 · 공중이면 자국이 없다
      if (d > 1.2 || f.y > 0.05 || !allowed(f.x, f.z)) continue;
      l.side *= -1;
      const a = Math.atan2(dx, dz);
      this.at[this.next] = { x: f.x + Math.cos(a) * 0.09 * l.side, z: f.z - Math.sin(a) * 0.09 * l.side, a, born: sec };
      this.next = (this.next + 1) % PRINTS;
    }
    this.at.forEach((s, i) => {
      const k = Math.max(0, 1 - (sec - s.born) / PRINT_LIFE);
      const size = Math.sqrt(k);
      this.mtx.compose(this.p.set(s.x, 0.022, s.z), this.q.setFromEuler(this.e.set(0, s.a, 0)), this.sc.set(0.055 * size, 1, 0.12 * size));
      this.mesh.setMatrixAt(i, this.mtx);
    });
    this.mesh.count = this.at.length;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
