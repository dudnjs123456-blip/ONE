import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MarchingCubes } from 'three/examples/jsm/objects/MarchingCubes.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { smooth, type FrameClock } from './clock';

/**
 * 정령 파트너 "서리" (작은은빛소녀의 구미호) — 3D 몸 + 직접 만든 뼈대.
 *
 * 몸: 5방향 설정화(Downloads/seori/seori-70-sheet.png)의 앞대각 그림을 TripoSG(MIT, 로컬 PC)로 3D 로 만든 메시
 *   (public/models/seori/seori-body.glb, 바닥 y 0 · 키 1 · 앞 = +z 로 맞춰 둠).
 * 색: 메시에 따로 칠하지 않고, 같은 시트의 5방향 그림(view-*.webp)을 8방향에서 몸에 비춰 입힌다(투영).
 *   표면이 어느 쪽을 보느냐에 따라 그 방향 그림을 많이 섞는다 → 손그림 선·눈·무늬가 그대로 몸에 올라간다.
 *   옆·대각 그림은 왼쪽을 보는 그림이라 반대쪽은 좌우를 뒤집어 쓴다.
 * 뼈대: 골반 · 척추 · 가슴 · 목 · 머리 · 귀 · 다리 마디(앞 3 · 뒤 4). 무게는 가까운 뼈 선분일수록 크게.
 * 음영: 마을 캐릭터처럼 툰 3단 + 연보라 외곽선(뒤집어 키운 껍질). 꼬리는 매끈한 붓 모양 메시(단계별 1·3·5·7·9).
 * 투영 위치는 뼈가 움직이기 전(쉬는 자세) 좌표로 계산하므로 걸어도 무늬가 몸에 붙어 다닌다.
 */

/** 단계 1~5: 꼬리 수, 키(귀 끝까지, 월드 단위 · 플레이어 ≈ 2.0) */
const STAGES = [
  { tails: 1, height: 0.62 },
  { tails: 3, height: 0.78 },
  { tails: 5, height: 0.98 },
  { tails: 7, height: 1.18 },
  { tails: 9, height: 1.4 },
];

const WHITE = 0xfbfaff;
const BLUSH = 0xf3bfd9;
const LINE = 0x5d4c82;
/** 외곽선 두께 (몸 키 1 기준) */
const OUTLINE = 0.0065;
const BASE = '/models/seori/';

type V3 = THREE.Vector3;
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

// ───────────────────────── 그림 투영 ─────────────────────────

type ViewName = 'front' | 'front34' | 'side' | 'back34' | 'back';
const VIEW_NAMES: ViewName[] = ['front', 'front34', 'side', 'back34', 'back'];
/**
 * 8방향 투영: 그림 번호, 맞춘 값 이름(proj.json), 좌우 뒤집기.
 * proj.json 은 스크래치 register_views.py 가 3D 몸 실루엣과 그림 윤곽이 가장 잘 겹치는 각도(yaw)와
 * 화면 가로·세로 범위(box)를 찾아 적은 것 (그림이 정확히 45° 단위로 그려지지 않아서 필요).
 */
const PROJ: { tex: number; key: string; mirror: boolean }[] = [
  { tex: 0, key: 'front', mirror: false },
  { tex: 1, key: 'front34', mirror: false },
  { tex: 2, key: 'side', mirror: false },
  { tex: 3, key: 'back34', mirror: false },
  { tex: 4, key: 'back', mirror: false },
  { tex: 3, key: 'back34m', mirror: true },
  { tex: 2, key: 'sidem', mirror: true },
  { tex: 1, key: 'front34m', mirror: true },
];
type ProjFit = Record<string, { yaw: number; box: [number, number, number, number] }>;

const f = (x: number) => (Number.isInteger(x) ? x.toFixed(1) : x.toFixed(5));

