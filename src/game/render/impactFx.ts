import * as THREE from 'three';

/**
 * 차원 사냥 타격 연출 (2027-01-02 사용자 의견: 스킬 · 타격을 세련되고 타격감 있게).
 * 예전 SparkSystem(둥근 다각형 섬광)은 뭉툭해서, 차원에선 이것을 쓴다 (서울 · 대전은 그대로):
 * - 하얀 핵 섬광이 순간 크게 터졌다 줄어든다
 * - 맞은 방향으로 휘는 베기 궤적 (초승달 모양, 화면 기준으로 친 방향에 수직)
 * - 사방으로 튀는 가는 불꽃 줄기
 * - 치명타 · 묵직한 기술: 바닥에 퍼지는 충격파 고리 + 금빛 줄기 더
 * 모두 더하기 섞기(빛이 겹칠수록 밝아짐)로, 60fps 프레임 단위 수명.
 */

interface Fx {
  obj: THREE.Sprite | THREE.Mesh;
  mat: THREE.SpriteMaterial | THREE.MeshBasicMaterial;
  life: number;
  max: number;
  /** 수명 t(0→1) 에 따른 크기 · 위치 · 투명도 */
  step: (t: number, fx: Fx) => void;
}

function canvasTex(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d')!);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

let shared: { glow: THREE.Texture; streak: THREE.Texture; slash: THREE.Texture; ring: THREE.Texture } | null = null;
function textures() {
  if (shared) return shared;
  const glow = canvasTex(128, 128, (c) => {
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,255,255,0.85)');
    g.addColorStop(0.6, 'rgba(255,255,255,0.18)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  });
  // 가로로 긴 불꽃 줄기: 가운데가 밝고 양끝이 가늘게 사라진다
  const streak = canvasTex(128, 16, (c) => {
    const g = c.createLinearGradient(0, 0, 128, 0);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.55, 'rgba(255,255,255,1)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(0, 8);
    c.quadraticCurveTo(70, 1, 128, 8);
    c.quadraticCurveTo(70, 15, 0, 8);
    c.fill();
  });
  // 초승달 베기 궤적: 두 원의 차 (바깥 가장자리가 가장 밝다)
  const slash = canvasTex(256, 128, (c) => {
    const g = c.createLinearGradient(0, 0, 256, 0);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.5, 'rgba(255,255,255,1)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.beginPath();
    c.ellipse(128, 118, 124, 104, 0, Math.PI, 2 * Math.PI);
    c.ellipse(128, 128, 112, 84, 0, 2 * Math.PI, Math.PI, true);
    c.fill();
  });
  const ring = canvasTex(128, 128, (c) => {
    const g = c.createRadialGradient(64, 64, 40, 64, 64, 62);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.7, 'rgba(255,255,255,0.9)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  });
  shared = { glow, streak, slash, ring };
  return shared;
}

const easeOut = (t: number) => 1 - (1 - t) * (1 - t);

export interface ImpactInput {
  x: number;
  y: number;
  z: number;
  /** 친 쪽 위치 (베기 궤적 · 불꽃 방향) */
  fromX: number;
  fromZ: number;
  heavy: boolean;
  crit: boolean;
  /** 내가 맞았다 (붉은 섬광) */
  hurt: boolean;
  block?: boolean;
}

export class ImpactFx {
  private items: Fx[] = [];
  private right = new THREE.Vector3();
  private up = new THREE.Vector3();
  private planeGeo = new THREE.PlaneGeometry(1, 1);

  constructor(
    private scene: THREE.Scene,
    private camera: THREE.Camera,
  ) {}

  private sprite(tex: THREE.Texture, color: number, max: number, step: Fx['step']) {
    const mat = new THREE.SpriteMaterial({ map: tex, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false });
    const s = new THREE.Sprite(mat);
    s.renderOrder = 9;
    this.scene.add(s);
    const fx: Fx = { obj: s, mat, life: max, max, step };
    step(0, fx);
    this.items.push(fx);
    return s;
  }

  /** @returns 권장 화면 흔들림 세기와 방향 (화면 가로 · 세로) */
  spawn(e: ImpactInput): { shake: number; dx: number; dy: number; punch: number } {
    const T = textures();
    const big = e.heavy || e.crit;
    const core = e.block ? 0x9fd0ff : e.hurt ? 0xff6a5a : e.crit ? 0xffd36a : 0xfff4dc;
    const edge = e.block ? 0x4f9dff : e.hurt ? 0xff2a40 : e.crit ? 0xff8a1a : 0x7fe8ff;
    const pos = new THREE.Vector3(e.x, e.y, e.z);

    // 화면 기준 친 방향 (카메라 오른쪽 · 위 축으로 투영)
    this.camera.updateMatrixWorld();
    this.right.setFromMatrixColumn(this.camera.matrixWorld, 0);
    this.up.setFromMatrixColumn(this.camera.matrixWorld, 1);
    const dir = new THREE.Vector3(e.x - e.fromX, 0, e.z - e.fromZ);
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, -1);
    dir.normalize();
    let sx = dir.dot(this.right);
    let sy = dir.dot(this.up) + 0.25; // 살짝 위로 튀는 느낌
    const sl = Math.hypot(sx, sy) || 1;
    sx /= sl;
    sy /= sl;
    const ang = Math.atan2(sy, sx);

    // 1. 핵 섬광: 2프레임 만에 확 커졌다가 빠르게 줄며 사라진다
    const flash = big ? 1.25 : 0.9;
    this.sprite(T.glow, core, big ? 12 : 9, (t, fx) => {
      const k = t < 0.2 ? t / 0.2 : 1 - (t - 0.2) / 0.8;
      (fx.obj as THREE.Sprite).scale.setScalar(flash * (0.45 + 0.75 * k));
      fx.mat.opacity = Math.min(1, 1.6 * k);
      fx.obj.position.copy(pos);
    });
    if (e.block) return { shake: 0, dx: 0, dy: 0, punch: 0 };

    // 2. 베기 궤적: 친 방향에 수직으로 휘는 초승달이 친 방향으로 살짝 밀려나며 사라진다
    const slashLen = big ? 1.9 : 1.25;
    const tilt = (Math.random() - 0.5) * 0.7;
    this.sprite(T.slash, edge, big ? 14 : 10, (t, fx) => {
      const s = fx.obj as THREE.Sprite;
      const k = easeOut(t);
      s.scale.set(slashLen * (0.7 + 0.5 * k), slashLen * 0.5 * (1 - 0.5 * t), 1);
      (fx.mat as THREE.SpriteMaterial).rotation = ang - Math.PI / 2 + tilt;
      fx.mat.opacity = t < 0.15 ? 1 : 1 - (t - 0.15) / 0.85;
      s.position.copy(pos).addScaledVector(this.right, sx * 0.25 * k).addScaledVector(this.up, sy * 0.25 * k);
    });

    // 3. 불꽃 줄기: 친 방향 쪽으로 많이, 나머지는 사방으로. 빠르게 날아가며 가늘어진다
    const n = big ? 11 : 7;
    for (let i = 0; i < n; i++) {
      const spread = i < n * 0.6 ? 0.9 : Math.PI;
      const a = ang + (Math.random() - 0.5) * 2 * spread;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const dist = (big ? 1.2 : 0.8) * (0.6 + Math.random() * 0.6);
      const len = (big ? 0.75 : 0.5) * (0.6 + Math.random() * 0.6);
      const color = e.crit && i % 3 === 0 ? 0xffe27a : i % 2 ? core : edge;
      this.sprite(T.streak, color, 8 + Math.random() * 6, (t, fx) => {
        const s = fx.obj as THREE.Sprite;
        const k = easeOut(t);
        s.scale.set(len * (1 - 0.6 * t), 0.09 * (1 - t) + 0.02, 1);
        (fx.mat as THREE.SpriteMaterial).rotation = a;
        fx.mat.opacity = 1 - t * t;
        s.position.copy(pos).addScaledVector(this.right, ca * dist * k).addScaledVector(this.up, sa * dist * k);
      });
    }

    // 4. 치명타 · 묵직한 기술: 바닥 충격파 고리
    if (big) {
      const mat = new THREE.MeshBasicMaterial({ map: T.ring, color: edge, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
      const ring = new THREE.Mesh(this.planeGeo, mat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(e.x, 0.05, e.z);
      this.scene.add(ring);
      const fx: Fx = {
        obj: ring,
        mat,
        life: 18,
        max: 18,
        step: (t) => {
          ring.scale.setScalar(0.4 + 3.2 * easeOut(t));
          mat.opacity = 0.9 * (1 - t);
        },
      };
      fx.step(0, fx);
      this.items.push(fx);
    }

    const shake = e.hurt ? 0.11 : e.crit ? 0.085 : e.heavy ? 0.07 : 0.03;
    return { shake, dx: sx, dy: sy, punch: e.crit ? 1 : e.heavy ? 0.7 : e.hurt ? 0.5 : 0 };
  }

  update(dt: number) {
    const steps = dt * 60;
    this.items = this.items.filter((fx) => {
      fx.life -= steps;
      const t = Math.min(1, 1 - fx.life / fx.max);
      fx.step(t, fx);
      if (fx.life > 0) return true;
      this.scene.remove(fx.obj);
      fx.mat.dispose();
      return false;
    });
  }

  dispose() {
    for (const fx of this.items) {
      this.scene.remove(fx.obj);
      fx.mat.dispose();
    }
    this.items = [];
    this.planeGeo.dispose();
  }
}

/**
 * 주먹 · 발끝 빛 꼬리: 공격하는 팔다리 끝이 지나간 자리를 얇은 띠로 잠깐 남긴다.
 * 띠는 카메라를 향해 펴지고, 꼬리 쪽으로 가늘고 흐려진다.
 */
const TRAIL_N = 12;
export class SwingTrail {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private pts: { p: THREE.Vector3; age: number }[] = [];
  private pos: Float32Array;
  private alpha: Float32Array;
  private tmp = new THREE.Vector3();
  private side = new THREE.Vector3();
  private toCam = new THREE.Vector3();

  constructor(color = 0xbff4ff) {
    const geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(TRAIL_N * 2 * 3);
    this.alpha = new Float32Array(TRAIL_N * 2);
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1));
    const idx: number[] = [];
    for (let i = 0; i < TRAIL_N - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    geo.setIndex(idx);
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    // 꼭짓점마다 투명도 (꼬리 쪽으로 사라지게)
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float alpha;\nvarying float vAlpha;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvAlpha = alpha;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vAlpha;')
        .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( diffuse, opacity * vAlpha );');
    };
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 8;
    this.mesh.visible = false;
  }

  /** 다른 손발로 바꿀 때: 남은 꼬리를 지운다 (두 손 사이를 잇는 띠가 생기지 않게) */
  clear() {
    this.pts = [];
    this.mesh.visible = false;
  }

  /** @param tip 이번 프레임 팔다리 끝 위치 (null = 공격 중이 아님: 남은 꼬리만 사라진다) */
  update(tip: THREE.Vector3 | null, camera: THREE.Camera, dt: number, width = 0.09) {
    const steps = dt * 60;
    for (const q of this.pts) q.age += steps;
    if (tip) {
      const last = this.pts[0];
      if (!last || last.p.distanceToSquared(tip) > 1e-5) this.pts.unshift({ p: tip.clone(), age: 0 });
    }
    this.pts = this.pts.filter((q) => q.age < 9).slice(0, TRAIL_N);
    const n = this.pts.length;
    this.mesh.visible = n >= 2;
    if (n < 2) return;
    camera.getWorldPosition(this.toCam);
    for (let i = 0; i < TRAIL_N; i++) {
      const qi = Math.min(i, n - 1);
      const q = this.pts[qi];
      const nb = this.pts[qi < n - 1 ? qi + 1 : qi - 1];
      this.tmp.subVectors(nb.p, q.p);
      if (qi === n - 1) this.tmp.negate();
      this.side.subVectors(this.toCam, q.p).cross(this.tmp).normalize();
      const f = i < n ? 1 - i / (n - 1) : 0;
      const life = i < n ? Math.max(0, 1 - q.age / 9) : 0;
      const w = width * (0.25 + 0.75 * f) * life;
      this.pos.set([q.p.x + this.side.x * w, q.p.y + this.side.y * w, q.p.z + this.side.z * w], i * 6);
      this.pos.set([q.p.x - this.side.x * w, q.p.y - this.side.y * w, q.p.z - this.side.z * w], i * 6 + 3);
      const al = f * f * life;
      this.alpha[i * 2] = al;
      this.alpha[i * 2 + 1] = al;
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.geometry.attributes.alpha.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
