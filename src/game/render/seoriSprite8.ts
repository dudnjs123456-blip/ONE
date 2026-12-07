import * as THREE from 'three';
import { smooth, type FrameClock } from './clock';

/**
 * 정령 파트너 "서리" (작은은빛소녀의 구미호) — 8방향 그림판.
 *
 * 옛날 2.5D 게임처럼 같은 서리를 여러 방향에서 그린 그림을 두고, 카메라가 서리를 보는 각도(45° 단위)에 맞는
 * 그림을 골라 카메라를 향해 세운다. 그림은 5장이면 8방향이 된다: 앞 · 앞대각 · 옆 · 뒤대각 · 뒤
 * (옆·대각 그림은 모두 왼쪽을 보게 그리고, 반대쪽은 좌우를 뒤집어 쓴다).
 * 그림마다 높이·표면 지도로 판을 부풀려 해·하늘빛을 받게 한다 (scripts 없이 스크래치 relief.py 로 만듦).
 * 아직 없는 방향 그림(front34 · back34)은 불러오기에 실패하면 가장 가까운 방향 그림을 대신 쓴다 →
 * public/sprites/seori/ 에 파일만 넣으면 저절로 8방향이 된다.
 * 꼬리는 그림 한 장을 단계별 수만큼 엉덩이에서 부채꼴로 복제한다 (1·3·5·7·9).
 */

/** 단계 1~5: 꼬리 수, 키(월드 단위, 플레이어 ≈ 2.0) */
const STAGES = [
  { tails: 1, height: 0.55 },
  { tails: 3, height: 0.7 },
  { tails: 5, height: 0.9 },
  { tails: 7, height: 1.1 },
  { tails: 9, height: 1.3 },
] as const;

type ViewName = 'front' | 'front34' | 'side' | 'back34' | 'back';
interface ViewDef {
  name: ViewName;
  /** 카메라가 서리 앞에서 몇 도 돌아가 있을 때의 그림인가 (0 = 정면, 180 = 뒤) */
  angle: number;
  /** 다리 움직임: 옆처럼 앞다리·뒷다리가 앞뒤로 흔들리는지(side), 왼·오른 다리가 번갈아 들리는지(front) */
  gait: 'side' | 'front';
  /** 다리가 시작되는 높이 (그림 아래에서 0~1) */
  hip: number;
  /** 엉덩이(꼬리 뿌리) 자리: 그림 가로 0~1(왼쪽 0), 세로 0~1(아래 0) */
  rump: [number, number];
  /** 옆 걸음일 때 앞다리 덩어리(가로 시작·끝)와 뒷다리 덩어리(시작·끝), 그림 가로 0~1 */
  legs: [number, number, number, number];
}
const VIEWS: ViewDef[] = [
  { name: 'front', angle: 0, gait: 'front', hip: 0.36, rump: [0.5, 0.52], legs: [0, 0, 0, 0] },
  { name: 'front34', angle: 45, gait: 'side', hip: 0.43, rump: [0.86, 0.57], legs: [0.27, 0.6, 0.62, 1] },
  { name: 'side', angle: 90, gait: 'side', hip: 0.42, rump: [0.9, 0.58], legs: [0.3, 0.54, 0.7, 1] },
  { name: 'back34', angle: 135, gait: 'side', hip: 0.4, rump: [0.78, 0.55], legs: [0.24, 0.56, 0.6, 1] },
  { name: 'back', angle: 180, gait: 'front', hip: 0.35, rump: [0.5, 0.5], legs: [0, 0, 0, 0] },
];
const TAIL_ASPECT = 327 / 191;
const TAIL_ROOT = { x: 0.05, y: 0.3 };
/** 몸 두께 (키 대비) */
const THICK = 0.28;

interface Maps {
  map: THREE.Texture;
  height: THREE.Texture;
  normal: THREE.Texture;
  aspect: number;
  ok: boolean;
}

const wrap = (x: number) => {
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
};

