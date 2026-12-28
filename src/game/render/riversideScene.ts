import * as THREE from 'three';
import { mulberry32 } from '../core/controllers';
import { PORTAL_RANGE, RIVER_AREA, RIVER_LEVEL, RIVER_GATE, RIVER_PORTAL, RIVER_TRAILS, RIVER_WATER, RIVER_ZONES, TRAIL_HALF, trailDist, zoneAt } from '../data/outskirts';
import { EXTRA_CARDS, cardClumps, finTrees, lumpRocks, type CardSpot, type TreeSpot } from './forestKit';
import { canvasTex, glowTex, signTexture } from './villageScene';
import { RIVER_PROP_ASPECT } from './riverArt';

/**
 * 강변 갈대밭 (서울 뒷면의 한강 자리). 경계 마을 · 외곽 사냥터에서 멀리 떨어진 동쪽(x≈222)에 따로 짓고, 통로로만 오간다.
 * - 북쪽: 넓은 강물(잔물결이 흐르고 달빛이 비침) → 건너편 기슭의 갈대 · 숲 (못 건넌다)
 * - 땅: 진흙 섞인 풀밭, 갈대 포기가 길 · 구역을 빼고 빽빽하게. 강가엔 바위
 * - 동 · 서 · 남 끝: 겹겹이 선 숲
 * - 통로 둘: 외곽 사냥터 흑기사 폐허 옆(RIVER_GATE) · 여기 남쪽 끝(RIVER_PORTAL). 돌 고리 + 소용돌이
 * 구역 울타리 · 팻말 · 바닥 · 가운데 장식은 외곽 사냥터와 같은 코드(villageScene)가 짓는다.
 * 그림은 Firefly (art/library/props/river-props-*, texture/river-*), 갈대 · 소품은 높이 · 표면 지도로 부풀린 입체 그림판.
 */

export { RIVER_PROP_ASPECT };

// 갈대 · 부들 포기 (엇갈린 그림판 포기, 바람에 흔들린다)
EXTRA_CARDS['reed-clump'] = { url: '/field/props/reeds.webp', aspect: RIVER_PROP_ASPECT.reeds };
EXTRA_CARDS['cattail-clump'] = { url: '/field/props/cattails.webp', aspect: RIVER_PROP_ASPECT.cattails };

export interface RiversideScene {
  update(t: number, px: number, pz: number): void;
}

const CX = (RIVER_AREA.x0 + RIVER_AREA.x1) / 2;
const CZ = (RIVER_AREA.z0 + RIVER_AREA.z1) / 2;

