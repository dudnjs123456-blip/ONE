import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MONSTER_RIG, skinMonster } from './monsterRig';

/**
 * 몬스터 3D 몸 (서리와 같은 방식).
 * 몸: Firefly 앞 그림을 TripoSG(MIT, 로컬 PC)로 3D 로 만든 메시 — public/models/monsters/<id>.glb
 *   (바닥 y 0 · 키 1 · 앞 = +z 로 맞춰 둠, 만든 스크립트는 scripts/monster-3d/gen.py).
 * 색: 메시에 따로 칠하지 않고 앞 · 옆 · 뒤 그림을 네 방향(옆은 좌우 뒤집어 한 번 더)에서 몸에 비춰 입힌다.
 *   표면이 어느 쪽을 보느냐에 따라 그 방향 그림을 많이 섞는다 → Firefly 붓질이 그대로 몸에 올라간다.
 *   각 그림이 몸 실루엣과 겹치도록 맞춘 각도 · 범위는 <id>.proj.json (scripts/monster-3d/fit.py).
 * 이 파일이 없는 몬스터는 예전처럼 두꺼운 그림판(PaintedMonster)으로 그린다.
 */

interface Fit {
  yaw: number;
  box: [number, number, number, number];
  crop: [number, number, number, number];
  mirror: boolean;
}
type ProjFile = Record<'front' | 'back' | 'side' | 'sidem', Fit>;

export interface MonsterBody {
  geo: THREE.BufferGeometry;
  glsl: string;
  tex: THREE.Texture[];
}

/** 그림 명암 펴기 지수 (1 = 그대로, 작을수록 납작하게 폄) */
const FLATTEN = 0.72;

const f = (x: number) => (Number.isInteger(x) ? x.toFixed(1) : x.toFixed(5));

/** 방향마다: u = (p·r - lo) / (hi - lo), v = (y - ylo) / (yhi - ylo) → 그림 속 몸 범위(crop)로 옮겨 읽는다 */
function projectionGlsl(fit: ProjFile) {
  const order: [keyof ProjFile, number][] = [
    ['front', 0],
    ['back', 1],
    ['side', 2],
    ['sidem', 2],
  ];
  let body = '';
  for (const [key, tex] of order) {
    const { yaw, box, crop, mirror } = fit[key];
    const a = THREE.MathUtils.degToRad(yaw);
    const d = new THREE.Vector3(Math.sin(a), 0, Math.cos(a));
    const r = new THREE.Vector3(0, 1, 0).cross(d).normalize();
    const [lo, hi, ylo, yhi] = box;
    const [cx0, cx1, cy0, cy1] = crop;
    body += `
  {
    vec2 st = vec2((dot(q, vec3(${f(r.x)}, 0.0, ${f(r.z)})) - ${f(lo)}) / ${f(hi - lo)}, (q.y - ${f(ylo)}) / ${f(yhi - ylo)});
    st = vec2(${f(cx0)} + st.x * ${f(cx1 - cx0)}, ${f(cy0)} + st.y * ${f(cy1 - cy0)});
    ${mirror ? 'st.x = 1.0 - st.x;' : ''}
    float w = pow(max(dot(nn, vec3(${f(d.x)}, 0.0, ${f(d.z)})), 0.0) + 0.04, 4.0);
    vec4 c = texture2D(uView${tex}, st);
    float inside = step(0.0, st.x) * step(st.x, 1.0);
    acc2 += c.rgb * w * inside * step(0.05, c.a);
    w2 += w * inside * step(0.05, c.a);
    w *= smoothstep(0.3, 0.9, c.a) * inside;
    acc += c.rgb * w;
    wsum += w;
  }`;
  }
  return `
uniform sampler2D uView0;
uniform sampler2D uView1;
uniform sampler2D uView2;
varying vec3 vRest;
varying vec3 vRestN;
vec3 monsterPaint() {
  vec3 q = vRest;
  vec3 nn = normalize(vRestN);
  vec3 acc = vec3(0.0);
  vec3 acc2 = vec3(0.0);
  float wsum = 0.0;
  float w2 = 0.0;
  ${body}
  // 그림 윤곽 밖으로 살짝 튀어나온 곳은 가장자리 색이라도, 그것도 없으면 어두운 몸 색
  vec3 fallback = w2 > 0.0005 ? acc2 / w2 : vec3(0.22, 0.2, 0.18);
  vec3 col = wsum > 0.002 ? mix(fallback, acc / wsum, clamp(wsum * 8.0, 0.0, 1.0)) : fallback;
  // 그림에 박힌 빛 · 그림자를 눌러 편다 (어두운 곳을 들어 올림) → 명암은 실제 빛(툰 3단)이 낸다
  float L = max(dot(col, vec3(0.299, 0.587, 0.114)), 0.02);
  return col * (pow(L, ${FLATTEN.toFixed(2)}) / L);
}
`;
}