/**
 * 걷기 동작을 그림판 안에서 만든다 (정점 셰이더). 판 좌표: uv.x 0(왼쪽 = 앞)~1, uv.y 0(발)~1.
 * side: 앞다리·뒷다리 덩어리를 반대 박자로 앞뒤로 흔들고 앞으로 나갈 때 들어 올린다. front: 왼·오른 다리를 번갈아 든다.
 */
const WALK_GLSL = `
  float below = clamp((uHip - uv.y) / uHip, 0.0, 1.0);
  float legW = smoothstep(0.0, 0.06, uHip - uv.y) * below;
  if (uSide > 0.5) {
    float fr = smoothstep(uLegs.x - 0.04, uLegs.x + 0.04, uv.x) * (1.0 - smoothstep(uLegs.y - 0.04, uLegs.y + 0.04, uv.x));
    float bk = smoothstep(uLegs.z - 0.04, uLegs.z + 0.04, uv.x) * (1.0 - smoothstep(uLegs.w - 0.05, uLegs.w + 0.01, uv.x));
    float pb = uPhase + 3.14159;
    transformed.x += (fr * sin(uPhase) + bk * sin(pb)) * 0.08 * uWalk * legW;
    transformed.y += (fr * max(0.0, -cos(uPhase)) + bk * max(0.0, -cos(pb))) * 0.045 * uWalk * legW;
    float head = (1.0 - smoothstep(0.30, 0.42, uv.x)) * smoothstep(0.5, 0.64, uv.y);
    transformed.y += head * sin(uPhase * 2.0) * 0.012 * uWalk;
  } else {
    float L = 1.0 - smoothstep(0.42, 0.58, uv.x);
    float R = smoothstep(0.42, 0.58, uv.x);
    transformed.y += (L * max(0.0, sin(uPhase)) + R * max(0.0, -sin(uPhase))) * 0.05 * uWalk * legW;
    float head = smoothstep(0.62, 0.74, uv.y);
    transformed.y += head * sin(uPhase * 2.0) * 0.01 * uWalk;
  }
`;

function reliefMaterial(t: Maps, thick: number) {
  const m = new THREE.MeshStandardMaterial({
    map: t.map,
    displacementMap: t.height,
    displacementScale: thick,
    displacementBias: -thick / 2,
    normalMap: t.normal,
    emissiveMap: t.map,
    emissive: 0xffffff,
    emissiveIntensity: 0.32,
    roughness: 0.85,
    metalness: 0,
    transparent: true,
    alphaTest: 0.35,
    side: THREE.DoubleSide,
  });
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: t.map, alphaTest: 0.5, displacementMap: t.height, displacementScale: thick, displacementBias: -thick / 2 });
  return { m, depth };
}

export class SeoriSprite8 {
  readonly root = new THREE.Group();
  private card: THREE.Mesh;
  private cardMat: THREE.MeshStandardMaterial;
  private cardDepth: THREE.MeshDepthMaterial;
  private cardGeo = new THREE.PlaneGeometry(1, 1, 48, 64);
  private tailGeo = new THREE.PlaneGeometry(1, 1, 32, 20);
  private tails: { mesh: THREE.Mesh; m: THREE.MeshStandardMaterial; depth: THREE.MeshDepthMaterial }[] = [];
  private shadow: THREE.Mesh;
  private tex = new Map<ViewName, Maps>();
  private tailTex: Maps;
  private view: ViewDef = VIEWS[2];
  private mirror = 1;
  private pending: { v: ViewDef; mirror: number } | null = null;
  private turn = 0;
  private u = { uPhase: { value: 0 }, uWalk: { value: 0 }, uHip: { value: 0.44 }, uSide: { value: 1 }, uLegs: { value: new THREE.Vector4(0.3, 0.54, 0.7, 1) } };

  private pos = new THREE.Vector3();
  private placed = false;
  private heading = 0;
  private stage = -1;
  private height: number = STAGES[0].height;
  private camRight = new THREE.Vector3();