/** 방향마다: u = (p·r - lo) / (hi - lo), v = (y - ylo) / (yhi - ylo), r = up × d. 표면이 d 를 볼수록 그 그림을 크게 섞는다 */
function projectionGlsl(fit: ProjFit) {
  const up = v(0, 1, 0);
  let body = '';
  for (const pr of PROJ) {
    const { yaw, box } = fit[pr.key];
    const a = THREE.MathUtils.degToRad(yaw);
    const d = v(Math.sin(a), 0, Math.cos(a));
    const r = up.clone().cross(d).normalize();
    const [lo, hi, ylo, yhi] = box;
    body += `
  {
    float u = (dot(q, vec3(${f(r.x)}, ${f(r.y)}, ${f(r.z)})) - ${f(lo)}) / ${f(hi - lo)};
    ${pr.mirror ? 'u = 1.0 - u;' : ''}
    vec2 st = vec2(u, (q.y - ${f(ylo)}) / ${f(yhi - ylo)});
    float w = pow(max(dot(nn, vec3(${f(d.x)}, ${f(d.y)}, ${f(d.z)})), 0.0), 10.0);
    vec4 c = texture2D(uView${pr.tex}, st);
    w *= smoothstep(0.25, 0.9, c.a) * step(0.0, st.x) * step(st.x, 1.0);
    acc += c.rgb * w;
    wsum += w;
  }`;
  }
  return `
uniform sampler2D uView0;
uniform sampler2D uView1;
uniform sampler2D uView2;
uniform sampler2D uView3;
uniform sampler2D uView4;
varying vec3 vRest;
varying vec3 vRestN;
vec3 seoriPaint() {
  vec3 q = vRest;
  vec3 nn = normalize(vRestN);
  vec3 acc = vec3(0.0);
  float wsum = 0.0;
  ${body}
  vec3 base = vec3(0.985, 0.98, 1.0);
  return wsum > 0.002 ? mix(base, acc / wsum, clamp(wsum * 6.0, 0.0, 1.0)) : base;
}
`;
}

// ───────────────────────── 뼈대 (몸 키 1 기준, 앞 = +z) ─────────────────────────

interface BoneDef {
  name: string;
  parent: string | null;
  /** 관절 자리 (돌아가는 축) */
  a: V3;
  /** 무게를 나눌 때 쓰는 선분 (a → b) */
  b: V3;
  leg?: boolean;
}

/** 다리 기둥 자리 (메시에서 잰 값). 왼쪽 = -x */
const FRONT_X = { L: -0.063, R: 0.079 };
const HIND_X = { L: -0.068, R: 0.126 };
/** 배 아래 높이: 이보다 아래는 다리 뼈만 따른다 */
const BELLY = 0.3;
const TAIL_ROOT = v(0.026, 0.52, -0.35);

function boneDefs(): BoneDef[] {
  const defs: BoneDef[] = [
    { name: 'root', parent: null, a: v(0, 0, 0), b: v(0, 0.0001, 0) },
    { name: 'hips', parent: 'root', a: v(0.02, 0.44, -0.2), b: v(0.026, 0.44, -0.36) },
    { name: 'spine', parent: 'hips', a: v(0.016, 0.448, -0.13), b: v(0.011, 0.458, 0) },
    { name: 'chest', parent: 'spine', a: v(0.011, 0.458, 0), b: v(0, 0.42, 0.13) },
    { name: 'neck', parent: 'chest', a: v(0, 0.53, 0.1), b: v(0, 0.65, 0.165) },
    { name: 'head', parent: 'neck', a: v(0, 0.67, 0.16), b: v(0, 0.7, 0.36) },
  ];
  for (const k of ['L', 'R'] as const) {
    const s = k === 'L' ? -1 : 1;
    defs.push({ name: 'ear' + k, parent: 'head', a: v(s * 0.08, 0.83, 0.21), b: v(s * 0.158, 0.994, 0.21) });
    const fx = FRONT_X[k];
    defs.push({ name: 'fUp' + k, parent: 'chest', a: v(fx, 0.36, 0.063), b: v(fx, 0.175, 0.063), leg: true });
    defs.push({ name: 'fLow' + k, parent: 'fUp' + k, a: v(fx, 0.175, 0.063), b: v(fx, 0.048, 0.07), leg: true });
    defs.push({ name: 'fPaw' + k, parent: 'fLow' + k, a: v(fx, 0.048, 0.07), b: v(fx, 0.012, 0.11), leg: true });
    const hx = HIND_X[k];
    defs.push({ name: 'rUp' + k, parent: 'hips', a: v(hx, 0.39, -0.262), b: v(hx, 0.238, -0.273), leg: true });
    defs.push({ name: 'rMid' + k, parent: 'rUp' + k, a: v(hx, 0.238, -0.273), b: v(hx, 0.122, -0.336), leg: true });
    defs.push({ name: 'rLow' + k, parent: 'rMid' + k, a: v(hx, 0.122, -0.336), b: v(hx, 0.043, -0.315), leg: true });
    defs.push({ name: 'rPaw' + k, parent: 'rLow' + k, a: v(hx, 0.043, -0.315), b: v(hx, 0.012, -0.27), leg: true });
  }
  return defs;
}
const BONES = boneDefs();
const boneA = (name: string) => BONES.find((d) => d.name === name)!.a;
const NECK_A = boneA('neck');
const HEAD_A = boneA('head');
const HEAD_GROUP = new Set(['head', 'earL', 'earR']);

