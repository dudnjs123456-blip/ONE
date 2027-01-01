import * as THREE from 'three';

/**
 * 몬스터 3D 몸 뼈대 (서리처럼 직접 만든 뼈대). 몸 키 1 · 바닥 0 · 앞 = +z · 몸의 오른손 = -x 기준.
 * 관절 자리는 scripts/monster-3d 로 뽑은 앞 · 옆 실루엣을 격자에 놓고 잰 값.
 * 무게: 정점마다 가까운 뼈 선분일수록 크게 + 종류별 규칙(왼쪽 정점은 오른쪽 팔다리를 안 따름, 목 위는 머리만 등).
 * 움직임: 엔진 상태(걷기 · 공격 발생/지속 · 맞음)를 받아 종류별로 팔다리 · 고개 · 꼬리를 돌린다.
 */

type Kind = 'biped' | 'float' | 'toad' | 'serpent';
type V = [number, number, number];

interface BoneDef {
  name: string;
  parent: string | null;
  a: V;
  b: V;
  /** -1 = 몸 오른쪽(-x), 1 = 왼쪽(+x) */
  side?: -1 | 1;
  part: 'body' | 'leg' | 'arm' | 'head' | 'robe' | 'neck';
}

interface Biped {
  kind: 'biped' | 'float';
  /** 몸 가운데 x */
  cx: number;
  /** 다리 x (가운데 기준 거리) · 가랑이 · 무릎 높이 */
  legX: number;
  crotch: number;
  knee: number;
  /** 어깨 · 팔꿈치 · 손 */
  shoulderY: number;
  shoulderX: number;
  elbowY: number;
  handY: number;
  handX: number;
  neckY: number;
  /** 머리 앞쪽 z */
  headZ?: number;
}
interface Toad {
  kind: 'toad';
}
interface Serpent {
  kind: 'serpent';
  /** 목 마디 점들 (아래 → 머리 끝) */
  chain: V[];
}
type RigSpec = Biped | Toad | Serpent;

export const MONSTER_RIG: Partial<Record<string, RigSpec>> = {
  goblin: { kind: 'biped', cx: 0.01, legX: 0.11, crotch: 0.3, knee: 0.17, shoulderY: 0.7, shoulderX: 0.17, elbowY: 0.5, handY: 0.3, handX: 0.24, neckY: 0.74, headZ: 0.08 },
  bandit: { kind: 'biped', cx: 0, legX: 0.055, crotch: 0.39, knee: 0.21, shoulderY: 0.77, shoulderX: 0.12, elbowY: 0.59, handY: 0.45, handX: 0.17, neckY: 0.82 },
  ogre: { kind: 'biped', cx: 0.04, legX: 0.12, crotch: 0.32, knee: 0.17, shoulderY: 0.76, shoulderX: 0.2, elbowY: 0.54, handY: 0.35, handX: 0.3, neckY: 0.82 },
  darkKnight: { kind: 'biped', cx: -0.02, legX: 0.05, crotch: 0.43, knee: 0.24, shoulderY: 0.77, shoulderX: 0.15, elbowY: 0.62, handY: 0.55, handX: 0.2, neckY: 0.83 },
  reedCrab: { kind: 'biped', cx: 0.01, legX: 0.05, crotch: 0.26, knee: 0.13, shoulderY: 0.57, shoulderX: 0.1, elbowY: 0.46, handY: 0.35, handX: 0.24, neckY: 0.65 },
  mistWraith: { kind: 'float', cx: -0.02, legX: 0.05, crotch: 0.45, knee: 0.22, shoulderY: 0.72, shoulderX: 0.1, elbowY: 0.54, handY: 0.43, handX: 0.27, neckY: 0.78 },
  bogToad: { kind: 'toad' },
  riverSerpent: {
    kind: 'serpent',
    chain: [
      [0, 0.12, 0.12],
      [0, 0.3, 0.08],
      [0, 0.5, -0.17],
      [0, 0.72, -0.22],
      [0, 0.9, -0.02],
      [0, 0.86, 0.22],
      [0, 0.82, 0.4],
    ],
  },
};

