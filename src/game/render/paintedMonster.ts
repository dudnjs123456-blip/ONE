import * as THREE from 'three';
import type { Fighter } from '../core/fighter';
import type { FrameClock } from './clock';
import type { CharacterView } from './mannequin';
import { MONSTER_RIG, MonsterSkeleton } from './monsterRig';
import { loadMonsterBody, monsterBodyMaterial, monsterOutlineMaterial, type MonsterBody } from './monsterBody3d';

/**
 * 그림 몬스터: 사람 인형 대신 Firefly 로 뽑은 앞 · 옆 · 뒤 세 방향 그림(public/field/monsters/<id>-<방향>.webp)을 세운다.
 * 납작한 2D 판처럼 보이지 않게 프롤로그 그림자 짐승과 같은 입체 그림판 기법을 쓴다:
 *   - 높이 지도(-height)로 판을 실제로 부풀리고 표면 지도(-normal)로 해 · 하늘빛을 받는다 (scripts/relief-maps.py)
 *   - 카메라가 몸을 보는 각도(앞 · 옆 · 뒤)에 맞는 그림을 고르고, 사이는 두 장을 겹쳐 부드럽게 넘긴다
 *   - 판은 몸 방향에 서고 카메라 쪽으로는 30% 만 돈다 → 비스듬히 보면 부풀린 두께가 드러난다
 * 움직임은 철권 엔진 상태(Fighter.state · frame · move)를 읽어 몸 앞쪽 기준으로 기울이고 밀고 늘여서 낸다:
 *   걷기 = 통통 튀기 · 공격 = 뒤로 젖혔다가(발생) 앞으로 덮치기(지속) · 맞음 = 하얗게 번쩍 + 떨림 ·
 *   다운 · 쓰러짐 = 뒤로 넘어감 · 일어나기 = 다시 섬 · 가만히 = 숨쉬기
 * 원본 · 프롬프트는 art/library/monster/<id>/.
 */

type View = 'front' | 'side' | 'back';

export interface MonsterArt {
  /** 방향별 그림 가로/세로 */
  aspect: Record<View, number>;
  /** 옆 그림 속 몬스터가 화면 왼쪽을 보면 true */
  sideFacesLeft: boolean;
  /** 몸 크기 1 일 때 그림 높이 (월드 단위, 사람 ≈ 2) */
  height: number;
}

/** 그림이 있는 몬스터 (없는 몬스터는 예전처럼 사람 인형) */
export const MONSTER_ART: Partial<Record<string, MonsterArt>> = {
  goblin: { aspect: { front: 390 / 625, side: 351 / 622, back: 390 / 616 }, sideFacesLeft: true, height: 2.0 },
  bandit: { aspect: { front: 316 / 698, side: 428 / 701, back: 316 / 696 }, sideFacesLeft: true, height: 1.9 },
  ogre: { aspect: { front: 438 / 675, side: 476 / 674, back: 431 / 674 }, sideFacesLeft: false, height: 2.0 },
  darkKnight: { aspect: { front: 374 / 691, side: 508 / 687, back: 345 / 686 }, sideFacesLeft: true, height: 1.9 },
  // 강변 갈대밭
  reedCrab: { aspect: { front: 465 / 625, side: 288 / 625, back: 439 / 618 }, sideFacesLeft: true, height: 2.0 },
  bogToad: { aspect: { front: 423 / 442, side: 370 / 454, back: 412 / 446 }, sideFacesLeft: true, height: 1.5 },
  mistWraith: { aspect: { front: 394 / 653, side: 360 / 644, back: 388 / 647 }, sideFacesLeft: true, height: 2.1 },
  riverSerpent: { aspect: { front: 385 / 565, side: 444 / 556, back: 387 / 554 }, sideFacesLeft: true, height: 2.1 },
};