  constructor(stage = 1) {
    const loader = new THREE.TextureLoader();
    const load = (name: string): Maps => {
      const b = `/sprites/seori/${name}`;
      const t: Maps = { map: null!, height: null!, normal: null!, aspect: 1, ok: false };
      t.map = loader.load(
        b + '.webp',
        (tx) => {
          const img = tx.image as { width: number; height: number };
          t.aspect = img.width / img.height;
          t.ok = true;
        },
        undefined,
        () => (t.ok = false),
      );
      t.map.colorSpace = THREE.SRGBColorSpace;
      t.map.anisotropy = 4;
      t.height = loader.load(b + '-height.webp');
      t.normal = loader.load(b + '-normal.webp');
      return t;
    };
    for (const v of VIEWS) this.tex.set(v.name, load(v.name));
    this.tailTex = load('tail');

    this.cardGeo.translate(0, 0.5, 0);
    this.tailGeo.translate(0.5 - TAIL_ROOT.x, 0.5 - TAIL_ROOT.y, 0);
    const { m, depth } = reliefMaterial(this.tex.get('side')!, 1);
    this.cardMat = m;
    this.cardDepth = depth;
    for (const mat of [m, depth]) {
      mat.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, this.u);
        sh.vertexShader =
          'uniform float uPhase;\nuniform float uWalk;\nuniform float uHip;\nuniform float uSide;\nuniform vec4 uLegs;\n' +
          sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>' + WALK_GLSL);
      };
      mat.customProgramCacheKey = () => 'seori8-walk';
    }
    this.card = new THREE.Mesh(this.cardGeo, m);
    this.card.customDepthMaterial = depth;
    this.card.castShadow = true;
    this.root.add(this.card);

    this.shadow = new THREE.Mesh(new THREE.CircleGeometry(0.5, 24), new THREE.MeshBasicMaterial({ color: 0x120a24, transparent: true, opacity: 0.22, depthWrite: false }));
    this.shadow.rotation.x = -Math.PI / 2;
    this.root.add(this.shadow);
    this.setStage(stage);
  }

  setStage(stage: number) {
    const s = THREE.MathUtils.clamp(Math.round(stage), 1, STAGES.length) - 1;
    if (s === this.stage) return;
    this.stage = s;
    this.height = STAGES[s].height;
    const thick = this.height * THICK;
    this.cardMat.displacementScale = this.cardDepth.displacementScale = thick;
    this.cardMat.displacementBias = this.cardDepth.displacementBias = -thick / 2;
    for (const t of this.tails) {
      t.mesh.removeFromParent();
      t.m.dispose();
      t.depth.dispose();
    }
    this.tails = [];
    const tailThick = (this.tailLength() / TAIL_ASPECT) * 0.45;
    for (let i = 0; i < STAGES[s].tails; i++) {
      const { m, depth } = reliefMaterial(this.tailTex, tailThick);
      const mesh = new THREE.Mesh(this.tailGeo, m);
      mesh.customDepthMaterial = depth;
      mesh.castShadow = true;
      this.root.add(mesh);
      this.tails.push({ mesh, m, depth });
    }
  }

  private tailLength() {
    return this.height * 0.85;
  }

  /** 카메라 각도(서리 앞 기준, 0~180°)에 가장 가까운, 그림이 있는 방향 */
  private pick(deg: number) {
    let best = VIEWS[2];
    let bd = Infinity;
    for (const v of VIEWS) {
      if (!this.tex.get(v.name)!.ok) continue;
      const d = Math.abs(v.angle - deg);
      if (d < bd) {
        bd = d;
        best = v;
      }
    }
    return best;
  }

  private setView(v: ViewDef) {
    this.view = v;
    const t = this.tex.get(v.name)!;
    this.cardMat.map = this.cardMat.emissiveMap = t.map;
    this.cardMat.displacementMap = t.height;
    this.cardMat.normalMap = t.normal;
    this.cardDepth.map = t.map;
    this.cardDepth.displacementMap = t.height;
    this.u.uHip.value = v.hip;
    this.u.uSide.value = v.gait === 'side' ? 1 : 0;
    this.u.uLegs.value.set(...v.legs);
  }

  /** 플레이어(x,z, 보는 방향 fx,fz)를 뒤쪽 옆에서 느긋하게 따라간다. camera = 지금 화면 카메라 */
  update(target: { x: number; z: number; fx: number; fz: number }, clock: FrameClock, camera: THREE.Camera) {
    const side = 0.75;
    const back = 0.9;
    const wantX = target.x - target.fx * back - target.fz * side;
    const wantZ = target.z - target.fz * back + target.fx * side;
    if (!this.placed) {
      this.pos.set(wantX, 0, wantZ);
      this.heading = Math.atan2(target.fx, target.fz);
      this.placed = true;
    }
    const dt = Math.max(1e-4, clock.dt);
    const prevX = this.pos.x;
    const prevZ = this.pos.z;
    const k = smooth(0.06, clock.dt);
    this.pos.x += (wantX - this.pos.x) * k;
    this.pos.z += (wantZ - this.pos.z) * k;
    const vx = (this.pos.x - prevX) / dt;
    const vz = (this.pos.z - prevZ) / dt;
    const speed = Math.hypot(vx, vz);
    const moving = speed > 0.35;
    const wantHeading = moving ? Math.atan2(vx, vz) : Math.atan2(target.fx, target.fz);
    this.heading += wrap(wantHeading - this.heading) * smooth(moving ? 0.15 : 0.04, clock.dt);
    this.root.position.set(this.pos.x, 0, this.pos.z);

    const t = clock.t;
    const h = this.height;
    this.u.uPhase.value += ((speed * dt) / (h * 1.1)) * Math.PI * 2;
    this.u.uWalk.value += (Math.min(1, speed / 2.5) - this.u.uWalk.value) * smooth(0.12, clock.dt);
    const walk = this.u.uWalk.value;
    const float = 0.04 + Math.sin(t * 0.045) * 0.02 * (1 - walk);
    const hop = Math.abs(Math.sin(this.u.uPhase.value)) * 0.07 * h * walk;

    // ── 보는 각도로 그림 고르기 (45° 단위). 그림은 카메라를 향해 선다
    const camYaw = Math.atan2(camera.position.x - this.pos.x, camera.position.z - this.pos.z);
    const rel = wrap(camYaw - this.heading);
    // 경계에서 깜빡이지 않게: 지금 그림 각도에서 12° 넘게 벗어나야 바꾼다
    const deg = THREE.MathUtils.radToDeg(Math.abs(rel));
    const curMirror = this.pending?.mirror ?? this.mirror;
    const cur = this.pending?.v ?? this.view;
    let want = this.pick(deg);
    if (want !== cur && Math.abs(deg - cur.angle) < Math.abs(deg - want.angle) + 12 && this.tex.get(cur.name)!.ok) want = cur;
    // 옆·대각 그림은 왼쪽을 본다: 카메라가 서리의 오른쪽에 있으면 뒤집는다
    let wantMirror = want.angle === 0 || want.angle === 180 ? 1 : rel > 0 ? 1 : -1;
    if (want === cur && (want.angle === 0 || want.angle === 180)) wantMirror = curMirror;
    if (this.turn === 0 && (want !== this.view || wantMirror !== this.mirror)) {
      this.turn = 0.0001;
      this.pending = { v: want, mirror: wantMirror };
    }
    let squash = 1;
    if (this.turn > 0) {
      // 45° 씩만 바뀌니 짧게: 판이 살짝 좁아졌다가(반쯤에서 그림 교체) 다시 넓어진다
      this.turn = Math.min(1, this.turn + dt / 0.12);
      if (this.turn >= 0.5 && this.pending) {
        this.setView(this.pending.v);
        this.mirror = this.pending.mirror;
        this.pending = null;
      }
      squash = 0.55 + 0.45 * Math.abs(Math.cos(this.turn * Math.PI));
      if (this.turn >= 1) this.turn = 0;
    }
    const v = this.view;
    const tx = this.tex.get(v.name)!;
    this.card.rotation.y = camYaw;
    const breathe = 1 + Math.sin(t * 0.045) * 0.015 * (1 - walk);
    this.card.scale.set(h * tx.aspect * this.mirror * squash, h * breathe, 1);
    this.card.position.set(0, float + hop, 0);

    // ── 꼬리: 그림 속 엉덩이 자리에서 위·뒤로 부채꼴, 화면을 향해 세우고 끝이 일렁인다
    this.camRight.setFromMatrixColumn(camera.matrixWorld, 0);
    const fwdX = Math.sin(this.heading);
    const fwdZ = Math.cos(this.heading);
    const w = h * tx.aspect;
    const rx = (v.rump[0] - 0.5) * w * this.mirror * squash;
    const rootY = float + hop + v.rump[1] * h;
    // 앞에서 볼 땐 꼬리가 몸 뒤, 뒤에서 볼 땐 몸 앞(카메라 쪽)
    const toCamX = Math.sin(camYaw);
    const toCamZ = Math.cos(camYaw);
    const behind = v.angle < 90 ? -0.05 : v.angle > 90 ? 0.05 : -0.02;
    const rootX = this.camRight.x * rx + toCamX * behind;
    const rootZ = this.camRight.z * rx + toCamZ * behind;
    const backScreen = -(fwdX * this.camRight.x + fwdZ * this.camRight.z);
    const sideness = Math.min(1, Math.abs(backScreen) / 0.8);
    const away = this.pos.x >= target.x ? 1 : -1;
    const baseDeg = THREE.MathUtils.radToDeg(Math.atan2(0.75, backScreen * 1.1 + 0.7 * (1 - sideness) * away));
    const n = this.tails.length;
    const spread = n === 1 ? 0 : Math.min(120 + 40 * (1 - sideness), (18 + 8 * (1 - sideness)) * (n - 1));
    const tl = this.tailLength();
    // 뒤에서 볼 땐 꼬리가 몸 앞(카메라 쪽)이라 위로 펴면 머리를 가린다 → 가운데를 비우고 좌우 두 갈래로 낮게 편다
    const avoid = v.angle >= 180 ? 1 : v.angle >= 135 ? 0.45 : 0;
    for (let i = 0; i < n; i++) {
      const uu = n === 1 ? 0.5 : i / (n - 1);
      const sway = Math.sin(t * 0.05 + i * 0.9) * (5 + 6 * walk);
      let d = baseDeg + (uu - 0.5) * spread + sway - 8 * walk * Math.sign(backScreen || 1);
      if (avoid > 0) {
        const k = uu * 2 - 1;
        const side = Math.abs(k) < 1e-3 ? (i % 2 ? -1 : 1) * away : Math.sign(k);
        const lift = 14 + (1 - Math.abs(k)) * 38;
        const split = (side > 0 ? lift : 180 - lift) + sway * 0.6;
        // 각도는 짧은 쪽으로 섞는다
        let diff = split - d;
        while (diff > 180) diff -= 360;
        while (diff < -180) diff += 360;
        d += diff * avoid;
      }
      const a = THREE.MathUtils.degToRad(d);
      const left = Math.cos(a) < 0;
      const { mesh } = this.tails[i];
      mesh.quaternion.copy(camera.quaternion);
      mesh.rotateZ(left ? a - Math.PI : a);
      mesh.scale.set(tl * (left ? -1 : 1), tl / TAIL_ASPECT, 1);
      const outer = Math.abs(uu - 0.5) * 0.04;
      mesh.position.set(rootX + toCamX * (behind > 0 ? outer : -outer), rootY, rootZ + toCamZ * (behind > 0 ? outer : -outer));
    }

    this.shadow.scale.set(h * 0.9, h * 0.5, 1);
    this.shadow.rotation.z = this.heading - Math.PI / 2;
    this.shadow.position.set(0, 0.02, 0);
    (this.shadow.material as THREE.MeshBasicMaterial).opacity = 0.22 - hop * 0.8;
  }

  dispose() {
    this.root.removeFromParent();
    for (const t of this.tails) {
      t.m.dispose();
      t.depth.dispose();
    }
    this.cardMat.dispose();
    this.cardDepth.dispose();
    this.cardGeo.dispose();
    this.tailGeo.dispose();
    for (const m of [...this.tex.values(), this.tailTex]) {
      m.map.dispose();
      m.height.dispose();
      m.normal.dispose();
    }
    this.shadow.geometry.dispose();
    (this.shadow.material as THREE.Material).dispose();
  }
}