const cache = new Map<string, Promise<MonsterBody | null>>();

/** 3D 몸이 있으면 불러오고, 없으면 null (그림판으로 그림) */
export function loadMonsterBody(id: string): Promise<MonsterBody | null> {
  let p = cache.get(id);
  if (p) return p;
  const base = `/models/monsters/${id}`;
  p = fetch(`${base}.proj.json`)
    .then((r) => (r.ok ? (r.json() as Promise<ProjFile>) : null))
    .then(async (fit) => {
      if (!fit) return null;
      const g = await new GLTFLoader().loadAsync(`${base}.glb`);
      let geo: THREE.BufferGeometry | null = null;
      g.scene.traverse((o) => {
        if (!geo && (o as THREE.Mesh).isMesh) geo = (o as THREE.Mesh).geometry as THREE.BufferGeometry;
      });
      if (!geo) return null;
      let body: THREE.BufferGeometry = geo;
      if (body.getAttribute('color')) body.deleteAttribute('color');
      if (body.getAttribute('normal')) body.deleteAttribute('normal');
      body = mergeVertices(body, 1e-5);
      body.computeVertexNormals();
      const rig = MONSTER_RIG[id];
      if (rig) skinMonster(body, rig);
      const loader = new THREE.TextureLoader();
      const tex = (['front', 'back', 'side'] as const).map((v) => {
        const t = loader.load(`/field/monsters/${id}-${v}.webp`);
        t.colorSpace = THREE.SRGBColorSpace;
        t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
        t.anisotropy = 4;
        return t;
      });
      return { geo: body, glsl: projectionGlsl(fit), tex };
    })
    .catch((e) => {
      console.warn('[monster3d] 3D 몸을 못 불러옴', id, e);
      return null;
    });
  cache.set(id, p);
  return p;
}

let gradient: THREE.DataTexture | null = null;
/** 툰 음영 3단 (그늘 · 중간 · 밝음) — 서리와 같은 값 */
function toonGradient() {
  if (gradient) return gradient;
  const data = new Uint8Array([150, 150, 150, 255, 215, 215, 215, 255, 255, 255, 255, 255]);
  gradient = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  gradient.minFilter = gradient.magFilter = THREE.NearestFilter;
  gradient.needsUpdate = true;
  return gradient;
}

/** 조명 색 빼기: 밝기는 조명대로, 색은 그림 원래 색으로 (보랏빛 밤 조명에 몸이 물들지 않게) */
const KEEP_HUE = `
  {
    vec3 lw = vec3(0.299, 0.587, 0.114);
    float lit = dot(outgoingLight, lw) / max(dot(diffuseColor.rgb, lw), 1e-3);
    outgoingLight = mix(outgoingLight, diffuseColor.rgb * lit, 0.6);
  }
  #include <opaque_fragment>`;

/** 그림을 비춰 입힌 몸 재질 (서리처럼 툰 3단 명암). 번쩍임은 emissiveIntensity (그림 색으로 빛남) */
export function monsterBodyMaterial(id: string, b: MonsterBody) {
  const mat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: toonGradient(), emissive: 0xffffff, emissiveIntensity: 0.12 });
  mat.onBeforeCompile = (sh) => {
    b.tex.forEach((t, i) => (sh.uniforms['uView' + i] = { value: t }));
    sh.vertexShader =
      'varying vec3 vRest;\nvarying vec3 vRestN;\n' +
      sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position;\nvRestN = normal;');
    sh.fragmentShader =
      b.glsl +
      sh.fragmentShader
        .replace('#include <map_fragment>', 'diffuseColor.rgb *= monsterPaint();')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance *= diffuseColor.rgb;')
        .replace('#include <opaque_fragment>', KEEP_HUE);
  };
  mat.customProgramCacheKey = () => `monster3d-${id}`;
  return mat;
}

/** 그림체 외곽선: 뒤집어 살짝 키운 껍질 */
export function monsterOutlineMaterial(thick: number) {
  const m = new THREE.MeshBasicMaterial({ color: 0x1d1712, side: THREE.BackSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uLine = { value: thick };
    sh.vertexShader = 'uniform float uLine;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += normal * uLine;');
  };
  m.customProgramCacheKey = () => `monster3d-line-${thick}`;
  return m;
}
