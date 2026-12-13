import * as THREE from 'three';
import { FOLD_RANGE, type FieldWorld } from '../core/field';

/**
 * 근 기술 연출 (필드).
 * - 공 Q 「한 걸음 너머」: 사라진 자리 → 나타난 자리까지 하늘빛 잔상 알갱이 줄, 양 끝 땅에 퍼지는 고리
 * - 서리(심)의 홀림 표식: 홀린 몬스터 머리 위에 떠도는 연보라 여우불
 * 색은 근 색 그대로: 공 #6ac8ff · 심 #c08aff (story/chapter1 ROOT_INFO)
 */
const FOLD_COLOR = 0x6ac8ff;
const CHARM_COLOR = 0xc08aff;
/** 잔상이 남는 프레임 (60fps) */
const TRAIL_FRAMES = 26;
const TRAIL_DOTS = 9;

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

export class RootFx {
  readonly root = new THREE.Group();
  private tex = glowTexture();
  private dots: THREE.Sprite[] = [];
  private rings: THREE.Mesh[] = [];
  private charmMat: THREE.SpriteMaterial;
  private charms = new Map<number, THREE.Sprite>();

  constructor() {
    for (let i = 0; i < TRAIL_DOTS; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex, color: FOLD_COLOR, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      s.visible = false;
      this.dots.push(s);
      this.root.add(s);
    }
    for (let i = 0; i < 2; i++) {
      const r = new THREE.Mesh(
        new THREE.RingGeometry(0.3, 0.42, 36),
        new THREE.MeshBasicMaterial({ color: FOLD_COLOR, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
      );
      r.rotation.x = -Math.PI / 2;
      r.visible = false;
      this.rings.push(r);
      this.root.add(r);
    }
    this.charmMat = new THREE.SpriteMaterial({ map: this.tex, color: CHARM_COLOR, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  }

  update(world: FieldWorld, time: number) {
    // 거리 접기 잔상
    const fx = world.foldFx;
    const age = fx ? world.frame - fx.frame : Infinity;
    const on = age >= 0 && age < TRAIL_FRAMES;
    const k = on ? 1 - age / TRAIL_FRAMES : 0;
    const len = fx ? Math.hypot(fx.x1 - fx.x0, fx.z1 - fx.z0) : 0;
    for (let i = 0; i < this.dots.length; i++) {
      const s = this.dots[i];
      // 짧게 접혔으면 (적이 바로 앞) 알갱이도 적게
      s.visible = on && len > 0.4 && i < Math.ceil((len / FOLD_RANGE) * TRAIL_DOTS) + 2;
      if (!s.visible || !fx) continue;
      const t = i / (this.dots.length - 1);
      // 떠난 자리 쪽이 먼저 사라진다
      const fade = Math.max(0, Math.min(1, k * 1.6 - (1 - t) * 0.6));
      s.position.set(fx.x0 + (fx.x1 - fx.x0) * t, 0.75 + Math.sin(t * Math.PI) * 0.25, fx.z0 + (fx.z1 - fx.z0) * t);
      const size = 0.35 + 0.5 * fade;
      s.scale.set(size, size * 1.6, 1);
      (s.material as THREE.SpriteMaterial).opacity = fade * 0.9;
    }
    this.rings.forEach((r, i) => {
      r.visible = on && !!fx;
      if (!fx || !on) return;
      r.position.set(i ? fx.x1 : fx.x0, 0.04, i ? fx.z1 : fx.z0);
      r.scale.setScalar(1 + (1 - k) * 2.2);
      (r.material as THREE.MeshBasicMaterial).opacity = k * 0.8;
    });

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

  /** 서리가 달려가 홀리는 적의 앞자리 (거리를 접은 직후 잠깐). 없으면 null → 평소처럼 소녀를 따라간다 */
  seoriTarget(world: FieldWorld): { x: number; z: number; fx: number; fz: number } | null {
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
    this.charmMat.dispose();
    for (const s of this.dots) s.material.dispose();
    for (const r of this.rings) {
      r.geometry.dispose();
      (r.material as THREE.Material).dispose();
    }
    this.tex.dispose();
  }
}
