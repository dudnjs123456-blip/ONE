import * as THREE from 'three';
import { FOLD_RANGE, HOLD_FRAMES, READ_RADIUS, SCARE_RADIUS, SELF_DECOY, SKY_PULL_FRAMES, SKY_RADIUS, SKY_RING, SKY_TOTAL, type FieldWorld, type FoldFx, type SkyFx } from '../core/field';
import type { Fighter } from '../core/fighter';
import type { Monster } from '../core/field';

/**
 * 근 기술 연출 (필드).
 * - 공 Q 「한 걸음 너머」: 사라진 자리 → 나타난 자리까지 하늘빛 잔상 알갱이 줄, 양 끝 땅에 퍼지는 고리
 * - 공 W 「접힌 틈」: 앞 120° 를 감싸는 휘어진 하늘빛 막 (흘리는 순간 번쩍)
 * - 공 E 「건너뛰기」: 같은 잔상 + 도착한 자리에서 서리 꼬리를 따라 퍼지는 연보라 여우불
 * - 공 R 「접힌 하늘」: 둘레 7m 땅 고리가 가운데로 오므라들며 하늘빛 줄이 빨려 들고, 발차기 동안 모인 적 위로 연보라 여우불이 돈다
 * - 서리(심)의 홀림 표식: 홀린 몬스터 머리 위에 떠도는 연보라 여우불
 * - 심 A 「홀림」: 멈춰 선 적의 허리를 감고 도는 여우불 넷 + 발밑 연보라 고리
 * - 심 D 「읽기」: 소녀 둘레 8m 옅은 고리, 읽힌 적 가슴의 약점 불빛, 공격을 준비하는 적 앞 땅에 붉은 부채꼴 (곧 날아올 공격)
 * 색은 근 색 그대로: 공 #6ac8ff · 심 #c08aff (story/chapter1 ROOT_INFO)
 */
const FOLD_COLOR = 0x6ac8ff;
const CHARM_COLOR = 0xc08aff;
/** 잔상이 남는 프레임 (60fps) */
const TRAIL_FRAMES = 26;
const TRAIL_DOTS = 9;