const _pa = new THREE.Vector3();
const _ba = new THREE.Vector3();
function segDist(p: V3, a: V3, b: V3) {
  _ba.subVectors(b, a);
  _pa.subVectors(p, a);
  const h = THREE.MathUtils.clamp(_pa.dot(_ba) / _ba.lengthSq(), 0, 1);
  return _pa.sub(_ba.multiplyScalar(h)).length();
}
const sm = (e0: number, e1: number, x: number) => {
  const t = THREE.MathUtils.clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

/** 메시 정점마다 뼈 무게 (4개까지). 배 아래는 다리 뼈만, 다리 사이로 무게가 새지 않게 같은 기둥만 */
function skinWeights(geo: THREE.BufferGeometry) {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const n = pos.count;
  const si = new Uint16Array(n * 4);
  const sw = new Float32Array(n * 4);
  const p = new THREE.Vector3();
  const ws = BONES.map((_, i) => ({ i, w: 0 }));
  const legCols = (['L', 'R'] as const).flatMap((k) => [
    { k, front: true, x: FRONT_X[k], z: 0.07 },
    { k, front: false, x: HIND_X[k], z: -0.3 },
  ]);
  for (let i = 0; i < n; i++) {
    p.fromBufferAttribute(pos, i);
    // 가장 가까운 다리 기둥 (가로 평면에서)
    let col = legCols[0];
    let cd = Infinity;
    for (const c of legCols) {
      const d = Math.hypot(p.x - c.x, p.z - c.z);
      if (d < cd) {
        cd = d;
        col = c;
      }
    }
    const legOnly = 1 - sm(BELLY - 0.04, BELLY + 0.06, p.y);
    const colPrefix = col.front ? ['fUp', 'fLow', 'fPaw'] : ['rUp', 'rMid', 'rLow', 'rPaw'];
    for (let bi = 0; bi < BONES.length; bi++) {
      const d = BONES[bi];
      ws[bi].i = bi;
      if (bi === 0) {
        ws[bi].w = 0;
        continue;
      }
      const dist = segDist(p, d.a, d.b);
      let w = 1 / Math.pow(dist * dist + 2e-5, 2);
      const inCol = d.leg && colPrefix.some((pre) => d.name === pre + col.k);
      if (d.leg && !inCol) w *= 0.0001;
      if (!d.leg) w *= 1 - legOnly * 0.999;
      ws[bi].w = w;
    }
    // 머리는 한 덩어리로: 목 → 머리 축에서 머리 쪽에 있는 점은 머리(+귀) 뼈만 따른다.
    // (얼굴 아래가 목·가슴을 따라가면 고개를 돌릴 때 얼굴이 늘어나 보인다)
    _ba.subVectors(HEAD_A, NECK_A);
    _pa.subVectors(p, NECK_A);
    const ht = _pa.dot(_ba) / _ba.lengthSq();
    const headness = sm(0.35, 0.95, ht) * sm(0.48, 0.56, p.y);
    let hs = 0;
    let os = 0;
    for (const e of ws) {
      const nm = BONES[e.i].name;
      if (nm.startsWith('ear')) {
        // 귀 뼈는 귀 자체에만 (쫑긋할 때 이마가 따라 움직이지 않게)
        const d = BONES[e.i];
        e.w *= 1 - sm(0.045, 0.07, segDist(p, d.a, d.b));
        e.w *= sm(0.8, 0.84, p.y);
      }
      if (HEAD_GROUP.has(nm)) hs += e.w;
      else os += e.w;
    }
    for (const e of ws) {
      const inHead = HEAD_GROUP.has(BONES[e.i].name);
      if (inHead) e.w = hs > 0 ? (e.w / hs) * headness : 0;
      else e.w = os > 0 ? (e.w / os) * (1 - headness) : 0;
    }
    if (hs <= 0) ws[BONES.findIndex((b) => b.name === 'head')].w += headness;
    ws.sort((a, b) => b.w - a.w);
    const sum = ws[0].w + ws[1].w + ws[2].w + ws[3].w;
    for (let k = 0; k < 4; k++) {
      si[i * 4 + k] = ws[k].i;
      sw[i * 4 + k] = ws[k].w / sum;
    }
  }
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
}

// ───────────────────────── 꼬리 (매끈한 붓 모양, 길이 1 기준 · 뿌리 = 원점 · 뒤 = -z) ─────────────────────────

function smin(a: number, b: number, k: number) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}
function roundCone(p: V3, a: V3, b: V3, r1: number, r2: number) {
  _ba.subVectors(b, a);
  _pa.subVectors(p, a);
  const h = THREE.MathUtils.clamp(_pa.dot(_ba) / _ba.lengthSq(), 0, 1);
  return _pa.sub(_ba.multiplyScalar(h)).length() - (r1 + (r2 - r1) * h);
}
const TAIL_PTS = [v(0, 0, 0), v(0, 0.05, -0.3), v(0, 0.2, -0.6), v(0, 0.42, -0.84), v(0, 0.62, -0.94), v(0, 0.78, -0.92)];
const TAIL_R = [0.06, 0.16, 0.21, 0.2, 0.13, 0.0];
function tailSdf(p: V3) {
  let d = Infinity;
  for (let i = 0; i < TAIL_PTS.length - 1; i++) d = smin(d, roundCone(p, TAIL_PTS[i], TAIL_PTS[i + 1], TAIL_R[i], TAIL_R[i + 1] + 0.01), 0.08);
  for (const [x, z] of [[-0.06, -0.86], [0.06, -0.86], [0, -0.82]]) d = smin(d, roundCone(p, v(x * 0.6, 0.6, z), v(x * 1.3, 0.84, z + 0.04), 0.07, 0.004), 0.06);
  return d;
}
function tailT(p: V3) {
  let bestD = Infinity;
  let bestT = 0;
  let acc = 0;
  const lens: number[] = [];
  for (let i = 0; i < TAIL_PTS.length - 1; i++) lens.push(TAIL_PTS[i].distanceTo(TAIL_PTS[i + 1]));
  const total = lens.reduce((a, b) => a + b, 0);
  for (let i = 0; i < TAIL_PTS.length - 1; i++) {
    _ba.subVectors(TAIL_PTS[i + 1], TAIL_PTS[i]);
    _pa.subVectors(p, TAIL_PTS[i]);
    const h = THREE.MathUtils.clamp(_pa.dot(_ba) / _ba.lengthSq(), 0, 1);
    const d = _pa.sub(_ba.multiplyScalar(h)).length();
    if (d < bestD) {
      bestD = d;
      bestT = (acc + lens[i] * h) / total;
    }
    acc += lens[i];
  }
  return bestT;
}