interface Maps { map: THREE.Texture; height: THREE.Texture; normal: THREE.Texture }
const texCache = new Map<string, Maps>();
function artMaps(id: string, v: View): Maps {
  const key = `${id}-${v}`;
  let t = texCache.get(key);
  if (!t) {
    const loader = new THREE.TextureLoader();
    const load = (url: string, color: boolean) => {
      const x = loader.load(url);
      if (color) x.colorSpace = THREE.SRGBColorSpace;
      x.anisotropy = 4;
      return x;
    };
    const base = `/field/monsters/${key}`;
    t = { map: load(`${base}.webp`, true), height: load(`${base}-height.webp`, false), normal: load(`${base}-normal.webp`, false) };
    texCache.set(key, t);
  }
  return t;
}

let shadowTex: THREE.Texture | null = null;
function blobShadow(): THREE.Texture {
  if (shadowTex) return shadowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(0,0,0,0.55)');
  grd.addColorStop(0.6, 'rgba(0,0,0,0.3)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  shadowTex = new THREE.CanvasTexture(c);
  return shadowTex;
}

/** 카메라가 위에서 내려다보니 판을 조금 뒤로 눕힌다 */
const LEAN_BACK = -0.12;
/** 그림을 부풀리는 최대 두께 (그림 높이 대비) — 앞면은 앞으로, 뒷면은 BACK_THICK 비율만큼 뒤로 → 두꺼운 덩어리 */
const THICK = 0.16;
const BACK_THICK = 0.8;
/** 높이 지도를 이 지수로 눌러 가장자리부터 빨리 솟게 한다 (1 = 그대로, 작을수록 둥근 덩어리) */
const ROUND = 0.55;

/** 판 가장자리가 칼날처럼 얇지 않게: 높이를 둥글게 펴고, 낮은 가장자리는 살짝 어둡게 (둥근 몸의 그늘) */
function roundRelief(shader: { vertexShader: string; fragmentShader: string }, shade: boolean) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying float vRelief;')
    .replace(
      '#include <displacementmap_vertex>',
      `#ifdef USE_DISPLACEMENTMAP
        vRelief = texture2D( displacementMap, vDisplacementMapUv ).x;
        transformed += normalize( objectNormal ) * ( pow( vRelief, ${ROUND.toFixed(2)} ) * displacementScale + displacementBias );
      #endif`,
    );
  if (shade) {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vRelief;')
      .replace('#include <map_fragment>', '#include <map_fragment>\n  diffuseColor.rgb *= mix( 0.7, 1.0, smoothstep( 0.0, 0.4, vRelief ) );');
  }
}
/** 판이 카메라 쪽으로 따라 도는 비율 */
const FOLLOW = 0.3;
const ease = (t: number) => t * t * (3 - 2 * t);
const wrap = (x: number) => {
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
};
const sm = (a: number, b: number, x: number) => ease(Math.min(1, Math.max(0, (x - a) / (b - a))));

export class PaintedMonster implements CharacterView {
  readonly root = new THREE.Group();
  casual?: boolean;
  /** 몸 방향 + 발밑 축 (기울이기 · 넘어지기) */
  private pivot = new THREE.Group();
  /** 그림 두 장 (지금 방향 + 넘어가는 방향) — 한 장마다 앞면 · 뒷면 두 겹 */
  private planes: THREE.Group[] = [];
  private backs: THREE.Mesh[] = [];
  private mats: THREE.MeshStandardMaterial[] = [];
  private depths: THREE.MeshDepthMaterial[] = [];
  private geo: THREE.PlaneGeometry;
  private backGeo: THREE.PlaneGeometry;
  private maps: Record<View, Maps>;
  private shadow: THREE.Mesh;
  private yaw = 0;
  private fall = 0;
  /** 3D 몸 (있으면 그림판 대신) */
  private body: THREE.Group | null = null;
  private bodyMats: THREE.Material[] = [];
  private bodyMain: THREE.MeshStandardMaterial | null = null;
  private rig: MonsterSkeleton | null = null;
  private walkAmt = 0;
  private walkPh = 0;
  private disposed = false;