function bipedBones(r: Biped): BoneDef[] {
  const { cx } = r;
  const hipY = r.crotch + 0.04;
  const d: BoneDef[] = [
    { name: 'hips', parent: null, a: [cx, hipY, 0], b: [cx, r.crotch + 0.12, 0], part: 'body' },
    { name: 'spine', parent: 'hips', a: [cx, r.crotch + 0.12, 0], b: [cx, (r.crotch + r.shoulderY) / 2 + 0.05, 0], part: 'body' },
    { name: 'chest', parent: 'spine', a: [cx, (r.crotch + r.shoulderY) / 2 + 0.05, 0], b: [cx, r.shoulderY, 0], part: 'body' },
    { name: 'head', parent: 'chest', a: [cx, r.neckY, (r.headZ ?? 0) * 0.5], b: [cx, Math.min(1, r.neckY + 0.15), r.headZ ?? 0], part: 'head' },
  ];
  for (const s of [-1, 1] as const) {
    const k = s < 0 ? 'R' : 'L';
    const sx = cx + s * r.shoulderX;
    const hx = cx + s * r.handX;
    const ex = (sx + hx) / 2;
    if (r.kind === 'biped') {
      const lx = cx + s * r.legX;
      d.push({ name: 'upLeg' + k, parent: 'hips', a: [lx, hipY, 0], b: [lx, r.knee, 0], side: s, part: 'leg' });
      d.push({ name: 'lowLeg' + k, parent: 'upLeg' + k, a: [lx, r.knee, 0], b: [lx, 0.02, 0.02], side: s, part: 'leg' });
    }
    d.push({ name: 'upArm' + k, parent: 'chest', a: [sx, r.shoulderY, 0], b: [ex, r.elbowY, 0], side: s, part: 'arm' });
    d.push({ name: 'lowArm' + k, parent: 'upArm' + k, a: [ex, r.elbowY, 0], b: [hx, r.handY - 0.06, 0.02], side: s, part: 'arm' });
  }
  if (r.kind === 'float') {
    // 옷자락: 허리에서 아래로 늘어진 세 마디
    d.push({ name: 'robe1', parent: 'hips', a: [cx, r.crotch, 0], b: [cx, r.crotch * 0.6, 0], part: 'robe' });
    d.push({ name: 'robe2', parent: 'robe1', a: [cx, r.crotch * 0.6, 0], b: [cx, r.crotch * 0.25, 0], part: 'robe' });
    d.push({ name: 'robe3', parent: 'robe2', a: [cx, r.crotch * 0.25, 0], b: [cx, 0, 0], part: 'robe' });
  }
  return d;
}

function toadBones(): BoneDef[] {
  const d: BoneDef[] = [
    { name: 'hips', parent: null, a: [0, 0.3, -0.15], b: [0, 0.45, 0], part: 'body' },
    { name: 'chest', parent: 'hips', a: [0, 0.45, 0], b: [0, 0.6, 0.15], part: 'body' },
    { name: 'head', parent: 'chest', a: [0, 0.7, 0.15], b: [0, 0.88, 0.32], part: 'head' },
  ];
  for (const s of [-1, 1] as const) {
    const k = s < 0 ? 'R' : 'L';
    d.push({ name: 'fLeg' + k, parent: 'chest', a: [s * 0.2, 0.36, 0.2], b: [s * 0.24, 0.03, 0.28], side: s, part: 'leg' });
    d.push({ name: 'hLeg' + k, parent: 'hips', a: [s * 0.33, 0.26, -0.12], b: [s * 0.44, 0.03, 0.05], side: s, part: 'leg' });
  }
  return d;
}

function serpentBones(r: Serpent): BoneDef[] {
  const d: BoneDef[] = [{ name: 'hips', parent: null, a: [0, 0, 0], b: r.chain[0], part: 'body' }];
  for (let i = 0; i < r.chain.length - 1; i++) {
    d.push({ name: 'n' + i, parent: i === 0 ? 'hips' : 'n' + (i - 1), a: r.chain[i], b: r.chain[i + 1], part: i >= r.chain.length - 3 ? 'head' : 'neck' });
  }
  return d;
}

function bonesOf(r: RigSpec) {
  return r.kind === 'toad' ? toadBones() : r.kind === 'serpent' ? serpentBones(r) : bipedBones(r);
}