let tailGeo: THREE.BufferGeometry | null = null;
function buildTail() {
  if (tailGeo) return tailGeo;
  const res = 84;
  const half = 0.7;
  const center = v(0, 0.38, -0.5);
  const dummy = new THREE.MeshBasicMaterial();
  const mc = new MarchingCubes(res, dummy, false, false, 100000);
  mc.isolation = 0;
  const p = new THREE.Vector3();
  const hs = res / 2;
  for (let z = 0; z < res; z++)
    for (let y = 0; y < res; y++)
      for (let x = 0; x < res; x++) {
        p.set(center.x + ((x - hs) / hs) * half, center.y + ((y - hs) / hs) * half, center.z + ((z - hs) / hs) * half);
        mc.field[x + y * res + z * res * res] = -tailSdf(p) / half;
      }
  mc.update();
  const pos = new Float32Array(mc.count * 3);
  for (let i = 0; i < mc.count * 3; i += 3) {
    pos[i] = center.x + mc.positionArray[i] * half;
    pos[i + 1] = center.y + mc.positionArray[i + 1] * half;
    pos[i + 2] = center.z + mc.positionArray[i + 2] * half;
  }
  mc.geometry.dispose();
  dummy.dispose();
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g = mergeVertices(g, 1e-6);
  const P = g.attributes.position as THREE.BufferAttribute;
  const N = new Float32Array(P.count * 3);
  const col = new Float32Array(P.count * 3);
  const tt = new Float32Array(P.count);
  const e = (half / res) * 0.6;
  const q = new THREE.Vector3();
  const c = new THREE.Color();
  const cW = new THREE.Color(WHITE);
  const cB = new THREE.Color(BLUSH);
  for (let i = 0; i < P.count; i++) {
    p.fromBufferAttribute(P, i);
    const fd = (dx: number, dy: number, dz: number) => tailSdf(q.set(p.x + dx, p.y + dy, p.z + dz));
    const nx = fd(e, 0, 0) - fd(-e, 0, 0);
    const ny = fd(0, e, 0) - fd(0, -e, 0);
    const nz = fd(0, 0, e) - fd(0, 0, -e);
    const l = Math.hypot(nx, ny, nz) || 1;
    N.set([nx / l, ny / l, nz / l], i * 3);
    const t = tailT(p);
    tt[i] = t;
    // 분홍은 꼬리 끝 1/4 정도만 (여러 꼬리가 겹쳐도 분홍 덩어리로 보이지 않게)
    c.copy(cW).lerp(cB, sm(0.7, 0.86, t));
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aT', new THREE.BufferAttribute(tt, 1));
  tailGeo = g;
  return g;
}

// ───────────────────────── 공용 ─────────────────────────

let gradient: THREE.DataTexture | null = null;
/** 툰 음영 3단 (그늘 · 중간 · 밝음) */
function toonGradient() {
  if (gradient) return gradient;
  const data = new Uint8Array([165, 165, 165, 255, 220, 220, 220, 255, 255, 255, 255, 255]);
  gradient = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  gradient.minFilter = gradient.magFilter = THREE.NearestFilter;
  gradient.needsUpdate = true;
  return gradient;
}

/** 몸 메시 + 그림: 한 번만 불러 모든 서리가 같이 쓴다 */
let bodyPromise: Promise<{ geo: THREE.BufferGeometry; glsl: string; tex: THREE.Texture[] }> | null = null;
function loadBody() {
  if (bodyPromise) return bodyPromise;
  const texLoader = new THREE.TextureLoader();
  const tex = VIEW_NAMES.map((n) => {
    const t = texLoader.load(BASE + `view-${n}.webp`);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.anisotropy = 4;
    return t;
  });
  const fitP: Promise<ProjFit> = fetch(BASE + 'proj.json').then((r) => r.json());
  bodyPromise = Promise.all([new GLTFLoader().loadAsync(BASE + 'seori-body.glb'), fitP]).then(([g, fit]) => {
    let geo: THREE.BufferGeometry | null = null;
    g.scene.traverse((o) => {
      if (!geo && (o as THREE.Mesh).isMesh) geo = (o as THREE.Mesh).geometry as THREE.BufferGeometry;
    });
    if (!geo) throw new Error('seori-body.glb 에 메시가 없음');
    let body: THREE.BufferGeometry = geo;
    body.deleteAttribute('color');
    body = mergeVertices(body, 1e-5);
    body.computeVertexNormals();
    skinWeights(body);
    return { geo: body, glsl: projectionGlsl(fit), tex };
  });
  return bodyPromise;
}

const ease = (u: number) => {
  const x = Math.max(0, Math.min(1, u));
  return x * x * (3 - 2 * x);
};
const hash = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};
const wrap = (x: number) => {
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
};