  constructor(
    private id: string,
    private art: MonsterArt,
    private camera: THREE.Camera,
  ) {
    this.maps = { front: artMaps(id, 'front'), side: artMaps(id, 'side'), back: artMaps(id, 'back') };
    const h = art.height;
    this.geo = new THREE.PlaneGeometry(1, 1, 40, 64);
    this.geo.translate(0, 0.5, 0);
    // 뒷면: 뒤로 돌린 판에 그림을 좌우로 뒤집어 붙여 앞면과 윤곽이 딱 겹치게 → 앞뒤로 부푼 한 덩어리
    this.backGeo = new THREE.PlaneGeometry(1, 1, 40, 64);
    this.backGeo.rotateY(Math.PI);
    this.backGeo.translate(0, 0.5, 0);
    const uv = this.backGeo.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setX(k, 1 - uv.getX(k));
    for (let i = 0; i < 2; i++) {
      const t = this.maps.front;
      const m = new THREE.MeshStandardMaterial({
        map: t.map,
        displacementMap: t.height,
        displacementScale: THICK * h,
        normalMap: t.normal,
        normalScale: new THREE.Vector2(1.1, 1.1),
        // 장면 빛(해 · 달 · 하늘)을 받는 게 기본, 밤에도 알아볼 만큼만 그림 자체가 살짝 빛난다
        emissive: 0xffffff,
        emissiveMap: t.map,
        emissiveIntensity: 0.12,
        roughness: 0.85,
        metalness: 0,
        transparent: true,
        alphaTest: 0.35,
        side: THREE.FrontSide,
      });
      m.onBeforeCompile = (sh) => roundRelief(sh, true);
      const d = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: t.map, alphaTest: 0.5, displacementMap: t.height, displacementScale: THICK * h });
      d.onBeforeCompile = (sh) => roundRelief(sh, false);
      const p = new THREE.Group();
      p.rotation.order = 'YXZ';
      for (const [g, back] of [[this.geo, false], [this.backGeo, true]] as const) {
        const mesh = new THREE.Mesh(g, m);
        mesh.customDepthMaterial = d;
        mesh.renderOrder = 2 + i;
        // 변위는 물체 좌표에서 일어나니 z 크기로 뒷면 두께만 줄인다
        if (back) {
          mesh.scale.z = BACK_THICK;
          this.backs.push(mesh);
        }
        p.add(mesh);
      }
      this.mats.push(m);
      this.depths.push(d);
      this.planes.push(p);
      this.pivot.add(p);
    }
    this.root.add(this.pivot);
    const w = h * art.aspect.front;
    this.shadow = new THREE.Mesh(new THREE.CircleGeometry(w * 0.45, 20), new THREE.MeshBasicMaterial({ map: blobShadow(), transparent: true, depthWrite: false }));
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.02;
    this.shadow.scale.y = 0.6;
    this.root.add(this.shadow);
    loadMonsterBody(id).then((b) => {
      if (b && !this.disposed) this.attachBody(b);
    });
  }

  /** 서리처럼 진짜 3D 몸: 그림을 몸에 비춰 입히고 그림체 외곽선을 두른다 */
  private attachBody(b: MonsterBody) {
    const g = new THREE.Group();
    g.scale.setScalar(this.art.height);
    const mat = monsterBodyMaterial(this.id, b);
    const line = monsterOutlineMaterial(0.007);
    const spec = MONSTER_RIG[this.id];
    if (spec && b.geo.getAttribute('skinIndex')) {
      // 서리처럼 뼈대로 팔다리 · 고개를 움직인다
      const rig = new MonsterSkeleton(spec);
      g.add(rig.root);
      for (const mm of [mat, line]) {
        const sk = new THREE.SkinnedMesh(b.geo, mm);
        sk.castShadow = mm === mat;
        sk.frustumCulled = false;
        g.add(sk);
        sk.bind(rig.skeleton);
      }
      this.rig = rig;
    } else {
      const m = new THREE.Mesh(b.geo, mat);
      m.castShadow = true;
      g.add(m, new THREE.Mesh(b.geo, line));
    }
    this.body = g;
    this.bodyMain = mat;
    this.bodyMats = [mat, line];
    for (const p of this.planes) p.visible = false;
    this.pivot.add(g);
  }

  /** i 번째 판에 방향 v 그림을 op 투명도로 (rel = 카메라가 몸 앞에서 벗어난 각도) */
  private show(i: number, v: View, op: number, rel: number, flip: number) {
    const p = this.planes[i];
    const m = this.mats[i];
    const t = this.maps[v];
    if (m.map !== t.map) {
      m.map = t.map;
      m.emissiveMap = t.map;
      m.displacementMap = t.height;
      m.normalMap = t.normal;
      const d = this.depths[i];
      d.map = t.map;
      d.displacementMap = t.height;
    }
    const base = v === 'front' ? 0 : v === 'back' ? Math.PI : Math.sign(rel || 1) * Math.PI / 2;
    p.rotation.y = base + wrap(rel - base) * FOLLOW;
    p.rotation.x = LEAN_BACK * (1 - this.fall);
    const h = this.art.height;
    p.scale.set(h * this.art.aspect[v] * (v === 'side' ? flip : 1), h, 1);
    m.opacity = op;
    m.depthWrite = op >= 0.5;
    for (const c of p.children) c.castShadow = op >= 0.5;
    p.visible = op > 0.01;
  }

  update(f: Fighter, clock: FrameClock) {
    const p = f.lerped(clock.alpha);
    this.root.position.set(p.x, 0, p.z);
    // 몸이 보는 방향 (앞 = 판의 +z). 갑자기 홱 돌지 않게 조금씩 따라간다
    if (Math.hypot(p.fx, p.fz) > 0.1) {
      const want = Math.atan2(p.fx, p.fz);
      this.yaw += wrap(want - this.yaw) * 0.25;
    }
    const cam = this.camera.position;
    const camYaw = Math.atan2(cam.x - p.x, cam.z - p.z);
    const rel = wrap(camYaw - this.yaw);
    const a = Math.abs(rel);
    const band = 0.18;
    let main: View;
    let next: View;
    let t: number;
    if (a < Math.PI / 2) {
      main = 'front';
      next = 'side';
      t = sm(Math.PI / 4 - band, Math.PI / 4 + band, a);
    } else {
      main = 'side';
      next = 'back';
      t = sm((3 * Math.PI) / 4 - band, (3 * Math.PI) / 4 + band, a);
    }
    // 옆 그림: 카메라가 몸 왼쪽(rel>0)에서 보면 몸 앞은 화면 왼쪽
    const frontOnScreenLeft = rel > 0;
    const flip = frontOnScreenLeft === this.art.sideFacesLeft ? 1 : -1;

    const tt = clock.t / 60;
    let lift = Math.max(0, p.y);
    let lean = 0; // 앞(+)/뒤(-)로 기울기 (몸 앞쪽 기준)
    let roll = 0; // 좌우로 갸웃 (뒤뚱 걸음 · 숨쉬며 흔들림)
    let push = 0; // 앞으로 밀기
    let sx = 1;
    let sy = 1;
    let flash = 0;
    let shake = 0;
    let down = false;
    let walking = false;
    let wind = 0; // 공격 발생 (뼈대용)
    let strike = 0; // 공격 지속 ~ 회복
    let hit = 0;
    const k = f.frame;
    switch (f.state) {
      case 'idle':
      case 'crouch':
      case 'blockstun':
        sy = 1 + Math.sin(tt * 2.4 + f.index) * 0.022;
        sx = 1 - (sy - 1) * 0.6;
        // 숨 들이쉴 때 가슴이 살짝 앞으로, 몸은 천천히 좌우로 흔들
        lean = Math.sin(tt * 2.4 + f.index) * 0.025;
        roll = Math.sin(tt * 1.1 + f.index * 1.7) * 0.035;
        break;
      case 'walkF':
      case 'walkB':
      case 'run':
      case 'dash':
      case 'backdash':
      case 'sidestep': {
        const ph = tt * (f.state === 'run' || f.state === 'dash' ? 13 : 9) + f.index;
        lift += Math.abs(Math.sin(ph)) * 0.07;
        lean = Math.sin(ph) * 0.05 + (f.state === 'walkB' || f.state === 'backdash' ? -0.05 : 0.06);
        sy = 1 - Math.abs(Math.cos(ph)) * 0.03;
        // 발 디딜 때마다 디딘 쪽으로 뒤뚱 (뼈대가 있으면 다리가 걸으니 몸은 덜 흔든다)
        roll = Math.cos(ph) * (this.rig ? 0.03 : 0.08);
        if (this.rig) {
          lift = Math.max(0, p.y) + Math.abs(Math.sin(ph)) * 0.03;
          lean *= 0.5;
        }
        walking = true;
        break;
      }
      case 'attack': {
        const mv = f.move;
        if (!mv) break;
        if (k < mv.startup) {
          const u = ease(k / Math.max(1, mv.startup));
          lean = -0.16 * u;
          sy = 1 - 0.06 * u;
          sx = 1 + 0.05 * u;
          push = -0.08 * u;
          wind = u;
        } else if (k < mv.startup + mv.active) {
          lean = 0.22;
          push = 0.35;
          sx = 1.06;
          sy = 1.03;
          strike = 1;
        } else {
          const u = ease(Math.min(1, (k - mv.startup - mv.active) / Math.max(1, mv.recovery)));
          lean = 0.22 * (1 - u);
          push = 0.35 * (1 - u);
          strike = 1 - u;
        }
        break;
      }
      case 'hitstun':
        flash = Math.max(0, 1 - k / 8);
        shake = Math.max(0, 1 - k / 12) * 0.06;
        lean = -0.12 * Math.max(0, 1 - k / 14);
        hit = Math.max(0, 1 - k / 14);
        break;
      case 'launched':
      case 'knockdown':
      case 'ko':
        down = true;
        flash = f.state === 'launched' ? Math.max(0, 1 - k / 8) : 0;
        break;
      case 'getup':
        this.fall = Math.max(0, this.fall - 0.08);
        break;
      case 'jump':
        lean = 0.08;
        break;
    }
    if (down) this.fall = Math.min(1, this.fall + 0.09);
    else if (f.state !== 'getup') this.fall = Math.max(0, this.fall - 0.12);

    // 몸 방향으로 돌린 축에서 앞뒤로 기울이고, 넘어질 땐 뒤로 눕는다
    this.pivot.rotation.order = 'YXZ';
    this.pivot.rotation.set(lean - ease(this.fall) * (Math.PI / 2 - 0.1), this.yaw, roll * (1 - this.fall));
    this.pivot.position.set(
      Math.sin(this.yaw) * push + (shake ? Math.sin(tt * 90) * shake : 0),
      lift,
      Math.cos(this.yaw) * push,
    );
    this.pivot.scale.set(sx, sy, 1);
    if (this.body) {
      this.bodyMain!.emissiveIntensity = 0.12 + flash * 1.6;
      if (this.rig) {
        // 걸음은 서서히 섞고, 위상은 걸을 때만 흐른다
        this.walkAmt += ((walking ? 1 : 0) - this.walkAmt) * 0.2;
        if (walking) this.walkPh += (f.state === 'run' || f.state === 'dash' ? 0.22 : 0.15);
        this.rig.pose({ walk: this.walkAmt, ph: this.walkPh, t: tt, wind, strike, hit, seed: f.index * 1.37 });
      }
    } else {
      this.show(0, main, 1 - t, rel, flip);
      this.show(1, next, t, rel, flip);
      for (const m of this.mats) m.emissiveIntensity = 0.12 + flash * 1.6;
    }
    this.shadow.position.set(Math.sin(this.yaw) * push, 0.02, Math.cos(this.yaw) * push);
    this.shadow.scale.set(1 + this.fall * 0.3, 0.6, 1);
  }

  dispose() {
    this.disposed = true;
    for (const m of this.bodyMats) m.dispose();
    this.geo.dispose();
    this.backGeo.dispose();
    for (const m of this.mats) m.dispose();
    for (const d of this.depths) d.dispose();
    this.shadow.geometry.dispose();
    (this.shadow.material as THREE.Material).dispose();
  }
}