/** 휘어진 공간 막: 세로로 흐르는 물결 무늬, 가장자리로 갈수록 옅다 */
function wardMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: { uColor: { value: new THREE.Color(FOLD_COLOR) }, uTime: { value: 0 }, uPower: { value: 0 }, uFlash: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uTime;
      void main() {
        vUv = uv;
        vec3 p = position;
        p.xz *= 1.0 + 0.05 * sin(uv.y * 9.0 + uTime * 11.0);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform vec3 uColor;
      uniform float uTime;
      uniform float uPower;
      uniform float uFlash;
      void main() {
        float edge = smoothstep(0.0, 0.22, vUv.x) * smoothstep(1.0, 0.78, vUv.x) * smoothstep(0.0, 0.15, vUv.y) * smoothstep(1.0, 0.7, vUv.y);
        float bend = vUv.x + 0.08 * sin(vUv.y * 7.0 + uTime * 8.0);
        float lines = pow(0.5 + 0.5 * sin(bend * 42.0 - uTime * 14.0), 6.0);
        float a = edge * (0.16 + 0.55 * lines + uFlash * 0.7) * uPower;
        gl_FragColor = vec4(mix(uColor, vec3(1.0), uFlash * 0.6), a);
      }
    `,
  });
}

function glowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 꼬리가 휩쓰는 여우불 수 */
const SWEEP_DOTS = 10;

/** 거리 접기 잔상 한 벌: 떠난 자리 → 닿은 자리 알갱이 줄, 양 끝 고리, (E) 도착 둘레로 퍼지는 여우불 */
class FoldTrail {
  readonly root = new THREE.Group();
  private dots: THREE.Sprite[] = [];
  private sweep: THREE.Sprite[] = [];
  private rings: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>[] = [];

  constructor(tex: THREE.Texture) {
    const sprite = (color: number, list: THREE.Sprite[]) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      list.push(s);
      this.root.add(s);
    };
    for (let i = 0; i < TRAIL_DOTS; i++) sprite(FOLD_COLOR, this.dots);
    for (let i = 0; i < SWEEP_DOTS; i++) sprite(CHARM_COLOR, this.sweep);
    for (let i = 0; i < 2; i++) {
      const r = new THREE.Mesh(
        new THREE.RingGeometry(0.3, 0.42, 36),
        new THREE.MeshBasicMaterial({ color: FOLD_COLOR, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
      );
      r.rotation.x = -Math.PI / 2;
      this.rings.push(r);
      this.root.add(r);
    }
  }

  update(fx: FoldFx, age: number, time: number) {
    const on = age >= 0 && age < TRAIL_FRAMES;
    this.root.visible = on;
    if (!on) return;
    const k = 1 - age / TRAIL_FRAMES;
    const len = Math.hypot(fx.x1 - fx.x0, fx.z1 - fx.z0);
    this.dots.forEach((s, i) => {
      // 짧게 접혔으면 (적이 바로 앞) 알갱이도 적게
      s.visible = len > 0.4 && i < Math.ceil((len / FOLD_RANGE) * TRAIL_DOTS) + 2;
      const t = i / (this.dots.length - 1);
      // 떠난 자리 쪽이 먼저 사라진다
      const fade = Math.max(0, Math.min(1, k * 1.6 - (1 - t) * 0.6));
      s.position.set(fx.x0 + (fx.x1 - fx.x0) * t, 0.75 + Math.sin(t * Math.PI) * 0.25, fx.z0 + (fx.z1 - fx.z0) * t);
      const size = 0.35 + 0.5 * fade;
      s.scale.set(size, size * 1.6, 1);
      s.material.opacity = fade * 0.9;
    });
    this.rings.forEach((r, i) => {
      r.position.set(i ? fx.x1 : fx.x0, 0.04, i ? fx.z1 : fx.z0);
      r.scale.setScalar(1 + (1 - k) * 2.2);
      r.material.opacity = k * 0.8;
    });
    // 꼬리가 한 바퀴 돌며 여우불을 겁주는 거리까지 흩뿌린다
    const out = 1 - k * k;
    this.sweep.forEach((s, i) => {
      s.visible = !!fx.scare;
      const a = (i / SWEEP_DOTS) * Math.PI * 2 + out * 1.8;
      const r = 0.4 + (SCARE_RADIUS - 0.4) * out;
      s.position.set(fx.x1 + Math.cos(a) * r, 0.35 + Math.sin(time * 12 + i) * 0.08, fx.z1 + Math.sin(a) * r);
      const size = 0.3 + 0.35 * k;
      s.scale.set(size, size * 1.4, 1);
      s.material.opacity = Math.min(1, k * 1.6) * 0.95;
    });
  }

  dispose() {
    for (const s of [...this.dots, ...this.sweep]) s.material.dispose();
    for (const r of this.rings) {
      r.geometry.dispose();
      r.material.dispose();
    }
  }
}

/** 홀린 적을 감는 여우불 수 */
const BIND_WISPS = 4;
const WARN_COLOR = 0xff5a5a;
const WEAK_COLOR = 0xfff0b0;

/** 서리 A 홀림: 멈춰 선 적 하나를 감는 여우불 + 발밑 고리 */
class HoldBind {
  readonly root = new THREE.Group();
  private ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private wisps: THREE.Sprite[] = [];

  constructor(tex: THREE.Texture) {
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(0.82, 0.9, 48),
      new THREE.MeshBasicMaterial({ color: CHARM_COLOR, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
    );
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.05;
    this.root.add(this.ring);
    for (let i = 0; i < BIND_WISPS; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: CHARM_COLOR, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      this.wisps.push(sp);
      this.root.add(sp);
    }
  }

  /** left = 남은 프레임 */
  update(m: Monster, left: number, time: number) {
    const f = m.fighter;
    const sc = m.type.scale;
    this.root.position.set(f.x, 0, f.z);
    const age = HOLD_FRAMES - left;
    // 처음엔 넓게 날아들어 감기고, 끝나 갈수록 느슨해지며 옅어진다
    const wrap = Math.min(1, age / 14);
    const fade = Math.min(1, left / 20);
    const r = (1.6 - 0.95 * wrap) * sc;
    this.ring.scale.setScalar(sc * (1 + 0.06 * Math.sin(time * 8)));
    this.ring.material.opacity = 0.6 * wrap * fade;
    this.wisps.forEach((sp, i) => {
      const a = (i / BIND_WISPS) * Math.PI * 2 + time * 4.5;
      const y = (0.7 + 0.5 * ((i % 2) * 2 - 1) * Math.sin(time * 3 + i)) * sc;
      sp.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
      const size = 0.3 + 0.08 * Math.sin(time * 11 + i);
      sp.scale.set(size, size * 1.3, 1);
      sp.material.opacity = 0.95 * fade;
    });
  }

  dispose() {
    this.ring.geometry.dispose();
    this.ring.material.dispose();
    for (const sp of this.wisps) sp.material.dispose();
  }
}

/** 서리 D 읽기: 읽힌 적 하나의 약점 불빛 + 공격 준비 부채꼴 */
class ReadMark {
  readonly root = new THREE.Group();
  private weak: THREE.Sprite;
  private warn: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;

  constructor(tex: THREE.Texture, warnGeo: THREE.CircleGeometry) {
    // 약점 불빛은 몸에 가려지지 않게 (늘 보인다)
    this.weak = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: WEAK_COLOR, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending }));
    this.weak.renderOrder = 5;
    this.root.add(this.weak);
    this.warn = new THREE.Mesh(warnGeo, new THREE.MeshBasicMaterial({ color: WARN_COLOR, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    this.warn.rotation.x = -Math.PI / 2;
    this.warn.position.y = 0.04;
    this.root.add(this.warn);
  }

  update(m: Monster, time: number, fade: number) {
    const f = m.fighter;
    const sc = m.type.scale;
    this.root.position.set(f.x, 0, f.z);
    const pulse = 0.3 + 0.07 * Math.sin(time * 9 + m.id);
    this.weak.position.set(f.fx * 0.25 * sc, 1.1 * sc, f.fz * 0.25 * sc);
    this.weak.scale.set(pulse, pulse, 1);
    this.weak.material.opacity = 0.9 * fade;
    // 공격 준비 중이면: 보는 쪽 땅에 사거리만큼 붉은 부채꼴. 발이 나갈 때가 가까울수록 진해진다
    const mv = f.move;
    const winding = f.state === 'attack' && !!mv && f.frame < mv.startup;
    this.warn.visible = winding;
    if (winding && mv) {
      const len = (mv.range + 0.5) * Math.max(1, sc * 0.8);
      this.warn.scale.setScalar(len);
      // 원판 조각의 가운데가 +X → 보는 쪽(fx, fz)으로 돌린다 (눕힌 뒤 z 회전 = 땅에서 y 회전)
      this.warn.rotation.z = Math.atan2(-f.fz, f.fx);
      this.warn.material.opacity = (0.25 + 0.45 * (f.frame / Math.max(1, mv.startup))) * fade;
    }
  }

  dispose() {
    this.weak.material.dispose();
    this.warn.material.dispose();
  }
}

/** 접힌 하늘에서 빨려 드는 줄 수 · 도는 여우불 수 */
const SKY_STREAKS = 16;
const SKY_WISPS = 6;

/** 접힌 하늘 한 벌: 오므라드는 땅 고리 + 빨려 드는 하늘빛 줄 → 모인 적 위를 도는 여우불 */
class SkyRing {
  readonly root = new THREE.Group();
  private ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private streaks: THREE.Sprite[] = [];
  private wisps: THREE.Sprite[] = [];

  constructor(tex: THREE.Texture) {
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(0.965, 1, 72),
      new THREE.MeshBasicMaterial({ color: FOLD_COLOR, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
    );
    this.ring.rotation.x = -Math.PI / 2;
    this.root.add(this.ring);
    const sprite = (color: number, list: THREE.Sprite[]) => {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      list.push(sp);
      this.root.add(sp);
    };
    for (let i = 0; i < SKY_STREAKS; i++) sprite(FOLD_COLOR, this.streaks);
    for (let i = 0; i < SKY_WISPS; i++) sprite(CHARM_COLOR, this.wisps);
  }

  update(fx: SkyFx, age: number, time: number) {
    const on = age >= 0 && age < SKY_TOTAL;
    this.root.visible = on;
    if (!on) return;
    this.root.position.set(fx.cx, 0, fx.cz);
    const pull = Math.min(1, age / SKY_PULL_FRAMES);
    const e = 1 - (1 - pull) * (1 - pull);
    // 땅 고리: 7m 에서 모인 원까지 오므라들고, 발차기 동안엔 작게 맥박친다
    const r = SKY_RADIUS + (SKY_RING + 0.35 - SKY_RADIUS) * e;
    const beat = age > SKY_PULL_FRAMES ? 1 + 0.12 * Math.sin(age * 0.6) : 1;
    this.ring.position.y = 0.05;
    this.ring.scale.setScalar(r * beat);
    const fadeEnd = Math.max(0, Math.min(1, (SKY_TOTAL - age) / 20));
    this.ring.material.opacity = (0.35 + 0.5 * e) * fadeEnd;
    // 빨려 드는 줄: 끌어모으는 동안만
    this.streaks.forEach((sp, i) => {
      sp.visible = age < SKY_PULL_FRAMES + 6;
      const a = (i / SKY_STREAKS) * Math.PI * 2 + i * 0.37;
      const t = (pull * 1.4 + (i % 4) * 0.21) % 1;
      const rr = SKY_RADIUS * (1 - t) + SKY_RING * t;
      sp.position.set(Math.cos(a) * rr, 0.25 + (i % 3) * 0.35, Math.sin(a) * rr);
      sp.scale.set(0.5 - t * 0.25, 0.22, 1);
      sp.material.opacity = Math.sin(t * Math.PI) * 0.9;
    });
    // 서리의 여우불: 모이기 시작하면 위로 떠올라 돌고, 다 차고 나면 흩어진다
    const rise = Math.max(0, Math.min(1, (age - SKY_PULL_FRAMES * 0.5) / 20));
    this.wisps.forEach((sp, i) => {
      const a = (i / SKY_WISPS) * Math.PI * 2 + time * 3.2;
      const out = 1 + (1 - fadeEnd) * 1.5;
      sp.position.set(Math.cos(a) * 1.05 * out, 1.3 + rise * 0.4 + Math.sin(time * 7 + i) * 0.1, Math.sin(a) * 1.05 * out);
      const size = 0.32 + 0.12 * Math.sin(time * 10 + i);
      sp.scale.set(size, size * 1.4, 1);
      sp.material.opacity = rise * fadeEnd * 0.95;
    });
  }

  dispose() {
    this.ring.geometry.dispose();
    this.ring.material.dispose();
    for (const sp of [...this.streaks, ...this.wisps]) sp.material.dispose();
  }
}

export class RootFx {
  readonly root = new THREE.Group();
  private tex = glowTexture();
  /** 사람마다 거리 접기 잔상 하나 */
  private trails = new Map<Fighter, FoldTrail>();
  /** 사람마다 접힌 하늘 하나 */
  private skies = new Map<Fighter, SkyRing>();
  private binds = new Map<number, HoldBind>();
  private reads = new Map<number, ReadMark>();
  /** 앞 90° 부채꼴 (가운데가 +X) */
  private warnGeo = new THREE.CircleGeometry(1, 24, -Math.PI / 4, Math.PI / 2);
  private readRing: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private readPower = 0;
  private charmMat: THREE.SpriteMaterial;
  private charms = new Map<number, THREE.Sprite>();
  /** 사람마다 공간 막 하나 (+Z 쪽이 앞) */
  private wardGeo = new THREE.CylinderGeometry(0.95, 0.85, 1.7, 28, 6, true, -Math.PI / 3, (Math.PI * 2) / 3);
  private wards = new Map<Fighter, { mesh: THREE.Mesh<THREE.CylinderGeometry, THREE.ShaderMaterial>; power: number }>();

  constructor() {
    this.charmMat = new THREE.SpriteMaterial({ map: this.tex, color: CHARM_COLOR, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.readRing = new THREE.Mesh(
      new THREE.RingGeometry(0.985, 1, 96),
      new THREE.MeshBasicMaterial({ color: CHARM_COLOR, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
    );
    this.readRing.rotation.x = -Math.PI / 2;
    this.readRing.visible = false;
    this.root.add(this.readRing);
  }

  update(world: FieldWorld, time: number) {
    this.updateTrails(world, time);
    this.updateWards(world, time);
    this.updateSkies(world, time);
    this.updateBinds(world, time);
    this.updateReads(world, time);

    // 홀림 표식: 머리 위 연보라 여우불 (홀림이 끝나 가면 깜빡인다)
    const alive = new Set<number>();
    for (const m of world.monsters) {
      const left = m.charmUntil - world.frame;
      if (left <= 0 || m.fighter.hp <= 0) continue;
      alive.add(m.id);
      let s = this.charms.get(m.id);
      if (!s) {
        s = new THREE.Sprite(this.charmMat.clone());
        this.charms.set(m.id, s);
        this.root.add(s);
      }
      const f = m.fighter;
      const bob = Math.sin(time * 5 + m.id) * 0.08;
      s.position.set(f.x, 1.75 * m.type.scale + 0.35 + bob, f.z);
      const pulse = 0.42 + Math.sin(time * 9 + m.id) * 0.06;
      s.scale.set(pulse, pulse * 1.35, 1);
      const blink = left < 60 ? (Math.sin(time * 24) > 0 ? 1 : 0.25) : 1;
      (s.material as THREE.SpriteMaterial).opacity = 0.95 * blink;
    }
    for (const [id, s] of this.charms) {
      if (alive.has(id)) continue;
      this.root.remove(s);
      s.material.dispose();
      this.charms.delete(id);
    }
  }

  private updateTrails(world: FieldWorld, time: number) {
    const folds = new Map<Fighter, FoldFx>();
    if (world.foldFx) folds.set(world.player, world.foldFx);
    for (const h of world.hunters.values()) if (h.fold && world.seesHunter(h)) folds.set(h.fighter, h.fold);
    for (const [f, fx] of folds) {
      let t = this.trails.get(f);
      if (!t) {
        if (world.frame - fx.frame >= TRAIL_FRAMES) continue;
        t = new FoldTrail(this.tex);
        this.trails.set(f, t);
        this.root.add(t.root);
      }
      t.update(fx, world.frame - fx.frame, time);
    }
    for (const [f, t] of this.trails) {
      if (folds.has(f)) continue;
      this.root.remove(t.root);
      t.dispose();
      this.trails.delete(f);
    }
  }

  private updateSkies(world: FieldWorld, time: number) {
    const list = new Map<Fighter, SkyFx>();
    if (world.skyFx) list.set(world.player, world.skyFx);
    for (const h of world.hunters.values()) if (h.sky && world.seesHunter(h)) list.set(h.fighter, h.sky);
    for (const [f, fx] of list) {
      let r = this.skies.get(f);
      if (!r) {
        r = new SkyRing(this.tex);
        this.skies.set(f, r);
        this.root.add(r.root);
      }
      r.update(fx, world.frame - fx.frame, time);
    }
    // 끝난 하늘은 치운다 (끝나기 전 20프레임 동안 흩어지며 옅어진다)
    for (const [f, r] of this.skies) {
      if (list.has(f)) continue;
      this.root.remove(r.root);
      r.dispose();
      this.skies.delete(f);
    }
  }

  private updateBinds(world: FieldWorld, time: number) {
    const alive = new Set<number>();
    for (const m of world.monsters) {
      if (!world.isHeld(m)) continue;
      alive.add(m.id);
      let b = this.binds.get(m.id);
      if (!b) {
        b = new HoldBind(this.tex);
        this.binds.set(m.id, b);
        this.root.add(b.root);
      }
      b.update(m, Math.min(HOLD_FRAMES, m.holdUntil - world.frame), time);
    }
    for (const [id, b] of this.binds) {
      if (alive.has(id)) continue;
      this.root.remove(b.root);
      b.dispose();
      this.binds.delete(id);
    }
  }

  private updateReads(world: FieldWorld, time: number) {
    const left = world.readUntil - world.frame;
    const reading = world.isReading;
    const fade = reading ? Math.min(1, left / 30) : 0;
    // 둘레 고리: 처음에 크게 퍼져 8m 에 자리 잡는다
    this.readPower += ((reading ? 1 : 0) - this.readPower) * 0.2;
    this.readRing.visible = this.readPower > 0.02;
    if (this.readRing.visible) {
      const p = world.player;
      this.readRing.position.set(p.x, 0.04, p.z);
      this.readRing.scale.setScalar(READ_RADIUS * (0.6 + 0.4 * this.readPower));
      this.readRing.material.opacity = 0.5 * this.readPower * (0.8 + 0.2 * Math.sin(time * 4));
    }
    const alive = new Set<number>();
    for (const m of world.monsters) {
      if (!world.isRead(m)) continue;
      alive.add(m.id);
      let r = this.reads.get(m.id);
      if (!r) {
        r = new ReadMark(this.tex, this.warnGeo);
        this.reads.set(m.id, r);
        this.root.add(r.root);
      }
      r.update(m, time, fade);
    }
    for (const [id, r] of this.reads) {
      if (alive.has(id)) continue;
      this.root.remove(r.root);
      r.dispose();
      this.reads.delete(id);
    }
  }

  private updateWards(world: FieldWorld, time: number) {
    const on = new Set<Fighter>();
    if (world.isWarding) on.add(world.player);
    for (const h of world.hunters.values()) if (h.warding && h.target && world.seesHunter(h)) on.add(h.fighter);
    const sinceHit = world.frame - world.wardHitFrame;
    for (const f of on) {
      if (this.wards.has(f)) continue;
      const mesh = new THREE.Mesh(this.wardGeo, wardMaterial());
      this.wards.set(f, { mesh, power: 0 });
      this.root.add(mesh);
    }
    for (const [f, w] of this.wards) {
      // 확 펼쳐졌다가 스르르 사라진다
      w.power += ((on.has(f) ? 1 : 0) - w.power) * (on.has(f) ? 0.35 : 0.16);
      if (!on.has(f) && w.power < 0.02) {
        this.root.remove(w.mesh);
        w.mesh.material.dispose();
        this.wards.delete(f);
        continue;
      }
      w.mesh.position.set(f.x, f.y + 0.95, f.z);
      w.mesh.rotation.y = Math.atan2(f.fx, f.fz);
      w.mesh.scale.setScalar(0.75 + 0.25 * w.power);
      const u = w.mesh.material.uniforms;
      u.uTime.value = time;
      u.uPower.value = w.power;
      u.uFlash.value = f === world.player && sinceHit >= 0 && sinceHit < 14 ? 1 - sinceHit / 14 : 0;
    }
  }

  /** 서리가 달려가는 자리: 흘린 직후엔 환영 곁, 거리를 접어 찬 직후엔 맞은 적 앞. 없으면 null → 평소처럼 소녀를 따라간다 */
  seoriTarget(world: FieldWorld): { x: number; z: number; fx: number; fz: number } | null {
    // 접힌 하늘: 모인 적들 너머에서 여우불을 돌린다
    const sk = world.skyFx;
    if (sk) {
      const p = world.player;
      const dx = sk.cx - p.x;
      const dz = sk.cz - p.z;
      const d = Math.max(0.01, Math.hypot(dx, dz));
      return { x: sk.cx + (dx / d) * 1.2, z: sk.cz + (dz / d) * 1.2, fx: -dx / d, fz: -dz / d };
    }
    const dc = world.decoys.get(SELF_DECOY);
    if (dc && world.frame - dc.born < 70) return dc.fighter;
    // 홀림: 멈춰 세운 적 곁에서 노려본다 (홀림이 이어지는 동안)
    const ho = world.holdFx;
    const held = ho && world.monsters.find((x) => x.id === ho.mid);
    if (held && world.isHeld(held) && world.frame - ho.frame < HOLD_FRAMES) {
      const f = held.fighter;
      const p = world.player;
      const dx = f.x - p.x;
      const dz = f.z - p.z;
      const d = Math.max(0.01, Math.hypot(dx, dz));
      // 거리 접기 직후처럼 적 너머를 목표로 준다 (따라가기 계산이 '뒤쪽 옆'에 서므로 실제로는 적 곁에 선다)
      return { x: f.x + (dx / d) * 0.6, z: f.z + (dz / d) * 0.6, fx: -dx / d, fz: -dz / d };
    }
    const fx = world.foldFx;
    if (!fx || fx.mid === null || world.frame - fx.frame > 50) return null;
    const m = world.monsters.find((x) => x.id === fx.mid);
    if (!m || m.fighter.hp <= 0) return null;
    const f = m.fighter;
    // 소녀 반대쪽 옆에서 적을 노려본다 (따라가기 계산이 '뒤쪽 옆'에 서므로 적 너머를 목표로 준다)
    const dx = f.x - fx.x1;
    const dz = f.z - fx.z1;
    const d = Math.max(0.01, Math.hypot(dx, dz));
    return { x: f.x + (dx / d) * 0.6, z: f.z + (dz / d) * 0.6, fx: -dx / d, fz: -dz / d };
  }

  dispose() {
    for (const s of this.charms.values()) s.material.dispose();
    this.charms.clear();
    for (const w of this.wards.values()) w.mesh.material.dispose();
    this.wards.clear();
    this.wardGeo.dispose();
    this.charmMat.dispose();
    for (const t of this.trails.values()) t.dispose();
    this.trails.clear();
    for (const r of this.skies.values()) r.dispose();
    this.skies.clear();
    for (const b of this.binds.values()) b.dispose();
    this.binds.clear();
    for (const r of this.reads.values()) r.dispose();
    this.reads.clear();
    this.warnGeo.dispose();
    this.readRing.geometry.dispose();
    this.readRing.material.dispose();
    this.tex.dispose();
  }
}