/** 꼬리 정점 셰이더: 끝으로 갈수록 크게 휘며 일렁인다 (aT = 0 뿌리 ~ 1 끝) */
const TAIL_BEND = `
  float tb = aT * aT;
  transformed.x += sin(uTime * 1.7 + uSeed + aT * 2.2) * 0.16 * tb;
  transformed.z += sin(uTime * 1.2 + uSeed * 1.3 + aT * 1.7) * 0.05 * tb;
`;

/** 조명 색 빼기: 밝기는 조명대로, 색은 서리 원래 색으로 (보랏빛 밤 조명에 몸이 물들지 않게) */
const KEEP_HUE = `
  {
    vec3 lw = vec3(0.299, 0.587, 0.114);
    float lit = dot(outgoingLight, lw) / max(dot(diffuseColor.rgb, lw), 1e-3);
    outgoingLight = mix(outgoingLight, diffuseColor.rgb * lit, 0.75);
  }
  #include <opaque_fragment>`;
const EMISSIVE = 0x2e2c33;

const SWEEP_SEC = 0.5;

export class SeoriFox3D {
  readonly root = new THREE.Group();
  private model = new THREE.Group();
  private bones: Record<string, THREE.Bone> = {};
  private skeleton: THREE.Skeleton;
  private tailGroup = new THREE.Group();
  private tails: { g: THREE.Group; seed: { value: number } }[] = [];
  private tailMats: THREE.Material[] = [];
  private mats: THREE.Material[] = [];
  private uTime = { value: 0 };
  private stage = -1;
  private disposed = false;

  private pos = new THREE.Vector3();
  private placed = false;
  private heading = 0;
  private phase = 0;
  private walk = 0;
  private headYaw = 0;
  private headPitch = 0;
  private headRoll = 0;
  private vel = new THREE.Vector3();
  private faceAng = 0;
  private moveMix = 0;
  private turnVel = 0;
  /** 꼬리 휘두르기(한 바퀴 돌기) 남은 시간 (초) */
  private sweepLeft = 0;

  constructor(stage = 1) {
    this.root.add(this.model);
    const list: THREE.Bone[] = [];
    for (const d of BONES) {
      const b = new THREE.Bone();
      b.name = d.name;
      b.position.copy(d.a).sub(d.parent ? boneA(d.parent) : v(0, 0, 0));
      (d.parent ? this.bones[d.parent] : this.model).add(b);
      this.bones[d.name] = b;
      list.push(b);
    }
    this.model.updateMatrixWorld(true);
    this.skeleton = new THREE.Skeleton(list);
    this.tailGroup.position.copy(TAIL_ROOT).sub(boneA('hips'));
    this.bones.hips.add(this.tailGroup);
    this.setStage(stage);
    loadBody()
      .then((b) => {
        if (!this.disposed) this.attachBody(b.geo, b.glsl, b.tex);
      })
      .catch((e) => console.warn('[seori] 몸을 못 불러옴', e));
  }