/** 물결 표면 지도 (반복): 가로로 긴 잔물결 */
function rippleNormalTex() {
  const t = canvasTex(
    256,
    256,
    (g, r) => {
      g.fillStyle = 'rgb(128,128,255)';
      g.fillRect(0, 0, 256, 256);
      for (let k = 0; k < 260; k++) {
        const x = r() * 256;
        const y = r() * 256;
        const w = 10 + r() * 34;
        const up = r() < 0.5;
        g.strokeStyle = up ? 'rgba(128,168,255,0.55)' : 'rgba(128,92,255,0.55)';
        g.lineWidth = 1 + r() * 2;
        g.beginPath();
        g.moveTo(x - w / 2, y);
        g.quadraticCurveTo(x, y + (up ? -2 : 2), x + w / 2, y);
        g.stroke();
      }
    },
    77,
  );
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

/** 통로 소용돌이 */
function swirl(color: string) {
  return canvasTex(
    128,
    128,
    (g) => {
      g.clearRect(0, 0, 128, 128);
      const grd = g.createRadialGradient(64, 64, 4, 64, 64, 62);
      grd.addColorStop(0, 'rgba(255,255,255,0.95)');
      grd.addColorStop(0.35, color);
      grd.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, 128, 128);
      g.strokeStyle = 'rgba(255,255,255,0.5)';
      g.lineWidth = 3;
      for (let k = 0; k < 4; k++) {
        g.beginPath();
        for (let a = 0; a < Math.PI * 2.2; a += 0.08) {
          const rr = 6 + a * 8;
          const x = 64 + Math.cos(a + (k * Math.PI) / 2) * rr;
          const y = 64 + Math.sin(a + (k * Math.PI) / 2) * rr;
          if (a === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        g.stroke();
      }
    },
    3,
    false,
  );
}

/**
 * 통로: 이끼 낀 돌을 고리로 쌓고(진짜 입체 돌), 가운데 물빛 소용돌이가 돈다. 앞(face)이 오솔길 쪽.
 * 반환: 매 프레임 돌릴 것
 */
function passage(s: THREE.Object3D, x: number, z: number, faceYaw: number, rng: () => number): (sec: number) => void {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = faceYaw;
  const stone = new THREE.MeshStandardMaterial({ color: 0x5b6670, roughness: 0.95, flatShading: true });
  const moss = new THREE.MeshStandardMaterial({ color: 0x4f6a52, roughness: 1, flatShading: true });
  const R = 1.35;
  const n = 11;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI;
    const geo = new THREE.DodecahedronGeometry(0.34 + rng() * 0.08, 0);
    geo.scale(1, 0.85, 0.9);
    const m = new THREE.Mesh(geo, i % 3 === 0 ? moss : stone);
    m.position.set(Math.cos(a) * R, Math.sin(a) * R * 1.25 + 0.1, 0);
    m.rotation.set(rng() * 3, rng() * 3, rng() * 3);
    m.castShadow = m.receiveShadow = true;
    g.add(m);
  }
  // 밑돌 둘
  for (const sx of [-1, 1]) {
    const geo = new THREE.DodecahedronGeometry(0.48, 0);
    geo.scale(1, 0.7, 1);
    const m = new THREE.Mesh(geo, stone);
    m.position.set(sx * R, 0.2, 0);
    m.castShadow = m.receiveShadow = true;
    g.add(m);
  }
  const tex = swirl('rgba(110,200,255,0.85)');
  const disc = new THREE.Mesh(
    new THREE.CircleGeometry(1.15, 40),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false }),
  );
  disc.scale.set(1, 1.2, 1);
  disc.position.set(0, 1.45, 0);
  disc.material.userData.snow = 0;
  g.add(disc);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(), color: 0x7fd0ff, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }));
  halo.position.set(0, 1.4, 0.05);
  halo.scale.setScalar(3.6);
  g.add(halo);
  // 바닥 빛 (밟으면 지나간다는 표시)
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(PORTAL_RANGE * 0.6, PORTAL_RANGE * 1.05, 32),
    new THREE.MeshBasicMaterial({ color: 0x8fe0ff, transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.03;
  g.add(ring);
  const light = new THREE.PointLight(0x7fd0ff, 5, 9, 2);
  light.position.set(0, 1.6, 0.6);
  g.add(light);
  s.add(g);
  return (sec) => {
    disc.rotation.z = -sec * 1.2;
    halo.material.opacity = 0.45 + Math.sin(sec * 2.3) * 0.1;
    (ring.material as THREE.MeshBasicMaterial).opacity = 0.35 + Math.sin(sec * 3.1) * 0.12;
  };
}

export function buildRiverside(s: THREE.Scene): RiversideScene {
  const rng = mulberry32(1015);
  const root = new THREE.Group();
  root.name = 'riverside';
  s.add(root);
  const anim: ((sec: number) => void)[] = [];

  // ── 땅: 진흙 섞인 어두운 풀밭 + 걸을 수 있는 곳은 조금 밝게
  // 강 자리는 비운다 (이쪽 기슭 남쪽 · 건너편 기슭 북쪽 두 장)
  const groundMat = new THREE.MeshStandardMaterial({ color: 0x2f3d38, roughness: 1 });
  const south0 = RIVER_WATER.z1 - 0.3;
  const south1 = CZ + 65;
  const north1 = RIVER_WATER.z0 + 0.3;
  const north0 = CZ - 65;
  for (const [z0, z1] of [
    [south0, south1],
    [north0, north1],
  ]) {
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(150, z1 - z0), groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(CX, 0, (z0 + z1) / 2);
    ground.receiveShadow = true;
    root.add(ground);
  }
  const w = RIVER_AREA.x1 - RIVER_AREA.x0;
  const d = RIVER_AREA.z1 - RIVER_AREA.z0;
  const area = new THREE.Mesh(new THREE.PlaneGeometry(w + 2, d + 2), new THREE.MeshStandardMaterial({ color: 0x435a4c, roughness: 1 }));
  area.rotation.x = -Math.PI / 2;
  area.position.set(CX, 0.004, CZ);
  area.receiveShadow = true;
  root.add(area);

  // ── 강물: 잔물결 표면 지도가 동쪽으로 흐르고, 달빛을 반사한다. 기슭은 젖은 진흙 띠
  const ripple = rippleNormalTex();
  ripple.repeat.set(26, 4);
  const ripple2 = ripple.clone();
  ripple2.repeat.set(17, 3);
  const waterMat = new THREE.MeshStandardMaterial({ color: 0x1a3646, roughness: 0.12, metalness: 0.35, normalMap: ripple, normalScale: new THREE.Vector2(0.7, 0.7), emissive: 0x0b1c26, emissiveIntensity: 1 });
  waterMat.userData.snow = 0;
  const waterW = 150;
  const waterD = RIVER_WATER.z1 - RIVER_WATER.z0;
  const water = new THREE.Mesh(new THREE.PlaneGeometry(waterW, waterD), waterMat);
  water.rotation.x = -Math.PI / 2;
  water.position.set(CX, -0.06, (RIVER_WATER.z0 + RIVER_WATER.z1) / 2);
  water.receiveShadow = true;
  root.add(water);
  // 물 위 은빛 반짝임 (흐르는 두 번째 겹)
  const sheen = new THREE.Mesh(
    new THREE.PlaneGeometry(waterW, waterD),
    new THREE.MeshBasicMaterial({ map: ripple2, color: 0x6f9ab8, transparent: true, opacity: 0.12, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  sheen.material.userData.snow = 0;
  sheen.rotation.x = -Math.PI / 2;
  sheen.position.set(CX, -0.04, water.position.z);
  root.add(sheen);
  anim.push((sec) => {
    ripple.offset.x = sec * 0.05;
    ripple2.offset.x = sec * 0.08;
    ripple2.offset.y = Math.sin(sec * 0.3) * 0.05;
  });
  // 기슭: 가운데가 진하고 가장자리가 사라지는 젖은 진흙 띠 (이쪽 · 건너편)
  const bankTex = canvasTex(
    4,
    64,
    (g) => {
      const grd = g.createLinearGradient(0, 0, 0, 64);
      grd.addColorStop(0, 'rgba(40,34,28,0)');
      grd.addColorStop(0.45, 'rgba(40,34,28,0.95)');
      grd.addColorStop(0.7, 'rgba(32,30,28,0.9)');
      grd.addColorStop(1, 'rgba(32,30,28,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, 4, 64);
    },
    1,
    false,
  );
  const bankMat = new THREE.MeshStandardMaterial({ map: bankTex, transparent: true, depthWrite: false, roughness: 0.6, userData: { snow: 0.25 } });
  for (const bz of [RIVER_WATER.z1, RIVER_WATER.z0]) {
    const bank = new THREE.Mesh(new THREE.PlaneGeometry(waterW, 2.6), bankMat);
    bank.rotation.x = -Math.PI / 2;
    bank.position.set(CX, 0.006, bz);
    root.add(bank);
  }

  // ── 강 위 물안개 (떠다니는 옅은 빛무리) · 안개 여울 구역에도 조금
  const mistMat = new THREE.SpriteMaterial({ map: glowTex(), color: 0xb8d4e6, transparent: true, opacity: 0.16, depthWrite: false, fog: true });
  mistMat.userData.snow = 0;
  const mists: { o: THREE.Sprite; x: number; z: number; k: number }[] = [];
  for (let i = 0; i < 26; i++) {
    const o = new THREE.Sprite(mistMat);
    const x = RIVER_AREA.x0 - 10 + rng() * (w + 20);
    const z = RIVER_WATER.z1 - 1 - rng() * 9;
    o.scale.set(9 + rng() * 6, 2.2 + rng() * 1.2, 1);
    o.position.set(x, 0.9, z);
    root.add(o);
    mists.push({ o, x, z, k: rng() * 6 });
  }
  const mz = RIVER_ZONES.find((zn) => zn.id === 'mist')!;
  for (let i = 0; i < 6; i++) {
    const o = new THREE.Sprite(mistMat);
    const a = rng() * Math.PI * 2;
    const x = mz.x + Math.cos(a) * rng() * mz.r;
    const z = mz.z + Math.sin(a) * rng() * mz.r;
    o.scale.set(6 + rng() * 3, 1.6, 1);
    o.position.set(x, 0.6, z);
    root.add(o);
    mists.push({ o, x, z, k: rng() * 6 });
  }
  anim.push((sec) => {
    for (const m of mists) m.o.position.x = m.x + Math.sin(sec * 0.12 + m.k) * 2.2;
  });

  // ── 나무: 동 · 서 · 남 끝은 겹겹이, 건너편 기슭에도 한 줄
  const trees: TreeSpot[] = [];
  const pickKind = () => {
    const r = rng() * 10;
    return r < 3 ? 0 : r < 6 ? 1 : r < 9.2 ? 3 : 2;
  };
  const inPortalYard = (x: number, z: number) => Math.hypot(x - RIVER_PORTAL.x, z - RIVER_PORTAL.z) < 4.5;
  for (let n = 0, made = 0; made < 210 && n < 6000; n++) {
    const x = RIVER_AREA.x0 - 22 + rng() * (w + 44);
    const z = RIVER_WATER.z1 + rng() * (RIVER_AREA.z1 + 26 - RIVER_WATER.z1);
    // 남쪽은 카메라 쪽이라 멀리 떼어 놓는다 (가까우면 화면 아래를 가린다)
    const inside = x > RIVER_AREA.x0 - 1.2 && x < RIVER_AREA.x1 + 1.2 && z < RIVER_AREA.z1 + 9;
    if (inside || inPortalYard(x, z)) continue;
    trees.push({ kind: pickKind(), x, z, h: 6 + rng() * 3 });
    made++;
  }
  // 건너편 기슭
  for (let n = 0; n < 70; n++) trees.push({ kind: pickKind(), x: RIVER_AREA.x0 - 20 + rng() * (w + 40), z: RIVER_WATER.z0 - 1.5 - rng() * 10, h: 6.5 + rng() * 3.5 });
  // 땅 안 강가에 몇 그루 (마른 나무 섞어서)
  for (let n = 0, made = 0; made < 14 && n < 800; n++) {
    const x = RIVER_AREA.x0 + 1 + rng() * (w - 2);
    const z = RIVER_AREA.z0 + 0.6 + rng() * 3;
    if (zoneAt(x, z, 1.5) || trailDist(x, z, RIVER_TRAILS) < 2.5) continue;
    trees.push({ kind: rng() < 0.4 ? 4 : pickKind(), x, z, h: 4.5 + rng() * 2 });
    made++;
  }
  finTrees(root, trees, rng);

  // ── 갈대 · 부들 · 풀: 오솔길 흙과 구역 한가운데는 비운다. 강가 · 땅 가장자리에 빽빽하게
  const cards: CardSpot[] = [];
  const clearOf = (x: number, z: number, zonePad: number) => trailDist(x, z, RIVER_TRAILS) > TRAIL_HALF + 0.35 && !zoneAt(x, z, zonePad) && !inPortalYard(x, z);
  for (let n = 0; n < 900; n++) {
    const x = RIVER_AREA.x0 - 1 + rng() * (w + 2);
    const z = RIVER_AREA.z0 - 0.6 + rng() * (d + 1.6);
    // 강가 · 가장자리 쪽일수록 더 자란다
    const edge = Math.min(x - RIVER_AREA.x0, RIVER_AREA.x1 - x, z - RIVER_AREA.z0, RIVER_AREA.z1 - z);
    if (edge > 4 && rng() < 0.55) continue;
    if (!clearOf(x, z, -1.2)) continue;
    // 구역 안쪽은 낮은 풀만
    const inZone = !!zoneAt(x, z, 0.3);
    const r = rng();
    if (inZone) cards.push({ name: rng() < 0.5 ? 'grass-1' : 'grass-2', x, z, h: 0.3 + rng() * 0.3, planes: 2 });
    else if (r < 0.62) cards.push({ name: 'reed-clump', x, z, h: 1.3 + rng() * 1.1 });
    else if (r < 0.82) cards.push({ name: 'cattail-clump', x, z, h: 1.0 + rng() * 0.8 });
    else cards.push({ name: rng() < 0.5 ? 'grass-1' : 'grass-2', x, z, h: 0.35 + rng() * 0.35, planes: 2 });
  }
  // 건너편 기슭 갈대 띠
  for (let n = 0; n < 180; n++) cards.push({ name: rng() < 0.7 ? 'reed-clump' : 'cattail-clump', x: RIVER_AREA.x0 - 20 + rng() * (w + 40), z: RIVER_WATER.z0 + 0.2 - rng() * 1.8, h: 1.5 + rng() * 1.2 });
  // 이쪽 물가 갈대 띠 (구역 · 길이 닿는 곳만 빼고)
  for (let x = RIVER_AREA.x0 - 6; x < RIVER_AREA.x1 + 6; x += 0.7) {
    const z = RIVER_WATER.z1 + 0.3 + rng() * 1.4;
    if (zoneAt(x, z, 0.5)) continue;
    cards.push({ name: rng() < 0.75 ? 'reed-clump' : 'cattail-clump', x: x + rng() * 0.4, z, h: 1.4 + rng() * 1.2 });
  }
  // 오솔길 가장자리: 풀포기로 덮어 흙길 경계를 부드럽게
  const rocks: { x: number; z: number; r: number; moss: number }[] = [];
  for (const [a, b] of RIVER_TRAILS) {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    const nx = -dz / len;
    const nz = dx / len;
    for (let t = 0.6; t < len - 0.3; t += 0.75)
      for (const sd of [-1, 1]) {
        const off = TRAIL_HALF + 0.15 + rng() * 0.15;
        const x = a.x + (dx / len) * t + nx * off * sd;
        const z = a.z + (dz / len) * t + nz * off * sd;
        if (trailDist(x, z, RIVER_TRAILS) < TRAIL_HALF) continue;
        if (rng() < 0.55) rocks.push({ x, z, r: 0.08 + rng() * 0.08, moss: rng() * 0.3 });
        if (rng() < 0.85) cards.push({ name: rng() < 0.5 ? 'grass-1' : 'grass-2', x: x + nx * sd * 0.3, z: z + nz * sd * 0.3, h: 0.3 + rng() * 0.25, planes: 2 });
      }
  }
  cardClumps(root, cards, rng);
  // 물가 바위
  for (let n = 0; n < 40; n++) {
    const x = RIVER_AREA.x0 - 4 + rng() * (w + 8);
    const z = RIVER_WATER.z1 + 0.6 - rng() * 1.6;
    if (zoneAt(x, z, 0.5)) continue;
    rocks.push({ x, z, r: 0.25 + rng() * 0.45, moss: 0.2 + rng() * 0.4 });
  }
  lumpRocks(root, rocks, rng);

  // ── 통로 둘: 여기 남쪽 끝(북쪽을 본다) · 외곽 사냥터 흑기사 폐허 옆(오솔길 쪽을 본다)
  anim.push(passage(root, RIVER_PORTAL.x, RIVER_PORTAL.z, 0, rng));
  const gateYaw = Math.atan2(RIVER_GATE.stand.x - RIVER_GATE.x, RIVER_GATE.stand.z - RIVER_GATE.z);
  const gateAnim = passage(s, RIVER_GATE.x, RIVER_GATE.z, gateYaw, rng);
  // 통로 위 이름판 (카메라 쪽을 본다): 어디로 가는지 · 몇 레벨부터인지
  const label = (x: number, z: number, text: string, parent: THREE.Object3D) => {
    const board = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.56), new THREE.MeshBasicMaterial({ map: signTexture(text), color: 0xe8e2da, alphaTest: 0.5, side: THREE.DoubleSide }));
    board.position.set(x, 3.55, z + 0.2);
    board.rotation.x = -0.25;
    parent.add(board);
  };
  label(RIVER_GATE.x, RIVER_GATE.z, `${RIVER_AREA.name} Lv.${RIVER_LEVEL}`, s);
  label(RIVER_PORTAL.x, RIVER_PORTAL.z, '외곽 사냥터', root);

  // 달빛이 강에 비치게 (강 위 차가운 점광)
  const moon = new THREE.PointLight(0xb8d8ff, 6, 40, 1.6);
  moon.position.set(CX, 9, RIVER_WATER.z1 - 6);
  root.add(moon);

  return {
    update(t: number, px: number) {
      const sec = t / 60;
      // 외곽 쪽 통로는 root 밖에 있어 늘 돈다. 멀리(외곽 쪽)에 있으면 강변은 그리지 않는다
      gateAnim(sec);
      root.visible = Math.abs(px - CX) < 90;
      if (!root.visible) return;
      for (const f of anim) f(sec);
    },
  };
}