const sm = (e0: number, e1: number, x: number) => {
  const t = THREE.MathUtils.clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const _p = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
function segDist(p: THREE.Vector3, a: V, b: V) {
  _a.set(...a);
  _b.set(...b).sub(_a);
  const h = THREE.MathUtils.clamp(_p.copy(p).sub(_a).dot(_b) / Math.max(1e-9, _b.lengthSq()), 0, 1);
  return _p.copy(p).sub(_a).sub(_b.multiplyScalar(h)).length();
}

/** 정점마다 뼈 무게 4개 (geometry 에 skinIndex · skinWeight 로 붙임) */
export function skinMonster(geo: THREE.BufferGeometry, r: RigSpec) {
  const defs = bonesOf(r);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const n = pos.count;
  const si = new Uint16Array(n * 4);
  const sw = new Float32Array(n * 4);
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  const ws = defs.map((_, i) => ({ i, w: 0 }));
  const bi = r.kind === 'biped' || r.kind === 'float' ? r : null;
  for (let v = 0; v < n; v++) {
    p.fromBufferAttribute(pos, v);
    const dx = bi ? p.x - bi.cx : p.x;
    for (let k = 0; k < defs.length; k++) {
      const d = defs[k];
      const dist = segDist(q.copy(p), d.a, d.b);
      let w = 1 / Math.pow(dist * dist + 4e-5, 2);
      // 반대쪽 팔다리는 안 따름 (가운데 살짝은 허용)
      if (d.side && dx * d.side < 0 && Math.abs(dx) > 0.015) w *= 1e-4;
      if (bi) {
        const ad = Math.abs(dx);
        if (d.part === 'leg') {
          w *= 1 - sm(bi.legX + 0.07, bi.legX + 0.12, ad); // 허벅지 옆에 늘어진 손은 다리를 안 따름
          w *= 1 - sm(bi.crotch + 0.02, bi.crotch + 0.1, p.y);
        }
        if (d.part === 'arm') w *= sm(bi.shoulderX - 0.07, bi.shoulderX - 0.01, ad); // 몸통은 팔을 안 따름
        if (d.part === 'head') w *= sm(bi.neckY - 0.03, bi.neckY + 0.02, p.y);
        else w *= 1 - sm(bi.neckY + 0.01, bi.neckY + 0.06, p.y);
        if (d.part === 'robe') w *= 1 - sm(bi.crotch, bi.crotch + 0.08, p.y);
      }
      if (r.kind === 'toad') {
        if (d.part === 'leg') w *= 1 - sm(0.3, 0.42, p.y);
        if (d.part === 'head') w *= sm(0.6, 0.7, p.y) * sm(0.0, 0.1, p.z);
      }
      if (r.kind === 'serpent' && k === 0) w *= 1 + 30 * (1 - sm(0.08, 0.18, p.y)); // 바닥 똬리는 제자리
      ws[k].i = k;
      ws[k].w = w;
    }
    ws.sort((x, y) => y.w - x.w);
    const sum = ws[0].w + ws[1].w + ws[2].w + ws[3].w || 1;
    for (let k = 0; k < 4; k++) {
      si[v * 4 + k] = ws[k].i;
      sw[v * 4 + k] = ws[k].w / sum;
    }
  }
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
}

/** 몬스터 한 마리의 뼈 */
export class MonsterSkeleton {
  readonly root = new THREE.Group();
  readonly skeleton: THREE.Skeleton;
  private b: Record<string, THREE.Bone> = {};
  private defs: BoneDef[];

  constructor(private r: RigSpec) {
    this.defs = bonesOf(r);
    const list: THREE.Bone[] = [];
    const at = (name: string) => this.defs.find((d) => d.name === name)!.a;
    for (const d of this.defs) {
      const bone = new THREE.Bone();
      bone.name = d.name;
      const pa: V = d.parent ? at(d.parent) : [0, 0, 0];
      bone.position.set(d.a[0] - pa[0], d.a[1] - pa[1], d.a[2] - pa[2]);
      (d.parent ? this.b[d.parent] : this.root).add(bone);
      this.b[d.name] = bone;
      list.push(bone);
    }
    this.root.updateMatrixWorld(true);
    this.skeleton = new THREE.Skeleton(list);
  }

  /**
   * 자세 잡기.
   * walk: 0~1 걷는 정도, ph: 걸음 위상, t: 초, wind: 공격 발생(0~1), strike: 공격 지속~회복(1→0), hit: 맞음(1→0), seed: 마리마다 다르게
   */
  pose(s: { walk: number; ph: number; t: number; wind: number; strike: number; hit: number; seed: number }) {
    const b = this.b;
    for (const k in b) b[k].rotation.set(0, 0, 0);
    const { walk, ph, t, wind, strike, hit, seed } = s;
    const sw = Math.sin(ph);
    const look = Math.sin(t * 0.5 + seed) * 0.35 * (1 - walk);
    const breathe = Math.sin(t * 2.4 + seed) * 0.03;
    if (this.r.kind === 'biped' || this.r.kind === 'float') {
      const float = this.r.kind === 'float';
      if (!float) {
        b.upLegR.rotation.x = -sw * 0.55 * walk;
        b.upLegL.rotation.x = sw * 0.55 * walk;
        b.lowLegR.rotation.x = Math.max(0, Math.sin(ph + 1.2)) * 0.8 * walk;
        b.lowLegL.rotation.x = Math.max(0, Math.sin(ph + 1.2 + Math.PI)) * 0.8 * walk;
        b.hips.rotation.y = sw * 0.08 * walk;
      } else {
        // 옷자락이 물결치며 뒤로 끌림
        const drag = 0.15 * walk;
        b.robe1.rotation.x = Math.sin(t * 2 + seed) * 0.08 + drag;
        b.robe2.rotation.x = Math.sin(t * 2 + seed - 0.9) * 0.12 + drag;
        b.robe3.rotation.x = Math.sin(t * 2 + seed - 1.8) * 0.16 + drag;
        b.robe1.rotation.z = Math.sin(t * 1.3 + seed) * 0.06;
        b.robe2.rotation.z = Math.sin(t * 1.3 + seed - 0.8) * 0.09;
      }
      // 팔: 걸을 땐 다리와 반대로 흔들고, 가만히는 살짝 흔들흔들
      const armSw = float ? Math.sin(t * 1.6 + seed) * 0.12 : sw * 0.45 * walk;
      b.upArmR.rotation.x = armSw + breathe;
      b.upArmL.rotation.x = -armSw + breathe;
      b.upArmR.rotation.z = -0.06 - (float ? 0.15 : 0);
      b.upArmL.rotation.z = 0.06 + (float ? 0.15 : 0);
      b.lowArmR.rotation.x = -0.25 - (float ? 0.35 : 0);
      b.lowArmL.rotation.x = -0.25 - (float ? 0.35 : 0);
      // 공격: 오른팔(무기 든 손)을 치켜들었다가 내리친다 + 몸 비틀기
      if (wind > 0 || strike > 0) {
        b.upArmR.rotation.x = -2.3 * wind + 0.5 * strike * (1 - wind);
        b.upArmR.rotation.z = -0.3 * wind;
        b.lowArmR.rotation.x = -0.9 * wind - 0.1 * strike;
        b.upArmL.rotation.x = -0.3 * (wind + strike);
        b.spine.rotation.y = 0.35 * wind - 0.4 * strike;
        b.chest.rotation.x = -0.12 * wind + 0.18 * strike;
      }
      b.chest.rotation.x += breathe;
      b.head.rotation.y = look;
      b.head.rotation.x = -0.35 * hit + Math.sin(ph * 2) * 0.03 * walk;
      if (hit > 0) {
        b.upArmR.rotation.z -= 0.6 * hit;
        b.upArmL.rotation.z += 0.6 * hit;
        b.chest.rotation.x -= 0.2 * hit;
      }
    } else if (this.r.kind === 'toad') {
      // 뛰기: 뒷다리를 찼다가 모으고, 앞다리는 내밀기
      const hop = Math.abs(Math.sin(ph)) * walk;
      b.hLegR.rotation.x = hop * 0.7;
      b.hLegL.rotation.x = hop * 0.7;
      b.fLegR.rotation.x = -hop * 0.5 + Math.sin(t * 1.5 + seed) * 0.04;
      b.fLegL.rotation.x = -hop * 0.5 + Math.sin(t * 1.5 + seed + 1) * 0.04;
      b.chest.rotation.x = breathe * 1.5 - 0.15 * wind + 0.25 * strike;
      b.head.rotation.x = -0.25 * wind + 0.35 * strike - 0.3 * hit;
      b.head.rotation.y = look * 0.6;
      if (wind > 0 || strike > 0) {
        b.fLegR.rotation.x = -0.9 * strike;
        b.fLegL.rotation.x = -0.9 * strike;
      }
    } else {
      // 이무기: 목 마디마다 물결이 위로 타고 오른다. 공격은 뒤로 움츠렸다 앞으로 문다
      const n = this.defs.length - 1;
      for (let i = 0; i < n; i++) {
        const bone = b['n' + i];
        const u = i / Math.max(1, n - 1);
        bone.rotation.z = Math.sin(t * 1.8 + seed - i * 0.8) * (0.06 + 0.08 * u) * (1 + walk);
        bone.rotation.x = Math.sin(t * 1.3 + seed - i * 0.6) * 0.04 - 0.16 * wind + 0.2 * strike - 0.12 * hit;
      }
      b['n' + (n - 1)].rotation.y = look;
    }
  }
}