  private attachBody(geo: THREE.BufferGeometry, glsl: string, tex: THREE.Texture[]) {
    const mat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: toonGradient(), emissive: EMISSIVE, emissiveIntensity: 0.3 });
    mat.onBeforeCompile = (sh) => {
      tex.forEach((t, i) => (sh.uniforms['uView' + i] = { value: t }));
      sh.vertexShader =
        'varying vec3 vRest;\nvarying vec3 vRestN;\n' +
        sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position;\nvRestN = normal;');
      sh.fragmentShader =
        glsl +
        sh.fragmentShader
          .replace('#include <map_fragment>', 'diffuseColor.rgb *= seoriPaint();')
          .replace('#include <opaque_fragment>', KEEP_HUE);
    };
    mat.customProgramCacheKey = () => 'seori3d-body';
    const line = this.outlineMat(OUTLINE);
    this.mats.push(mat, line);
    for (const m of [mat, line]) {
      const sk = new THREE.SkinnedMesh(geo, m);
      sk.castShadow = m === mat;
      sk.frustumCulled = false;
      this.model.add(sk);
      sk.bind(this.skeleton);
    }
  }

  private outlineMat(thick: number, bend = false, seed?: { value: number }) {
    const m = new THREE.MeshBasicMaterial({ color: LINE, side: THREE.BackSide });
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uLine = { value: thick };
      if (bend) {
        sh.uniforms.uTime = this.uTime;
        sh.uniforms.uSeed = seed!;
      }
      sh.vertexShader =
        'uniform float uLine;\n' +
        (bend ? 'uniform float uTime;\nuniform float uSeed;\nattribute float aT;\n' : '') +
        sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + (bend ? TAIL_BEND : '') + 'transformed += normal * uLine;');
    };
    m.customProgramCacheKey = () => (bend ? 'seori3d-line-tail' : 'seori3d-line');
    return m;
  }

  /** 단계(1~5)를 바꾸면 꼬리 수와 크기가 바뀐다 */
  setStage(stage: number) {
    const s = THREE.MathUtils.clamp(Math.round(stage), 1, STAGES.length) - 1;
    if (s === this.stage) return;
    this.stage = s;
    for (const t of this.tails) t.g.removeFromParent();
    for (const m of this.tailMats) m.dispose();
    this.tails = [];
    this.tailMats = [];
    const geo = buildTail();
    const n = STAGES[s].tails;
    // 꼬리가 많을수록 하나하나는 조금 가늘고 짧게 (뭉쳐서 덩어리가 되지 않게). 몸 키 1 기준
    const len = n === 1 ? 0.62 : 0.6 - n * 0.015;
    // 꼬리가 많으면 굵기도 줄여 하나하나가 따로 보이게 (9개 = 0.62배)
    const thick = n === 1 ? 1 : 0.95 - (n - 1) * 0.042;
    for (let i = 0; i < n; i++) {
      // 이웃 꼬리끼리 흔들림 박자가 겹치지 않게 씨앗을 흩는다
      const seed = { value: i * 2.39 + 0.7 };
      const g = new THREE.Group();
      g.userData.u = n === 1 ? 0.5 : i / (n - 1);
      const mat = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient(), emissive: EMISSIVE, emissiveIntensity: 0.3 });
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uTime = this.uTime;
        sh.uniforms.uSeed = seed;
        sh.vertexShader = 'uniform float uTime;\nuniform float uSeed;\nattribute float aT;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + TAIL_BEND);
        sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', KEEP_HUE);
      };
      mat.customProgramCacheKey = () => 'seori3d-tail';
      const line = this.outlineMat(OUTLINE / (len * thick), true, seed);
      this.tailMats.push(mat, line);
      for (const m of [mat, line]) {
        const mesh = new THREE.Mesh(geo, m);
        mesh.scale.set(len * thick, len, len * thick);
        mesh.castShadow = m === mat;
        mesh.frustumCulled = false;
        g.add(mesh);
      }
      this.tailGroup.add(g);
      this.tails.push({ g, seed });
    }
    this.model.scale.setScalar(STAGES[s].height);
  }

  /** 플레이어(x,z, 보는 방향 fx,fz)를 뒤쪽 옆에서 느긋하게 따라간다 */
  /** 소녀와 함께 거리를 접어 나타나 꼬리를 휘두른다 (공 E): 달려오지 않고 바로 곁에 서서 한 바퀴 돈다 */
  hop() {
    this.placed = false;
    this.vel.set(0, 0, 0);
    this.turnVel = 0;
    this.sweepLeft = SWEEP_SEC;
  }

  update(target: { x: number; z: number; fx: number; fz: number }, clock: FrameClock, _camera?: THREE.Camera) {
    const dt = Math.min(0.05, Math.max(1e-4, clock.dt));
    // 플레이어가 보는 방향은 키보드라 한 번에 45°·90° 씩 꺾인다 → 따라갈 자리를 정할 때는 천천히 돌린 방향을 쓴다
    const tAng = Math.atan2(target.fx, target.fz);
    if (!this.placed) this.faceAng = tAng;
    this.faceAng += wrap(tAng - this.faceAng) * smooth(0.05, dt);
    const fx = Math.sin(this.faceAng);
    const fz = Math.cos(this.faceAng);
    const side = 0.75;
    const back = 0.9;
    const wantX = target.x - fx * back - fz * side;
    const wantZ = target.z - fz * back + fx * side;
    if (!this.placed) {
      this.pos.set(wantX, 0, wantZ);
      this.heading = tAng;
      this.placed = true;
    }
    // 위치: 임계 감쇠 스프링 (속도가 끊기지 않고 부드럽게 붙었다 떨어진다)
    const omega = 3.2;
    const ax = (wantX - this.pos.x) * omega * omega - this.vel.x * 2 * omega;
    const az = (wantZ - this.pos.z) * omega * omega - this.vel.z * 2 * omega;
    this.vel.x += ax * dt;
    this.vel.z += az * dt;
    const maxV = 6;
    const vl = Math.hypot(this.vel.x, this.vel.z);
    if (vl > maxV) this.vel.multiplyScalar(maxV / vl);
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    const vx = this.vel.x;
    const vz = this.vel.z;
    const speed = Math.hypot(vx, vz);

    // 몸 방향: 움직이는 정도에 따라 "가는 쪽"과 "플레이어가 보는 쪽"을 섞고, 각속도 스프링으로 천천히 돌았다 천천히 멈춘다
    this.moveMix += ((speed > 0.45 ? 1 : speed < 0.2 ? 0 : this.moveMix) - this.moveMix) * smooth(0.08, dt);
    const goAng = speed > 0.05 ? Math.atan2(vx, vz) : this.heading;
    const wantHeading = this.faceAng + wrap(goAng - this.faceAng) * this.moveMix;
    const turnW = 5.5;
    const err = wrap(wantHeading - this.heading);
    this.turnVel += (err * turnW * turnW - this.turnVel * 2 * turnW) * dt;
    this.heading = wrap(this.heading + this.turnVel * dt);
    this.root.position.set(this.pos.x, 0, this.pos.z);
    this.sweepLeft = Math.max(0, this.sweepLeft - dt);
    const sw = 1 - this.sweepLeft / SWEEP_SEC;
    this.root.rotation.y = this.heading + (sw < 1 ? Math.PI * 2 * (1 - (1 - sw) ** 2) : 0);

    const sec = clock.t / 60;
    this.uTime.value = sec;
    const scale = this.model.scale.x;
    // 걸음 박자: 실제로 나아간 거리만큼 (한 주기 ≈ 몸길이의 1.5배) → 발이 미끄러져 보이지 않게
    const stride = 0.75 * scale;
    this.phase += ((speed * dt) / stride) * Math.PI * 2;
    this.walk += (Math.min(1, speed / 2) - this.walk) * smooth(0.12, clock.dt);
    const w = this.walk;
    const ph = this.phase;
    const run = ease((speed - 2.5) / 2);
    const B = this.bones;

    // 다리: 대각선끼리 같이 (앞왼·뒤오 / 앞오·뒤왼). 앞으로 내딛는 동안 마디를 굽혀 발을 든다
    for (const [k2, s0] of [['L', 1], ['R', -1]] as const) {
      for (const front of [true, false]) {
        const s = front ? s0 : -s0;
        const swing = Math.sin(ph) * s * (0.45 + run * 0.25) * w;
        const lift = Math.max(0, -Math.cos(ph) * s) * w;
        if (front) {
          B['fUp' + k2].rotation.x = swing;
          B['fLow' + k2].rotation.x = lift * 1.0;
          B['fPaw' + k2].rotation.x = -lift * 0.4;
        } else {
          B['rUp' + k2].rotation.x = swing * 0.85;
          B['rMid' + k2].rotation.x = -lift * 0.5;
          B['rLow' + k2].rotation.x = lift * 0.7;
          B['rPaw' + k2].rotation.x = -lift * 0.3;
        }
      }
    }
    // 몸: 걸음마다 살짝 튀고, 정령이라 서 있을 땐 둥실 떠서 숨 쉰다
    const floatY = (0.018 + Math.sin(sec * 1.6) * 0.012) * (1 - w);
    B.root.position.y = Math.abs(Math.sin(ph)) * (0.014 + run * 0.03) * w + floatY;
    B.spine.rotation.x = Math.sin(ph * 2) * 0.025 * w;
    const breathe = 1 + Math.sin(sec * 2.2) * 0.018 * (1 - w);
    B.chest.scale.set(breathe, breathe, 1);
    // 고개: 걸을 땐 앞, 멈추면 가끔 두리번 · 갸웃
    const g = this.glance(sec);
    const hw = 1 - ease(w / 0.3);
    // 돌 때는 고개가 먼저 도는 쪽을 본다 (몸보다 살짝 앞서서)
    const lead = THREE.MathUtils.clamp(this.turnVel * 0.12, -0.45, 0.45);
    const hk = smooth(0.06, dt);
    this.headYaw += (g.yaw * hw + lead - this.headYaw) * hk;
    this.headPitch += (g.pitch * hw - this.headPitch) * hk;
    this.headRoll += (g.tilt * hw - lead * 0.25 - this.headRoll) * hk;
    B.neck.rotation.set(this.headPitch * 0.4 + Math.sin(ph * 2) * 0.025 * w, this.headYaw * 0.45, 0);
    B.head.rotation.set(this.headPitch * 0.6, this.headYaw * 0.55, this.headRoll);
    // 귀: 가끔 쫑긋, 걸으면 뒤로 살짝
    const twitch = Math.max(0, Math.sin(sec * 0.9) - 0.96) * 12;
    for (const [k2, s] of [['L', -1], ['R', 1]] as const) {
      B['ear' + k2].rotation.z = s * Math.sin(sec * 30) * 0.12 * twitch;
      B['ear' + k2].rotation.x = -w * 0.2;
    }
    // 꼬리: 엉덩이에서 부채꼴로 펼치고 천천히 흔든다. 걸으면 뒤로 눕는다
    const n = this.tails.length;
    // 걸어도 부채를 접지 않고, 뒤로 조금만 눕힌다 (많이 눕히면 뒤에서 끝만 겹쳐 덩어리로 보임)
    const spread = n === 1 ? 0 : Math.min(2.9, 0.5 * (n - 1)) * (1 + w * 0.08);
    for (const t of this.tails) {
      const u = t.g.userData.u as number;
      const i = u * 8;
      const e = Math.abs(u - 0.5) * 2; // 가운데 0 ~ 바깥 1
      t.g.rotation.z = (u - 0.5) * spread + Math.sin(sec * 1.1 + i * 1.7) * 0.05;
      // 바깥 꼬리일수록 덜 세우고, 가운데 꼬리는 높이 세워 앞뒤로도 층이 지게
      t.g.rotation.x = 0.05 - w * 0.22 + Math.sin(sec * 1.4 + i * 1.3) * 0.04 - e * 0.35 + (n > 1 ? (1 - e) * 0.12 : 0);
      t.g.rotation.y = Math.sin(sec * 1.5 + i * 0.9) * (0.08 + w * 0.05);
    }
  }

  /** 두리번: 대부분 앞을 보다가, 가끔 한쪽을 보거나 고개를 갸웃하고 잠시 머문다 */
  private glance(sec: number) {
    const hold = 3.4;
    const x = sec / hold;
    const i = Math.floor(x);
    const pick = (n: number) => {
      const r = hash(n);
      if (r < 0.55) return { yaw: 0, pitch: 0, tilt: 0 };
      const side = hash(n * 3.7 + 1) < 0.5 ? -1 : 1;
      if (r > 0.85) return { yaw: side * 0.15, pitch: -0.05, tilt: side * 0.35 };
      return { yaw: side * 0.6 * (0.5 + hash(n * 5.3) * 0.5), pitch: (hash(n * 9.1) - 0.5) * 0.3, tilt: 0 };
    };
    const a = pick(i - 1);
    const b = pick(i);
    // 고개를 옮기는 데 1.1초, 시작과 끝이 더 느린 곡선 (뚝 끊기지 않게)
    const u0 = Math.max(0, Math.min(1, ((x - i) * hold) / 1.1));
    const u = u0 * u0 * u0 * (u0 * (u0 * 6 - 15) + 10);
    return { yaw: a.yaw + (b.yaw - a.yaw) * u, pitch: a.pitch + (b.pitch - a.pitch) * u, tilt: a.tilt + (b.tilt - a.tilt) * u };
  }

  dispose() {
    this.disposed = true;
    this.root.removeFromParent();
    // 몸 · 꼬리 모양과 그림은 모든 서리가 같이 쓰므로 지우지 않는다
    for (const m of [...this.mats, ...this.tailMats]) m.dispose();
    this.skeleton.dispose();
  }
}
