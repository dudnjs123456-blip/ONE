import * as THREE from 'three';
import type { ChoreKind } from '../city/chores';
import { chorePose, type ArmPose, type ChorePose } from './chorePose';
import { addOutline, setupMToonRim, updateMToonRim, type MToonRim } from './lookFx';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils, type VRM, type VRMHumanBoneName } from '@pixiv/three-vrm';
import type { Fighter } from '../core/fighter';
import { smooth, type FrameClock } from './clock';
import { track } from './loadTracker';
import { OutfitDresser, keepFieldOutline } from './outfitKit';
import { FACE_KEYS, MOOD_FACE, eyesBusy, type FaceKey } from './moodFace';
import { sleepBreath, sleepMotion } from './sleepMotion';
import { sharedNow } from '../city/worldClock';
import { Garment } from './garmentKit';
import { SLEEPWEAR, garmentPieces, hasBodyUnderClothes } from '../data/fashion';
import { BODY_TYPES } from './looks';
import type { PlayerMood } from '../data/npcs';
import {
  CLIP_BONES,
  CLIP_PARENTS,
  WALK_SPEED_MAX,
  chooseClip,
  loadClipLibrary,
  measureGaits,
  sampleChoice,
  strideFor,
  type ClipBone,
  type ClipChoice,
  type ClipLibrary,
  type GaitSet,
} from './clips';
import {
  Heading,
  Locomotion,
  Mannequin,
  PoseSpring,
  backTurnPivot,
  backTurnPivotPoint,
  backTurnSpin,
  supportFootAnchor,
  FootLock,
  type LegDims,
  kicking,
  attackBoost,
  handPose,
  lightenArms,
  poseFor,
  type Appearance,
  type CharacterView,
  type HeroinePalette,
  type LimbTip,
  type RestPose,
} from './mannequin';

/** 같은 파일을 여러 캐릭터가 쓰면 다운로드는 한 번만 */
const buffers = new Map<string, Promise<ArrayBuffer>>();

/** 게임 메뉴에 있을 때 주인공 모델을 미리 받아 둔다 (들어가자마자 바로 보이게) */
export function preloadVrm(url: string) {
  void fetchBuffer(url).catch(() => {});
}

function fetchBuffer(url: string) {
  let p = buffers.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`${url}: ${r.status}`);
      return r.arrayBuffer();
    });
    buffers.set(url, p);
  }
  return p;
}

async function loadVrm(url: string): Promise<VRM> {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const gltf = await loader.parseAsync(await fetchBuffer(url), '');
  const vrm = gltf.userData.vrm as VRM;
  VRMUtils.removeUnnecessaryVertices(gltf.scene);
  VRMUtils.combineSkeletons(gltf.scene);
  VRMUtils.rotateVRM0(vrm); // VRM 0.x 는 -Z 를 보므로 1.0 과 같게 +Z 로
  if (vrm.meta?.metaVersion === '0') tameVroid0(vrm);
  vrm.scene.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = true;
      o.frustumCulled = false; // 스킨 메시는 경계 상자가 정확하지 않아 가끔 사라지는 것 방지
    }
  });
  return vrm;
}

/**
 * 옛 VRoid(0.x) 샘플 재질 다듬기: 옷의 반사 그림(matcap)이 검은 바지에 금색 광택으로 번져서
 * 다리를 들면 허벅지가 금색 덩어리처럼 보인다 → 옷 광택만 끈다 (안쪽 보라 머리는 원래 디자인)
 */
function tameVroid0(vrm: VRM) {
  const seen = new Set<THREE.Material>();
  vrm.scene.traverse((o) => {
    const mats = (o as THREE.Mesh).material;
    for (const m of Array.isArray(mats) ? mats : mats ? [mats] : []) {
      const mt = m as THREE.Material & { isMToonMaterial?: boolean; matcapFactor?: THREE.Color };
      if (!mt.isMToonMaterial || seen.has(m)) continue;
      seen.add(m);
      if (/_CLOTH/.test(m.name)) mt.matcapFactor?.setScalar(0);
    }
  });
}

/** T포즈(정규화 포즈)에서 팔을 몸 옆으로 내리는 각도 */
const ARM_HANG = 1.3;
const FINGERS = ['Index', 'Middle', 'Ring', 'Little'] as const;
const SEGMENTS = ['Proximal', 'Intermediate', 'Distal'] as const;

// 매 프레임 쓰는 임시 값 (새로 만들지 않고 재사용해서 메모리 정리로 끊기는 일을 줄인다)
const _e = new THREE.Euler();
const _q = new THREE.Quaternion();
const _axL = new THREE.Vector3();
const _lockV = new THREE.Vector3();

/**
 * 대기 클립(Quaternius Idle_Loop)은 원래 운동하듯 선 자세라 한 발이 앞으로 나오고 두 다리가 벌어지며 팔이 옆 · 뒤로 뜬다.
 * 그대로 입히면 가만히 서 있을 때 엉성해 보여서, 대기 동작일 때만 다리는 곧게 모으고 팔은 몸 옆으로 내린다 (숨 쉬는 흔들림은 남긴다).
 * 값은 T포즈 대비 월드 회전 (클립 데이터와 같은 기준)
 */
// 팔은 클립 팔을 대부분(0.8) 이 자세로 바꾼다. 절반만 섞으면 막대처럼 곧게 내려와 손이 치마 옆에 박혔다 (2027-01-02 사용자 의견)
const IDLE_SOFTEN = { legs: 0.55, arms: 0.8 } as const;
/**
 * T포즈 팔(옆으로 뻗음) → 몸 옆으로 내린다. out = 바깥으로 벌림(치마 · 엉덩이에 손이 안 박히게), fwd = 앞으로.
 * 아래팔 · 손은 팔꿈치를 굽혀 손이 허벅지 앞쪽으로 살짝 온다. 좌우를 조금 다르게 해 마네킹처럼 똑같지 않게
 */
const idleArm = (side: 1 | -1, out: number, fwd: number) => {
  const to = new THREE.Vector3(side * out, -1, fwd).normalize();
  return new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(side, 0, 0), to);
};
const IDLE_POSE: Partial<Record<VRMHumanBoneName, THREE.Quaternion>> = {
  leftUpperArm: idleArm(1, 0.3, -0.04),
  leftLowerArm: idleArm(1, 0.2, 0.42),
  leftHand: idleArm(1, 0.12, 0.6),
  rightUpperArm: idleArm(-1, 0.26, 0.02),
  rightLowerArm: idleArm(-1, 0.16, 0.5),
  rightHand: idleArm(-1, 0.1, 0.68),
};
const IDLE_LEGS: VRMHumanBoneName[] = ['leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'leftToes', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot', 'rightToes'];
const _identity = new THREE.Quaternion();
const _axR = new THREE.Vector3();
const _qRoll = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);
const _fwd = new THREE.Vector3(0, 0, 1);
const _qC = new THREE.Quaternion();
const _eA = new THREE.Euler();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vS = new THREE.Vector3();

/**
 * 머리카락 점 표시 (모양마다 한 번만 계산). 머리카락이 몸 모양에 합쳐진 모델도 있어서, 각 점이 가장 많이 따르는 뼈 이름으로 가린다.
 * 베개·매트리스에 머리카락이 눌리는 건 자연스러워서 침대 윗면 맞춤에서 뺀다
 */
const _hairMasks = new WeakMap<THREE.BufferGeometry, Uint8Array | null>();
function hairMask(m: THREE.Mesh): Uint8Array | null {
  const g = m.geometry;
  if (_hairMasks.has(g)) return _hairMasks.get(g)!;
  let mask: Uint8Array | null = null;
  const n = g.attributes.position.count;
  if (/hair/i.test(m.name)) mask = new Uint8Array(n).fill(1);
  else if ((m as THREE.SkinnedMesh).isSkinnedMesh && g.attributes.skinIndex && g.attributes.skinWeight) {
    const isHair = (m as THREE.SkinnedMesh).skeleton.bones.map((b) => /hair/i.test(b.name));
    if (isHair.some(Boolean)) {
      mask = new Uint8Array(n);
      const si = g.attributes.skinIndex;
      const sw = g.attributes.skinWeight;
      for (let i = 0; i < n; i++) {
        let bw = -1;
        let bi = 0;
        for (let c = 0; c < 4; c++) {
          const w = sw.getComponent(i, c);
          if (w > bw) {
            bw = w;
            bi = si.getComponent(i, c);
          }
        }
        mask[i] = isHair[bi] ? 1 : 0;
      }
    }
  }
  _hairMasks.set(g, mask);
  return mask;
}

/** 절차적 포즈가 직접 움직이지 않는 뼈. 매 프레임 기본 자세로 돌려서 클립이 끝난 뒤 자세가 남지 않게 */
// 손목(leftHand · rightHand)은 매 프레임 handPose 로 정하므로 여기 넣지 않는다
const UNDRIVEN: VRMHumanBoneName[] = ['upperChest', 'neck', 'leftShoulder', 'rightShoulder', 'leftToes', 'rightToes'];

/** 손가락 마디별 굽힘 [편 손, 꽉 쥔 주먹] (rad). 가운데 마디를 가장 많이, 끝마디는 덜 */
const FINGER_CURL: Record<(typeof SEGMENTS)[number], [number, number]> = {
  Proximal: [0.35, 1.4],
  Intermediate: [0.5, 1.65],
  Distal: [0.3, 1.05],
};
/** 새끼 · 약지는 조금 더 말린다 (주먹이 둥글게 닫힌다) */
const FINGER_EXTRA: Record<(typeof FINGERS)[number], number> = { Index: -0.06, Middle: 0, Ring: 0.06, Little: 0.12 };

/** 주먹 쥐기: grip 0 = 편 손, 1 = 꽉 쥔 주먹. 엄지는 손바닥 쪽으로 접어 검지 · 중지 위를 덮는다 */
function setGrip(vrm: VRM, side: 'left' | 'right', grip: number) {
  const s = side === 'left' ? -1 : 1;
  for (const fg of FINGERS) {
    for (const seg of SEGMENTS) {
      const [open, fist] = FINGER_CURL[seg];
      const a = open + (fist - open) * grip + FINGER_EXTRA[fg] * grip;
      vrm.humanoid.getNormalizedBoneNode(`${side}${fg}${seg}` as VRMHumanBoneName)?.rotation.set(0, 0, s * a);
    }
  }
  const sweep = -s;
  const thumb = (seg: string) => vrm.humanoid.getNormalizedBoneNode(`${side}Thumb${seg}` as VRMHumanBoneName);
  thumb('Metacarpal')?.rotation.set(0.2 + 0.35 * grip, (0.2 + 0.4 * grip) * sweep, 0);
  thumb('Proximal')?.rotation.set(0.2 + 0.5 * grip, (0.1 + 0.35 * grip) * sweep, 0);
  thumb('Distal')?.rotation.set(0.15 + 0.55 * grip, 0, 0);
}
const X_AXIS = new THREE.Vector3(1, 0, 0);

/** 소파 자세 한 장: 골반의 월드 위치, 몸 방향(YXZ), 뼈 회전, 표정 */
interface SofaPose {
  hx: number;
  hy: number;
  hz: number;
  rx: number;
  ry: number;
  rz: number;
  bones: Map<VRMHumanBoneName, THREE.Quaternion>;
  phone: number;
  blink: number;
  aa: number;
  happy: number;
  /** 서서 하는 동작 (1): 골반은 서 있는 높이 + hy 만큼 (뛰기) */
  stand: number;
  /** 오른손에 마이크 */
  mic: number;
}

const SOFA_BONES: VRMHumanBoneName[] = [
  'spine', 'chest', 'upperChest', 'neck', 'head',
  'leftUpperArm', 'leftLowerArm', 'rightUpperArm', 'rightLowerArm', 'leftHand', 'rightHand',
  'leftUpperLeg', 'leftLowerLeg', 'rightUpperLeg', 'rightLowerLeg', 'leftFoot', 'rightFoot',
];

const smoothstep = (a: number, b: number, x: number) => {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
};

/** 오른손 마이크를 입 앞으로: 팔을 앞으로 들고 팔꿈치를 접는다 */
function micArm(arm: (side: 'left' | 'right', sh: number, el: number, ar: number, tw?: number) => void, wob: number) {
  arm('right', -1.3 + wob, -2.4, 0.06, -0.35);
}

/**
 * 소파 동작별 자세. f = 그 동작을 시작하고 지난 프레임 (반복 동작용).
 * 앉은 자세들은 TV 를 보고(sit), 옆으로 눕기는 서쪽 팔걸이에 머리를 괴고 TV 쪽을 본다(lie)
 */
function sofaPose(act: string, f: number, r: RestPose): SofaPose {
  const bones = new Map<VRMHumanBoneName, THREE.Quaternion>();
  const P: SofaPose = { hx: r.sit.x, hy: r.seatY ?? 0.45, hz: r.sit.z, rx: 0, ry: r.sit.yaw, rz: 0, bones, phone: 0, blink: 0, aa: 0, happy: 0, stand: 0, mic: 0 };
  const q = (x: number, y = 0, z = 0) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, 'XYZ'));
  const arm = (side: 'left' | 'right', sh: number, el: number, ar: number, tw = 0) => {
    const hang = ARM_HANG - ar;
    const L = side === 'left';
    bones.set(L ? 'leftUpperArm' : 'rightUpperArm', q(sh, tw, L ? -hang : hang));
    const ax = L ? new THREE.Vector3(Math.cos(hang), Math.sin(hang), 0) : new THREE.Vector3(Math.cos(hang), -Math.sin(hang), 0);
    bones.set(L ? 'leftLowerArm' : 'rightLowerArm', new THREE.Quaternion().setFromAxisAngle(ax, el));
  };
  const leg = (side: 'left' | 'right', hip: number, knee: number, ab = 0.05, foot = 0) => {
    const L = side === 'left';
    bones.set(L ? 'leftUpperLeg' : 'rightUpperLeg', q(hip, 0, L ? ab : -ab));
    bones.set(L ? 'leftLowerLeg' : 'rightLowerLeg', q(knee));
    bones.set(L ? 'leftFoot' : 'rightFoot', q(foot));
  };
  const breathe = Math.sin(f * 0.06) * 0.03;
  // 기본: 바르게 앉아 두 손은 무릎 위
  for (const n of ['upperChest', 'neck', 'leftHand', 'rightHand'] as const) bones.set(n, q(0));
  bones.set('spine', q(0.06));
  bones.set('chest', q(breathe));
  bones.set('head', q(0.05));
  // 허벅지는 좌석 위에 수평, 종아리는 소파 앞으로 수직 (쿠션·몸통을 뚫지 않게)
  leg('left', -1.55, 1.5);
  leg('right', -1.55, 1.5);
  arm('left', -0.5, -0.95, -0.05);
  arm('right', -0.5, -0.95, -0.05);

  switch (act) {
    case 'relax': {
      // 등받이에 푹 기대 두 팔을 등받이 위에 걸치고 다리를 쭉 뻗는다
      P.rx = -0.32;
      P.hz -= 0.06; // 엉덩이를 앞으로 빼고 기댄다 (등이 쿠션에 묻히지 않게)
      bones.set('spine', q(-0.05));
      bones.set('head', q(0.28 + breathe * 0.5));
      leg('left', -1.22, 1.2, 0.16, 0.1);
      leg('right', -1.28, 1.3, 0.12, 0.1);
      arm('left', 0.85, -0.35, 0.72);
      arm('right', 0.85, -0.35, 0.72);
      break;
    }
    case 'phone': {
      // 고개를 숙이고 두 손으로 휴대폰. 가끔 엄지로 넘기며 고개를 까딱
      P.phone = 1;
      bones.set('chest', q(0.12 + breathe));
      bones.set('head', q(0.5 + Math.sin(f * 0.025) * 0.05, Math.sin(f * 0.011) * 0.1));
      arm('left', -0.7, -1.95, -0.5);
      arm('right', -0.75, -1.9 + Math.max(0, Math.sin(f * 0.2)) * 0.12, -0.5);
      leg('left', -1.55, 1.45, 0.03);
      leg('right', -1.62, 1.5, -0.1); // 다리를 살짝 꼰 듯이
      break;
    }
    case 'doze': {
      // 기대앉아 꾸벅꾸벅: 고개가 천천히 떨어졌다 퍼뜩 든다
      P.rx = -0.22;
      P.hz -= 0.03;
      P.blink = 1;
      const c = (f % 260) / 260;
      const nod = c < 0.85 ? smoothstep(0, 0.85, c) : 1 - smoothstep(0.85, 0.9, c);
      bones.set('head', q(0.15 + nod * 0.55, 0, nod * 0.18));
      bones.set('chest', q(0.05 + breathe * 1.5));
      leg('left', -1.35, 1.25, 0.1);
      leg('right', -1.35, 1.25, 0.1);
      arm('left', -0.15, -0.75, -0.3);
      arm('right', -0.15, -0.75, -0.3);
      break;
    }
    case 'cheer': {
      // TV 보며 응원: 박수 치다가 두 팔 번쩍 "와!"
      const c = f % 130;
      const up = smoothstep(80, 90, c) * (1 - smoothstep(118, 130, c));
      const clap = 0.5 + 0.5 * Math.sin(f * 0.55);
      P.happy = 1;
      P.aa = up * 0.8;
      P.rx = 0.08;
      P.hy += up * 0.04 + clap * 0.008;
      bones.set('head', q(-0.05 - up * 0.2));
      const sh = -1.15 + (-2.7 + 1.15) * up;
      const ar = -0.32 + clap * 0.25 * (1 - up) + up * 0.55;
      arm('left', sh, -0.55 + up * 0.3, ar);
      arm('right', sh, -0.55 + up * 0.3, ar);
      leg('left', -1.65, 1.6 - up * 0.3);
      leg('right', -1.65, 1.6 - up * 0.3);
      break;
    }
    case 'stretch': {
      // 기지개: 두 팔을 머리 위로 쭉, 다리도 쭉 폈다가 돌아온다 (약 3초)
      const u = smoothstep(0, 45, f) * (1 - smoothstep(130, 175, f));
      P.rx = -0.12 * u;
      P.blink = u > 0.6 ? 1 : 0;
      P.aa = u * 0.5;
      bones.set('chest', q(-0.18 * u + breathe));
      bones.set('head', q(0.05 - 0.35 * u));
      const lerp = (a: number, b: number) => a + (b - a) * u;
      arm('left', lerp(-0.5, -2.95), lerp(-0.95, -0.12), lerp(-0.05, 0.12));
      arm('right', lerp(-0.5, -2.95), lerp(-0.95, -0.12), lerp(-0.05, 0.12));
      leg('left', lerp(-1.55, -1.45), lerp(1.5, 0.35), 0.05, 0.5 * u);
      leg('right', lerp(-1.55, -1.45), lerp(1.5, 0.35), 0.05, 0.5 * u);
      break;
    }
    case 'kSit': {
      // 소파에 앉아 마이크를 입에 대고 부른다: 몸을 박자에 맞춰 좌우로, 왼손은 무릎에서 까딱
      P.mic = 1;
      P.happy = 0.4;
      P.aa = 0.25 + 0.45 * Math.max(0, Math.sin(f * 0.21));
      const beat = Math.sin(f * 0.105);
      P.rz = beat * 0.05;
      bones.set('chest', q(0.04 + breathe, beat * 0.06));
      bones.set('head', q(-0.08, beat * 0.1, beat * 0.08));
      micArm(arm, 0);
      arm('left', -0.55 + Math.max(0, beat) * 0.15, -0.95, -0.02);
      leg('left', -1.55, 1.5 - Math.max(0, beat) * 0.12);
      leg('right', -1.55, 1.5 - Math.max(0, -beat) * 0.12);
      break;
    }
    case 'kTamb': {
      // 앉아서 탬버린: 오른손을 머리 옆으로 들고 흔들며, 왼손으로 '착!' 친다
      P.happy = 1;
      P.aa = 0.3;
      const c = f % 40;
      const hit = c < 6 ? 1 - c / 6 : 0;
      const shake = Math.sin(f * 0.9) * 0.18;
      bones.set('head', q(-0.05, Math.sin(f * 0.1) * 0.12));
      arm('right', -2.0 + shake * 0.4, -0.9, 0.35 + shake);
      arm('left', -1.4 + hit * 0.4, -0.7 - hit * 0.5, -0.1);
      leg('left', -1.6, 1.55);
      leg('right', -1.6, 1.55);
      break;
    }
    case 'kStand':
    case 'kHype':
    case 'kDance': {
      // 서서 부르기: 화면 앞에서 마이크를 입에 대고. 신나게 = 박자에 맞춰 뛰며 왼주먹을 번쩍,
      // 춤추며 = 엉덩이를 흔들며 좌우로 스텝
      const st = r.stand ?? r.sit;
      P.hx = st.x;
      P.hz = st.z;
      P.ry = st.yaw;
      P.stand = 1;
      P.hy = 0;
      P.mic = 1;
      P.aa = 0.3 + 0.5 * Math.max(0, Math.sin(f * 0.21));
      for (const n of ['spine', 'chest'] as const) bones.set(n, q(0));
      leg('left', 0, 0.04, 0.07, 0);
      leg('right', 0, 0.04, 0.07, 0);
      micArm(arm, 0);
      if (act === 'kStand') {
        // 왼손은 천천히 앞으로 뻗었다 가슴으로 (감정 잡기)
        const sway = Math.sin(f * 0.05);
        P.rz = sway * 0.04;
        P.happy = 0.3;
        P.blink = Math.sin(f * 0.02) > 0.7 ? 1 : 0;
        bones.set('chest', q(breathe, sway * 0.08));
        bones.set('head', q(-0.12, sway * 0.12, sway * 0.06));
        const reach = 0.5 + 0.5 * Math.sin(f * 0.03);
        arm('left', -0.4 - reach * 0.9, -0.3 - (1 - reach) * 1.2, 0.15 + reach * 0.3);
      } else if (act === 'kHype') {
        // 박자마다 콩콩 뛰고, 착지할 때 무릎을 굽힌다. 왼주먹은 하늘로
        const ph = (f % 30) / 30;
        const hop = Math.sin(ph * Math.PI);
        P.hy = hop * 0.13 - (1 - hop) * 0.05;
        P.happy = 1;
        P.aa = 0.6 + hop * 0.35;
        bones.set('chest', q(-0.1 * hop));
        bones.set('head', q(-0.2 + (1 - hop) * 0.25));
        leg('left', -0.35 * (1 - hop), 0.6 * (1 - hop) + 0.05, 0.12, 0.2 * hop);
        leg('right', -0.35 * (1 - hop), 0.6 * (1 - hop) + 0.05, 0.12, 0.2 * hop);
        arm('left', -2.9 + (1 - hop) * 0.5, -0.15 - (1 - hop) * 0.4, 0.1);
      } else {
        // 엉덩이를 좌우로 흔들며 옆으로 한 발씩, 왼팔은 크게 흔든다
        const sw = Math.sin(f * 0.11);
        P.hx += Math.cos(st.yaw) * sw * 0.12;
        P.hz -= Math.sin(st.yaw) * sw * 0.12;
        P.hy = -0.04 + Math.abs(sw) * 0.02;
        P.rz = -sw * 0.12;
        P.happy = 1;
        bones.set('spine', q(0, 0, sw * 0.15));
        bones.set('chest', q(0.02, sw * 0.15, -sw * 0.1));
        bones.set('head', q(-0.08, -sw * 0.15, sw * 0.12));
        leg('left', -0.15 - Math.max(0, sw) * 0.2, 0.25 + Math.max(0, sw) * 0.35, 0.14);
        leg('right', -0.15 - Math.max(0, -sw) * 0.2, 0.25 + Math.max(0, -sw) * 0.35, 0.14);
        arm('left', -0.6 + sw * 0.9, -0.5, 0.45 + Math.abs(sw) * 0.4);
      }
      break;
    }
    case 'lounge': {
      // 옆으로 누워 팔걸이에 팔을 괴고 TV 보기 (침대처럼 바로 눕지 않는다)
      P.hx = r.lie.x;
      P.hy = r.lie.y;
      P.hz = r.lie.z;
      P.ry = r.lie.yaw;
      P.rz = -(Math.PI / 2 - 0.32);
      bones.set('spine', q(0.12));
      bones.set('chest', q(0.04 + breathe));
      bones.set('head', q(0.1, 0, 0.3));
      leg('left', -0.7, 1.25, 0.02, 0.3);
      leg('right', -0.95, 1.05, -0.02, 0.3);
      arm('left', -0.25, -2.3, 2.35);
      arm('right', -0.15, -0.3, -0.2 + Math.sin(f * 0.02) * 0.03);
      break;
    }
  }
  return P;
}

/**
 * VRM 3D 모델 캐릭터. 기존 절차적 포즈(poseFor)를 VRM 표준 휴머노이드 뼈대에 옮겨서
 * 같은 기술 모션·판정을 그대로 쓴다. 로딩 중에는 절차적 모델(fallback)을 보여준다.
 *
 * 그 위에 모션캡처 클립(달리기·펀치·피격 등)이 있는 상태는 클립으로 덮어쓴다 (하이브리드).
 * 클립이 없는 기술(발차기·어퍼·대시·횡이동)은 절차적 포즈 그대로.
 */
export class VrmCharacter implements CharacterView {
  readonly root = new THREE.Group();
  casual = false;
  /** 차원 사냥터: 권투 가드 대신 가벼운 팔 (mannequin.lightenArms) */
  lightArms = false;
  warding = false;
  /** 주먹 쥔 정도 (부드럽게 따라간다) */
  private gripL = 1;
  private gripR = 1;
  rest: RestPose | null = null;
  /** 두 손으로 낚싯대를 쥔 자세 (pitch = 대를 든 각도 rad). null = 안 쥠 */
  hold: { pitch: number } | null = null;
  private holdW = 0;
  /** 집안일 동작 (샤워·설거지·빨래…). t = 시작한 지 프레임 */
  chore: { kind: ChoreKind; t: number } | null = null;
  private choreW = 0;
  /** 단계가 바뀔 때 툭 끊기지 않게 따라가는 지금 자세 */
  private choreCur: ChorePose | null = null;
  private holdPitch = 0.5;
  private fallback: Mannequin;
  /** 앉아서 휴대폰 보기·쳐다보기 섞는 정도 (부드럽게) */
  private phoneW = 0;
  private lookW = 0;
  private lookYaw = 0;
  private phoneMesh: THREE.Group | null = null;
  /** 노래방 마이크 (노래 부를 때만 보인다): 오른손에 쥔다 */
  private micMesh: THREE.Group | null = null;
  /** 소파 동작 중 표정 (눈 감기·입 벌림·웃음) */
  private sofaFace: { blink: number; aa: number; happy: number } | null = null;
  /** VRM 을 못 불러와서 상자 인형으로 대신하는 중 */
  private failed = false;
  private vrm: VRM | null = null;
  /**
   * VRM 0.x 모델 (VRoid 샘플 등): 모델 자체가 -Z 를 본다. 자세 계산은 1.0 기준(+Z)으로 하고,
   * 모델에 넘기기 직전에만 0.x 방향으로 바꾼다 (뼈 회전 x·z 부호 반대, 몸 방향 180°).
   */
  private v0 = false;
  /** 모델을 다 불러왔다 (실패해서 상자 인형을 쓰게 된 것도 포함) */
  get loaded() {
    return !!this.vrm || this.failed;
  }
  private disposed = false;
  private spring = new PoseSpring();
  private heading = new Heading();
  private footLock = new FootLock();
  private loco = new Locomotion();
  private rig = { thigh: 0.42, shin: 0.42, hipsY: 0.85, hipX: 0.09 };
  /** 이 모델 다리 길이로 잰 걷기·달리기 보폭 (클립·모델 둘 다 불러온 뒤 한 번 계산) */
  private gait: GaitSet | null = null;
  /** 림 라이트를 넣을 MToon 재질들 */
  private rims: MToonRim[] = [];
  private lastPos = new THREE.Vector3(1e9, 0, 0);
  private blinkSeed = Math.floor(Math.random() * 200);
  /** 코디 (모델을 불러오기 전에 정해지면 기다렸다 입힌다) */
  private dresser: OutfitDresser | null = null;
  private outfit: string[] = [];
  /** 입은 진짜 옷들 (옷 파일: 티셔츠·반바지·신발 …) · 그 목록 열쇠 ('' = 기본 옷) · 이 캐릭터의 몸 id */
  private garments: Garment[] = [];
  private garmentUrl = '';
  private readonly bodyId: string;
  /** 몸 재질의 림 라이트 (갈아입은 옷의 것은 따로 더한다) */
  private baseRims: MToonRim[] = [];
  /** 숫자 키 대사 등으로 잠깐 짓는 표정 (until = performance.now 기준) */
  private faceMood: { mood: PlayerMood; until: number } | null = null;
  /** 지금 섞여 있는 표정 값 (부드럽게 바뀌도록) */
  private faceNow: Partial<Record<FaceKey, number>> = {};

  // 모션캡처 클립 재생 상태
  private lib: ClipLibrary | null = null;
  /** 0 = 절차적 포즈, 1 = 클립 */
  private clipW = 0;
  private lastChoice: ClipChoice | null = null;
  private parentOf = new Map<ClipBone, ClipBone>();
  private deltas = new Map<ClipBone, THREE.Quaternion>();
  private hipsOff = new THREE.Vector3();
  private hipsRest = new THREE.Vector3();
  /** 클립끼리 바뀔 때 직전 화면 자세에서 짧게 이어주기 */
  private xfade = 1;
  private snap = new Map<ClipBone, THREE.Quaternion>();
  private prevFinal = new Map<ClipBone, THREE.Quaternion>();
  private tmpQ = new THREE.Quaternion();
  private tmpV = new THREE.Vector3();

  constructor(url: string, fallback: HeroinePalette, tint?: number) {
    this.bodyId = BODY_TYPES.find((b) => b.url === url)?.id ?? '';
    // 상자 인형은 VRM 을 못 불러왔을 때만 쓴다 (불러오는 동안 상자 몸이 비치지 않게 아무것도 안 보인다)
    this.fallback = new Mannequin({ kind: 'heroine', palette: fallback });
    loadClipLibrary().then((lib) => (this.lib = lib));
    track(loadVrm(url))
      .then((vrm) => {
        if (this.disposed) VRMUtils.deepDispose(vrm.scene);
        else this.attach(vrm, tint);
      })
      .catch((e) => {
        console.warn('VRM 로딩 실패, 기본 모델을 씁니다:', e);
        this.failed = true;
        this.root.add(this.fallback.root);
      });
  }

  update(f: Fighter, c: FrameClock) {
    const vrm = this.vrm;
    if (!vrm) {
      if (this.failed) this.fallback.update(f, c);
      return;
    }

    const t = c.t;
    const lp = f.lerped(c.alpha);
    if (!this.gait && this.lib) this.gait = measureGaits(this.lib, this.rig);
    const prevSpeed = Math.hypot(this.loco.fwd, this.loco.lat);
    // 한 주기(두 걸음)에 나아가는 거리: 달리기는 클립에서 잰 보폭 (딛은 발이 미끄러지지 않게), 철권 스텝 0.8m
    const runStride = (this.gait && strideFor(this.gait, prevSpeed, this.casual)) ?? (this.casual && prevSpeed < WALK_SPEED_MAX ? 1.35 : 1.7);
    this.loco.update(lp, c.dt, f.state === 'run' ? runStride : 0.8);
    const base = poseFor(f, t, c.sub, this.loco);
    const target = this.lightArms ? lightenArms(base, f, t, this.warding) : base;
    // 관절별 스프링: 골반 → 몸통 → 팔 순으로 시차를 두고 따라와 사람 같은 무게감
    const p = this.spring.step(target, c.dt, attackBoost(f), kicking(f));
    const speed = Math.hypot(this.loco.fwd, this.loco.lat);
    const { yaw, bank } = this.heading.update(Math.atan2(lp.fx, lp.fz), c.dt, f.state === 'attack', speed);
    const bone = (n: VRMHumanBoneName) => vrm.humanoid.getNormalizedBoneNode(n);

    // 뒤돌려차기: 왼발을 축으로 돌도록 위치 보정
    const legs: LegDims = { hipX: this.rig.hipX, hipY: -0.05, thigh: this.rig.thigh, shin: this.rig.shin };
    const spin = backTurnSpin(f, c.sub);
    const axis = backTurnPivotPoint(legs);
    const pivot = backTurnPivot(spin, yaw, axis.x, axis.z);
    vrm.scene.position.set(lp.x + pivot.x, lp.y, lp.z + pivot.z);
    vrm.scene.rotation.y = yaw + spin;

    // 골반 높이: 다리 각도로 발이 바닥에 닿는 높이를 계산 (누우면 바닥 가까이)
    const { thigh, shin, hipsY } = this.rig;
    const ext = (hp: number, kn: number, ab: number) => (thigh * Math.cos(hp) + shin * Math.cos(hp + kn)) * Math.cos(ab);
    const grounded = hipsY - (thigh + shin - Math.max(ext(p.hpL, p.knL, p.abL + p.roll), ext(p.hpR, p.knR, p.abR - p.roll)));
    const hips = bone('hips')!;
    hips.position.y = grounded * (1 - p.drop) + 0.12 * p.drop;
    hips.rotation.set(p.tilt, p.hipYaw, p.roll + bank);

    // 상체: 숙임·비틀기를 척추와 가슴에 나눠서
    // 어깨의 전체 회전(twist) 중 골반이 돈 만큼을 빼고 척추·가슴에 나눈다
    const upper = p.twist - p.hipYaw;
    bone('spine')?.rotation.set(p.lean * 0.5, upper * 0.5, 0);
    bone('chest')?.rotation.set(p.lean * 0.5, upper * 0.5, 0);
    bone('head')?.rotation.set(-p.lean * 0.4, -p.twist * 0.7, 0); // 시선은 상대 쪽 유지

    // 팔: T포즈에서 내린 뒤 앞뒤로 휘두름. 팔꿈치는 '내린 팔' 기준 축으로 굽힌다
    const e = _e;
    // 팔 벌림(ar): 내리는 각도를 줄이면 바깥으로, 늘리면 몸통 쪽으로 붙는다
    const hangL = ARM_HANG - p.arL;
    const hangR = ARM_HANG - p.arR;
    bone('leftUpperArm')?.quaternion.setFromEuler(e.set(p.shL, 0, -hangL, 'XYZ'));
    bone('rightUpperArm')?.quaternion.setFromEuler(e.set(p.shR, 0, hangR, 'XYZ'));
    const axL = _axL.set(Math.cos(hangL), Math.sin(hangL), 0);
    const axR = _axR.set(Math.cos(hangR), -Math.sin(hangR), 0);
    bone('leftLowerArm')?.quaternion.setFromAxisAngle(axL, p.elL);
    bone('rightLowerArm')?.quaternion.setFromAxisAngle(axR, p.elR);
    // 손: 팔뚝을 제 길이 축으로 비틀고(주먹이 눕거나 선다), 손목을 굽히고, 주먹 쥔 정도를 바꾼다
    const hand = handPose(p, f, this.casual);
    bone('leftLowerArm')?.quaternion.multiply(_q.setFromAxisAngle(X_AXIS, hand.twL));
    bone('rightLowerArm')?.quaternion.multiply(_q.setFromAxisAngle(X_AXIS, hand.twR));
    bone('leftHand')?.quaternion.setFromEuler(e.set(0, -hand.dvL, -hand.flL, 'XYZ'));
    bone('rightHand')?.quaternion.setFromEuler(e.set(0, hand.dvR, hand.flR, 'XYZ'));
    const gk = smooth(0.3, c.dt);
    // 낚싯대를 쥐고 있으면 두 손 모두 꽉 쥔다
    const gripTo = (g: number) => (this.hold ? 1 : g);
    this.gripL += (gripTo(hand.gripL) - this.gripL) * gk;
    this.gripR += (gripTo(hand.gripR) - this.gripR) * gk;
    setGrip(vrm, 'left', this.gripL);
    setGrip(vrm, 'right', this.gripR);

    // 다리 (정규화 포즈에서 이미 아래로 뻗어 있음). 발은 바닥과 대략 평행하게
    bone('leftUpperLeg')?.rotation.set(p.hpL, 0, p.abL);
    bone('leftLowerLeg')?.rotation.set(p.knL, 0, 0);
    bone('rightUpperLeg')?.rotation.set(p.hpR, 0, -p.abR);
    bone('rightLowerLeg')?.rotation.set(p.knR, 0, 0);
    const foot = (hp: number, kn: number) => {
      const flat = -(hp + kn) * 0.7;
      const lifted = Math.min(1, Math.max(0, (-hp - 0.7) / 0.5)); // 허벅지를 40°→70° 들수록 발끝을 편다
      return flat + (0.45 - flat) * lifted;
    };
    bone('leftFoot')?.rotation.set(foot(p.hpL, p.knL), 0, 0);
    bone('rightFoot')?.rotation.set(foot(p.hpR, p.knR), 0, 0);

    this.applyClip(f, c, vrm);
    bone('hips')!.position.y += p.rise;
    // 발차기 중 디딤발이 옆으로 끌리지 않게 골반 위치를 보정
    const anchor = supportFootAnchor(f, p, bank, legs, c.sub);
    bone('hips')!.position.x += anchor.x;
    bone('hips')!.position.z += anchor.z;
    // 디딤발을 화면에서 그 자리에 고정 (몸 방향 보간·클립 섞임까지 포함한 실제 발 위치 기준)
    const lockSide = FootLock.side(f);
    let lockFoot: { x: number; z: number } | null = null;
    const lockNode = lockSide && bone(lockSide === 'L' ? 'leftFoot' : 'rightFoot');
    if (lockNode) {
      lockNode.updateWorldMatrix(true, false);
      const w = lockNode.getWorldPosition(_lockV);
      lockFoot = { x: w.x, z: w.z };
    }
    const lock = this.footLock.update(f, lockFoot, c.dt);
    vrm.scene.position.x += lock.x;
    vrm.scene.position.z += lock.z;
    vrm.scene.rotation.order = 'YXZ';
    vrm.scene.rotation.x = 0;
    vrm.scene.rotation.z = 0;
    this.sofaFace = null;
    this.sleepFace = null;
    this.sleepSide = 0;
    if (this.micMesh) this.micMesh.visible = false;
    if (this.rest && this.rest.t > 0) {
      if (this.rest.sofa) this.applySofa(vrm, this.rest, lp, yaw);
      else this.applyRest(vrm, this.rest, lp, yaw, t);
    }
    this.applyHold(vrm, c.dt);
    this.applyChore(vrm, c.dt);

    // 표정
    const em = vrm.expressionManager;
    if (em) {
      const hurt = f.state === 'hitstun' || f.state === 'launched';
      const down = f.state === 'knockdown' || f.state === 'ko';
      const blink = (t + this.blinkSeed) % 230 < 6;
      const sf = this.sofaFace as VrmCharacter['sofaFace']; // applySofa 가 바꿨을 수 있다
      const asleep = sf ? sf.blink > 0.5 : !!this.rest && this.rest.t > 0.85;
      // 기분 표정 (숫자 키 대사): 맞거나 공격하거나 소파 동작 중이 아닐 때만
      const fm = this.faceMood;
      if (fm && performance.now() > fm.until) this.faceMood = null;
      const mood = this.faceMood && !hurt && !down && !asleep && !sf && f.state !== 'attack' ? MOOD_FACE[this.faceMood.mood] : null;
      const slf = asleep && !sf && !hurt && !down ? (this.sleepFace as VrmCharacter['sleepFace']) : null;
      const want: Partial<Record<FaceKey, number>> = mood
        ? { ...mood, blink: Math.max(mood.blink ?? 0, blink && !eyesBusy(mood) ? 1 : 0) }
        : {
            blink: hurt || down || blink || asleep ? 1 : 0,
            angry: f.state === 'attack' ? 0.7 : 0,
            aa: f.state === 'attack' && f.isInActiveFrames() ? 0.6 : hurt ? 0.5 : (sf?.aa ?? slf?.aa ?? 0),
            happy: sf?.happy ?? slf?.happy ?? 0,
          };
      // 깜빡임은 바로, 나머지 표정은 몇 프레임에 걸쳐 바뀐다
      for (const k of FACE_KEYS) {
        const target = want[k] ?? 0;
        const cur = this.faceNow[k] ?? 0;
        const v = k === 'blink' && !mood ? target : cur + (target - cur) * 0.25;
        this.faceNow[k] = Math.abs(v - target) < 0.01 ? target : v;
        em.setValue(k, this.faceNow[k]!);
      }
    }

    updateMToonRim(this.rims);

    // 순간이동(라운드 리셋·부활)이면 머리카락/옷 물리가 튀지 않게 리셋
    const moved = vrm.scene.position.distanceTo(this.lastPos);
    this.lastPos.copy(vrm.scene.position);
    // 머리카락·옷 물리는 실제 흐른 시간으로 (탭 전환 등 큰 공백은 잘라냄)
    if (this.v0) {
      // 화면에 보이는 몸 방향: (rx, ry, rz) 다음에 모델을 180° 돌린 것과 같다
      const r = vrm.scene.rotation;
      r.set(-r.x, r.y + Math.PI, -r.z, 'YXZ');
      this.flipV0(vrm);
    }
    vrm.update(Math.min(c.dt, 1 / 20));
    for (const g of this.garments) g.update(Math.min(c.dt, 1 / 20));
    this.liftOffBed(vrm);
    this.keepFeetAboveGround(vrm, lp.y);
    // 다음 프레임 계산은 다시 1.0 기준 값에서 이어간다
    if (this.v0) this.flipV0(vrm);
    if (moved > 1) {
      vrm.springBoneManager?.reset();
      for (const g of this.garments) g.reset();
    }
  }

  /** 1.0 기준 자세 ↔ 0.x 모델 자세 (두 번 하면 원래대로): 모든 정규화 뼈 회전의 x·z, 골반 위치의 x·z 부호를 뒤집는다 */
  private flipV0(vrm: VRM) {
    for (const b of Object.values(vrm.humanoid.normalizedHumanBones)) {
      const n = b?.node;
      if (!n) continue;
      n.quaternion.x = -n.quaternion.x;
      n.quaternion.z = -n.quaternion.z;
    }
    const hips = vrm.humanoid.getNormalizedBoneNode('hips');
    if (hips) {
      hips.position.x = -hips.position.x;
      hips.position.z = -hips.position.z;
    }
  }

  /**
   * 소파: 서 있다가 앉고(r.t 0→1), 앉은 뒤엔 동작(기대앉기·옆으로 눕기·휴대폰·기지개·응원·졸기) 사이를 부드럽게 넘어간다.
   * 골반을 중심으로 몸을 돌려서 눕거나 기대도 자연스럽게 이어진다.
   */
  private applySofa(vrm: VRM, r: RestPose, lp: { x: number; y: number; z: number }, yaw: number) {
    const s = r.sofa!;
    const bone = (n: VRMHumanBoneName) => vrm.humanoid.getNormalizedBoneNode(n);
    const ease = (u: number) => u * u * (3 - 2 * u);
    const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
    const lerpAng = (a: number, b: number, u: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * u;
    const A = sofaPose(s.prev, s.pt, r);
    const B = sofaPose(s.act, s.at, r);
    const k = ease(Math.min(1, Math.max(0, s.k)));
    // 서 있는 자세 → 소파 자세 (몸 위치·방향), 뼈는 조금 먼저 따라간다
    const u = ease(Math.min(1, r.t));
    const wb = Math.min(1, r.t * 1.6);
    const hips = bone('hips')!;
    const standHy = hips.position.y;
    // 서서 하는 동작은 골반을 서 있는 높이로 (hy 는 뛰는 만큼만 더한다)
    const hyOf = (P: SofaPose) => (P.stand ? lp.y + standHy + P.hy : P.hy);
    const hipLocal = (P: SofaPose) => (P.stand ? standHy : this.rig.hipsY);
    const hx = lerp(lp.x, lerp(A.hx, B.hx, k), u);
    const hy = lerp(lp.y + standHy, lerp(hyOf(A), hyOf(B), k), u);
    const hz = lerp(lp.z, lerp(A.hz, B.hz, k), u);
    const ry = lerpAng(yaw, lerpAng(A.ry, B.ry, k), Math.min(1, u * 1.4));
    const rx = lerp(A.rx, B.rx, k) * u;
    const rz = lerp(A.rz, B.rz, k) * u;
    vrm.scene.rotation.set(rx, ry, rz, 'YXZ');
    // 골반이 (hx,hy,hz) 에 오도록 장면 루트 위치를 거꾸로 계산
    hips.position.y = lerp(standHy, lerp(hipLocal(A), hipLocal(B), k), wb);
    hips.quaternion.slerp(this.tmpQ.identity(), wb);
    const off = this.tmpV.set(hips.position.x, hips.position.y, hips.position.z).applyEuler(vrm.scene.rotation);
    vrm.scene.position.set(hx - off.x, hy - off.y, hz - off.z);
    const q = _q;
    for (const n of SOFA_BONES) {
      const a = A.bones.get(n);
      const b = B.bones.get(n);
      if (!a || !b) continue;
      bone(n)?.quaternion.slerp(q.copy(a).slerp(b, k), wb);
    }
    this.phoneW = lerp(A.phone, B.phone, k) * u;
    this.lookW = 0;
    if (this.phoneMesh) this.phoneMesh.visible = this.phoneW > 0.5;
    this.sofaFace = { blink: lerp(A.blink, B.blink, k) * u, aa: lerp(A.aa, B.aa, k) * u, happy: lerp(A.happy, B.happy, k) * u };
    if (this.micMesh) this.micMesh.visible = lerp(A.mic, B.mic, k) * u > 0.5;
  }

  /**
   * 침대에 눕기: 침대 옆에 서서 → 걸터앉고 → 다리를 올리며 뒤로 눕는다.
   * 몸 전체(장면 루트)의 위치·방향·뒤로 젖힘과 골반 높이·다리 굽힘을 열쇠 자세 사이로 보간한다.
   */
  private applyRest(vrm: VRM, r: RestPose, lp: { x: number; y: number; z: number }, yaw: number, _t: number) {
    const bone = (n: VRMHumanBoneName) => vrm.humanoid.getNormalizedBoneNode(n);
    const ease = (u: number) => u * u * (3 - 2 * u);
    const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
    const lerpAng = (a: number, b: number, u: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * u;
    const hips = bone('hips')!;
    const standY = hips.position.y;
    // 걸터앉은 골반 높이: 침대면 앉는 자리 윗면(매트리스·깔린 이불)보다 엉덩이 두께만큼 위 (남는 차이는 윗면 맞춤이 받쳐 준다)
    const seatTop = r.bed?.reduce((m, b) => (r.sit.x >= b.x0 && r.sit.x <= b.x1 && r.sit.z >= b.z0 && r.sit.z <= b.z1 ? Math.max(m, b.top) : m), -Infinity) ?? -Infinity;
    const SEAT = r.seatY ?? (Number.isFinite(seatTop) ? seatTop + 0.15 : 0.66);
    const SIT_LEG = r.sitLeg ?? 1.1; // 걸터앉을 때 허벅지를 앞으로 든 각도 (종아리는 수직)
    const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
    let px: number, pz: number, ry: number, sit: number, hy: number;
    /** 허벅지가 수평에서 들린 각도 · 무릎 굽힘 · 몸을 뒤로 젖힌 각도 (모두 라디안) */
    let thigh = SIT_LEG - Math.PI / 2;
    let knee = SIT_LEG;
    let recline = 0;
    /** 발등 펴기 · 두 손을 무릎에 올린 정도 · 두 손을 뒤로 짚은 정도 · 다 누운 정도 */
    let toe = 0;
    let lap = 0;
    let prop = 0;
    let flat = 0;
    if (r.t < 0.35) {
      // 먼저 침대를 등지게 돌아서고 → 뒤로 반 걸음 → 천천히 엉덩이를 내린다 (앉으며 두 손은 무릎 위로)
      const u = r.t / 0.35;
      const turn = ease(clamp01(u * 1.8));
      const back = ease(clamp01((u - 0.2) / 0.8));
      const down = ease(clamp01((u - 0.3) / 0.7));
      px = lerp(lp.x, r.sit.x, back);
      pz = lerp(lp.z, r.sit.z, back);
      ry = lerpAng(yaw, r.sit.yaw, turn);
      sit = down;
      hy = lerp(standY, SEAT, down);
      thigh = SIT_LEG * sit - Math.PI / 2;
      knee = SIT_LEG * sit;
      lap = down;
      vrm.scene.position.set(px, lerp(lp.y, 0, back), pz);
      vrm.scene.rotation.set(0, ry, 0, 'YXZ');
    } else {
      // 사람이 침대에 눕는 순서: 걸터앉아 → 두 손을 뒤로 짚고 몸을 살짝 젖힌 채 → 무릎을 들어 엉덩이를 축으로
      // 다리를 침대 위로 돌려 올리고 → 등을 천천히 뒤로 눕히며 다리를 편다.
      // 발이 매트리스 옆면을 지나기 전에 먼저 들리고, 골반은 다리가 올라온 뒤에야 침대 안쪽으로 들어간다
      const back = ease(clamp01((r.t - 0.37) / 0.12)); // 손 뒤로 짚기
      const lift = ease(clamp01((r.t - 0.45) / 0.11)); // 무릎 들기
      const swing = ease(clamp01((r.t - 0.49) / 0.19)); // 다리를 침대 위로 돌리기
      const down = ease(clamp01((r.t - 0.66) / 0.22)); // 등 대고 눕기
      sit = 1 - down;
      flat = down;
      recline = lerp(0.42 * back, Math.PI / 2, down);
      // 허벅지: 앉은 각도 그대로 → 무릎을 가슴 쪽으로 들고 → 누우면 수평. 종아리는 그 아래로
      thigh = lerp(lerp(SIT_LEG - Math.PI / 2, 0.75, lift), 0, down);
      // 무릎은 허벅지가 내려가는 만큼 같이 펴서, 굽힌 종아리 끝(발)이 매트리스로 내려가지 않게
      knee = lerp(lerp(SIT_LEG, 1.2, lift), 0, down);
      toe = 0.8 * down;
      lap = 1 - back;
      prop = back * (1 - ease(clamp01((r.t - 0.68) / 0.14)));
      hy = lerp(SEAT, this.rig.hipsY, down);
      const qLie = _qC.setFromEuler(_eA.set(-Math.PI / 2, r.lie.yaw, 0, 'YXZ'));
      const hLie = _vA.set(0, this.rig.hipsY, 0).applyQuaternion(qLie).add(_vB.set(r.lie.x, r.lie.y, r.lie.z));
      // 골반: 돌아앉는 동안 엉덩이로 조금씩 밀고 들어가고, 누우면서 나머지 (높이는 침대 윗면 맞춤이 따로 받쳐 준다)
      const k = 0.6 * swing + 0.4 * down;
      const hx = lerp(r.sit.x, hLie.x, k);
      const hyW = lerp(SEAT, hLie.y, down);
      const hz = lerp(r.sit.z, hLie.z, k);
      ry = lerpAng(r.sit.yaw, r.lie.yaw, swing);
      const qq = vrm.scene.quaternion.setFromEuler(_eA.set(-recline, ry, 0, 'YXZ'));
      const off = _vA.set(0, hy, 0).applyQuaternion(qq);
      vrm.scene.position.set(hx - off.x, hyW - off.y, hz - off.z);
      px = hx;
      pz = hz;
    }

    // 골반·다리: 걷던 자세에서 앉은/누운 자세로 (처음 몇 프레임에 걸쳐 섞음)
    const w = Math.min(1, r.t / 0.12);
    hips.position.y = lerp(hips.position.y, hy, w);
    hips.quaternion.slerp(this.tmpQ.identity(), w);
    const e = _e;
    const q = _q;
    const set = (n: VRMHumanBoneName, x: number, z = 0) => bone(n)?.quaternion.slerp(q.setFromEuler(e.set(x, 0, z)), w);
    // 허벅지 굽힘 = 수평에서 든 각도 + 몸을 젖히지 않았을 때의 수직 (몸을 젖힌 만큼 덜 굽힌다)
    const hipFlex = thigh + Math.PI / 2 - recline;
    set('leftUpperLeg', -hipFlex, 0.04);
    set('rightUpperLeg', -hipFlex, -0.04);
    set('leftLowerLeg', knee);
    set('rightLowerLeg', knee);
    set('leftFoot', toe);
    set('rightFoot', toe);
    // 등은 앉으면 살짝 굽히고, 젖혀 손을 짚으면 조금 더 둥글게 · 고개는 젖힌 만큼 앞으로 숙여 앞을 본다
    set('spine', 0.08 * sit + 0.1 * prop);
    if (recline > 0.001 && flat < 1) bone('head')?.quaternion.slerp(q.setFromEuler(e.set(0.6 * recline * (1 - flat), 0, 0)), 1 - flat);

    // 팔: 앉으면 두 손을 무릎 위에, 몸을 젖히면 엉덩이 조금 뒤 매트리스를 짚는다
    const armTo = (s: 'left' | 'right', sh: number, el: number, ar: number, k: number) => {
      if (k <= 0.001) return;
      const hang = ARM_HANG - ar;
      bone(s === 'left' ? 'leftUpperArm' : 'rightUpperArm')?.quaternion.slerp(q.setFromEuler(e.set(sh, 0, s === 'left' ? -hang : hang, 'XYZ')), k);
      const ax = s === 'left' ? _axL.set(Math.cos(hang), Math.sin(hang), 0) : _axR.set(Math.cos(hang), -Math.sin(hang), 0);
      bone(s === 'left' ? 'leftLowerArm' : 'rightLowerArm')?.quaternion.slerp(q.setFromAxisAngle(ax, el), k);
    };
    for (const s of ['left', 'right'] as const) {
      armTo(s, -0.42, -0.75, -0.06, lap * w);
      armTo(s, 0.42, -0.5, 0.22, prop);
    }
    const lying = Math.max(0, (r.t - 0.85) / 0.15);
    this.applySleep(vrm, r, ease(lying), w);

    // 앉아서: 사람이 없으면 휴대폰을 보고, 사람이 오면 고개를 들어 그쪽을 본다
    const seated = r.t <= 0.36 ? sit * w : 0;
    this.phoneW += ((r.phone ?? 0) * seated - this.phoneW) * 0.08;
    this.lookW += ((r.look ? 1 : 0) * seated - this.lookW) * 0.12;
    if (this.phoneMesh) this.phoneMesh.visible = this.phoneW > 0.35;
    const k = this.phoneW;
    if (k > 0.002) {
      // 두 손을 가슴 앞에 모아 휴대폰을 들고, 고개를 숙인다
      const arm = (side: 'left' | 'right', sh: number, el: number, ar: number) => {
        const hang = ARM_HANG - ar;
        const up = bone(side === 'left' ? 'leftUpperArm' : 'rightUpperArm');
        const lo = bone(side === 'left' ? 'leftLowerArm' : 'rightLowerArm');
        up?.quaternion.slerp(q.setFromEuler(e.set(sh, 0, side === 'left' ? -hang : hang, 'XYZ')), k);
        const ax = side === 'left' ? _axL.set(Math.cos(hang), Math.sin(hang), 0) : _axR.set(Math.cos(hang), -Math.sin(hang), 0);
        lo?.quaternion.slerp(q.setFromAxisAngle(ax, el), k);
      };
      arm('left', -0.55, -2.05, -0.2);
      arm('right', -0.6, -2.0, -0.2);
      bone('head')?.quaternion.slerp(q.setFromEuler(e.set(0.5, 0, 0)), k * (1 - this.lookW));
      bone('chest')?.quaternion.slerp(q.setFromEuler(e.set(0.12, 0, 0)), k);
    }
    if (r.look && this.lookW > 0.002) {
      // 쳐다볼 사람 쪽으로 고개(대부분)와 상체(조금)를 돌린다
      const want = Math.atan2(r.look.x - px, r.look.z - pz) - ry;
      const rel = Math.max(-1.2, Math.min(1.2, Math.atan2(Math.sin(want), Math.cos(want))));
      this.lookYaw += (rel - this.lookYaw) * 0.15;
      bone('head')?.quaternion.slerp(q.setFromEuler(e.set(0.05, this.lookYaw * 0.75, 0)), this.lookW);
      bone('chest')?.quaternion.slerp(q.setFromEuler(e.set(0, this.lookYaw * 0.25, 0)), this.lookW);
    }
  }

  /** 침대 윗면 아래로 들어간 만큼 몸을 들어 올린 높이 (올릴 땐 바로, 내릴 땐 천천히) */
  private bedLift = 0;
  private bedLiftFrame = 0;
  private groundLift = 0;
  private groundFrame = 0;

  /**
   * 서 있고 걷는 동안 실제로 그려지는 몸(신발·옷 포함, 머리카락은 빼고)의 가장 낮은 점이 땅(groundY) 아래로
   * 들어가면 그만큼 몸 전체를 들어 올린다. 다리 길이·신발 굽 두께가 모델마다 달라 신발이 땅에 묻히던 것.
   * 몇 프레임에 한 번만 재고, 올림 값은 천천히 줄여 걸음마다 덜컹거리지 않게 한다.
   * 침대·소파 동작 중에는 liftOffBed / 소파 자세가 맡는다.
   */
  private keepFeetAboveGround(vrm: VRM, groundY: number) {
    if ((this.rest && this.rest.t > 0) || this.bedLift > 0.0005) {
      this.groundLift = 0;
      return;
    }
    if (++this.groundFrame % 3 === 0) {
      vrm.scene.updateMatrixWorld(true);
      let low = Infinity;
      vrm.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || !m.visible) return;
        const pos = m.geometry.attributes.position as THREE.BufferAttribute | undefined;
        if (!pos) return;
        const sk = (m as THREE.SkinnedMesh).isSkinnedMesh ? (m as THREE.SkinnedMesh) : null;
        const hair = hairMask(m);
        for (let i = 0; i < pos.count; i += 6) {
          if (hair && hair[i]) continue;
          _vS.fromBufferAttribute(pos, i);
          if (sk) sk.applyBoneTransform(i, _vS);
          m.localToWorld(_vS);
          if (_vS.y < low) low = _vS.y;
        }
      });
      // 장면 위치는 매 프레임 새로 정해지므로, 여기서 잰 값은 아직 올리기 전 높이다
      // 땅에 깔린 돌길·흙 판이 1cm 남짓 솟아 있어 그만큼 여유를 둔다
      const need = Number.isFinite(low) ? groundY + 0.012 - low : 0;
      // 땅에서 한참 위(점프·공중 콤보)면 필요 없고, 너무 깊으면(눕기 등 다른 자세) 손대지 않는다
      this.groundLift = need > 0 && need < 0.12 ? Math.max(need, this.groundLift * 0.85) : this.groundLift * 0.85;
    }
    if (this.groundLift > 0.0005) vrm.scene.position.y += this.groundLift;
  }

  /**
   * 침대에 앉고 눕는 동안 실제로 그려지는 몸(옷 포함, 머리카락은 빼고)이 매트리스·깔린 이불 윗면 아래로
   * 들어가면 그만큼 몸 전체를 들어 올린다. 모델마다 키·엉덩이 두께가 달라도 침대를 뚫지 않는다.
   * 다 누워 잠든 뒤엔 몇 프레임에 한 번만 잰다 (뒤척임은 천천히 바뀐다)
   */
  private liftOffBed(vrm: VRM) {
    const r = this.rest;
    const tops = r && !r.sofa && r.t > 0.2 ? r.bed : undefined;
    if (!tops?.length) {
      this.bedLift = 0;
      return;
    }
    if (r!.t < 0.999 || ++this.bedLiftFrame % 4 === 0) {
      vrm.scene.updateMatrixWorld(true);
      let need = 0;
      vrm.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || !m.visible) return;
        const pos = m.geometry.attributes.position as THREE.BufferAttribute | undefined;
        if (!pos) return;
        const sk = (m as THREE.SkinnedMesh).isSkinnedMesh ? (m as THREE.SkinnedMesh) : null;
        const hair = hairMask(m);
        for (let i = 0; i < pos.count; i += 4) {
          if (hair && hair[i]) continue;
          _vS.fromBufferAttribute(pos, i);
          if (sk) sk.applyBoneTransform(i, _vS);
          m.localToWorld(_vS);
          for (const b of tops) {
            if (_vS.x < b.x0 || _vS.x > b.x1 || _vS.z < b.z0 || _vS.z > b.z1) continue;
            const d = b.top - _vS.y;
            // 한참 아래(침대 옆으로 늘어뜨린 다리 등)는 윗면을 뚫은 게 아니라 침대 밖이다
            if (d > need && d < 0.45) need = d;
          }
        }
      });
      this.bedLift = Math.max(need, this.bedLift * 0.9);
    }
    if (this.bedLift > 0.0005) vrm.scene.position.y += this.bedLift;
  }

  /** 옆으로 돌아누운 정도 0~1 (이불을 그만큼 들어 올린다) */
  sleepSide = 0;

  limbTip(which: LimbTip, out: THREE.Vector3): boolean {
    const h = this.vrm?.humanoid;
    const n = h?.getRawBoneNode(which) ?? (which === 'leftToes' ? h?.getRawBoneNode('leftFoot') : which === 'rightToes' ? h?.getRawBoneNode('rightFoot') : null);
    if (!n) return false;
    n.getWorldPosition(out);
    return true;
  }

  bodyHeights(x0: number, z0: number, cw: number, cd: number, nx: number, nz: number, out: Float32Array): boolean {
    const vrm = this.vrm;
    if (!vrm) return false;
    out.fill(-Infinity);
    vrm.scene.updateMatrixWorld(true);
    vrm.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.visible) return;
      const pos = m.geometry.attributes.position as THREE.BufferAttribute | undefined;
      if (!pos) return;
      const sk = (m as THREE.SkinnedMesh).isSkinnedMesh ? (m as THREE.SkinnedMesh) : null;
      // 몇 점 건너 하나씩만 (이불 모양엔 충분하고 가볍다)
      for (let i = 0; i < pos.count; i += 3) {
        _vS.fromBufferAttribute(pos, i);
        if (sk) sk.applyBoneTransform(i, _vS);
        m.localToWorld(_vS);
        const ix = Math.floor((_vS.x - x0) / cw);
        const iz = Math.floor((_vS.z - z0) / cd);
        if (ix < 0 || iz < 0 || ix >= nx || iz >= nz) continue;
        const k = iz * nx + ix;
        if (_vS.y > out[k]) out[k] = _vS.y;
      }
    });
    return true;
  }
  /** 자는 표정 (applySleep 이 정한다) */
  private sleepFace: { aa: number; happy: number } | null = null;

  /**
   * 잠든 모습: 몇십 초마다 바로 눕기 ↔ 왼쪽·오른쪽으로 돌아눕기 (공유 시각으로 정해서 친구 화면도 같다),
   * 느리고 깊은 숨, 살짝 벌어진 입과 가끔 잠꼬대 미소.
   * @param L 누운 정도 0~1 (다 누운 뒤에만 뒤척인다) · w 처음 몇 프레임 섞는 비율
   */
  private applySleep(vrm: VRM, r: RestPose, L: number, w: number) {
    this.sleepSide = 0;
    if (L <= 0) return;
    const bone = (n: VRMHumanBoneName) => vrm.humanoid.getNormalizedBoneNode(n);
    const e = _e;
    const q = _q;
    const rot = (n: VRMHumanBoneName, x: number, y: number, z: number, k: number) => {
      if (k > 0.001) bone(n)?.quaternion.slerp(q.setFromEuler(e.set(x, y, z)), k);
    };
    const sm = sleepMotion(r.sleepSeed ?? 'me', sharedNow());
    const b = sleepBreath(performance.now() / 1000 + this.blinkSeed);
    const side = sm.side * L;
    this.sleepSide = side;

    // 몸통 길이 방향 축으로 돌아눕는다. 옆으로 누우면 어깨 폭만큼 몸 가운데가 높아진다
    vrm.scene.quaternion.multiply(_qRoll.setFromAxisAngle(_up, sm.roll * L));
    vrm.scene.position.y += 0.07 * side;

    // 숨결: 가슴과 배가 천천히 부풀었다 가라앉는다 · 돌아눕는 순간엔 몸을 살짝 웅크린다
    const curl = sm.turning * L;
    rot('spine', 0.18 * curl - 0.015 * b * L, 0, 0, w);
    rot('chest', -0.035 * b * L + 0.1 * side, 0, 0, w);
    // 고개: 바로 누우면 베개에 편히, 옆으로 누우면 턱을 당기고 베개 쪽으로 기운다
    const dir = Math.sign(sm.roll) || 1;
    rot('head', -0.12 * L + 0.3 * side, 0, -0.18 * dir * side, w);

    // 다리: 옆으로 누우면 무릎을 굽힌다 (위쪽 다리를 조금 더 앞으로)
    const topLeft = dir > 0;
    const legs = (n: 'left' | 'right', top: boolean) => {
      const hip = (top ? 0.8 : 0.45) * side + 0.25 * curl;
      const knee = (top ? 1.05 : 0.75) * side + 0.3 * curl;
      rot(n === 'left' ? 'leftUpperLeg' : 'rightUpperLeg', -hip, 0, n === 'left' ? 0.04 : -0.04, w);
      rot(n === 'left' ? 'leftLowerLeg' : 'rightLowerLeg', knee, 0, 0, w);
    };
    legs('left', topLeft);
    legs('right', !topLeft);

    // 팔: 바로 누우면 오른손을 배 위에, 옆으로 누우면 한 팔은 앞으로 뻗고 다른 팔은 허리 위에 얹는다
    const arm = (s: 'left' | 'right', sh: number, el: number, ar: number, k: number) => {
      if (k <= 0.001) return;
      const hang = ARM_HANG - ar;
      bone(s === 'left' ? 'leftUpperArm' : 'rightUpperArm')?.quaternion.slerp(q.setFromEuler(e.set(sh, 0, s === 'left' ? -hang : hang, 'XYZ')), k);
      const ax = s === 'left' ? _axL.set(Math.cos(hang), Math.sin(hang), 0) : _axR.set(Math.cos(hang), -Math.sin(hang), 0);
      bone(s === 'left' ? 'leftLowerArm' : 'rightLowerArm')?.quaternion.slerp(q.setFromAxisAngle(ax, el), k);
    };
    const belly = sm.belly * L * w;
    // 배 위의 손: 아래팔을 몸 앞(앞뒤 축)으로 굽혀서 배를 가로지르게 둔다
    if (belly > 0.001) {
      bone('rightUpperArm')?.quaternion.slerp(q.setFromEuler(e.set(-0.7, 0, ARM_HANG - 0.25, 'XYZ')), belly);
      bone('rightLowerArm')?.quaternion.slerp(q.setFromAxisAngle(_fwd, 1.9), belly);
    }
    const sk = side * w;
    // 한 팔은 앞으로 뻗어 매트리스에 내려놓고, 다른 팔은 굽혀서 얼굴·가슴 앞에 둔다 (양쪽이 좌우 대칭)
    arm(topLeft ? 'left' : 'right', -1.0, -1.2, 0.1, sk);
    arm(topLeft ? 'right' : 'left', -0.35, -0.25, -0.12, sk);

    // 표정: 입은 숨 따라 살짝 벌어지고, 가끔 웃는다
    this.sleepFace = L > 0.5 ? { aa: (0.05 + 0.07 * b) * L, happy: 0.45 * sm.smile * L } : null;
  }

  /** 낚싯대 쥐기: 오른손은 손잡이 앞, 왼손은 그 아래 끝을 받친다. 대를 들수록 팔도 올라간다 */
  private applyHold(vrm: VRM, dt: number) {
    this.holdW += ((this.hold ? 1 : 0) - this.holdW) * smooth(0.15, dt);
    if (this.hold) this.holdPitch = this.hold.pitch;
    const k = this.holdW;
    if (k < 0.002) return;
    const bone = (n: VRMHumanBoneName) => vrm.humanoid.getNormalizedBoneNode(n);
    const q = new THREE.Quaternion();
    const e = _e;
    const lift = Math.max(0, Math.min(1.5, this.holdPitch));
    const arm = (side: 'left' | 'right', sh: number, el: number, ar: number) => {
      const hang = ARM_HANG - ar;
      bone(side === 'left' ? 'leftUpperArm' : 'rightUpperArm')?.quaternion.slerp(q.setFromEuler(e.set(sh, 0, side === 'left' ? -hang : hang, 'XYZ')), k);
      const ax = side === 'left' ? _axL.set(Math.cos(hang), Math.sin(hang), 0) : _axR.set(Math.cos(hang), -Math.sin(hang), 0);
      bone(side === 'left' ? 'leftLowerArm' : 'rightLowerArm')?.quaternion.slerp(q.setFromAxisAngle(ax, el), k);
    };
    arm('right', -0.55 - lift * 0.3, -1.15 + lift * 0.15, 0.05);
    arm('left', -0.45 - lift * 0.2, -1.35, -0.45);
    bone('chest')?.quaternion.slerp(q.setFromEuler(e.set(0.05, -0.12, 0)), k);
    bone('head')?.quaternion.slerp(q.setFromEuler(e.set(0.18 - lift * 0.1, 0, 0)), k);
  }

  /** 집안일 자세: 팔·상체·고개를 단계 표(chorePose)대로. 단계 사이는 부드럽게 이어진다 */
  private applyChore(vrm: VRM, dt: number) {
    // 샤워하는 동안은 목욕 가운 + 머리 수건 (갈아입은 옷 파일은 감춘다)
    const robe = this.chore?.kind === 'shower';
    this.dresser?.setRobe(robe, hasBodyUnderClothes(this.bodyId));
    for (const g of this.garments) g.root.visible = !robe;
    const want = this.chore ? chorePose(this.chore.kind, this.chore.t) : null;
    this.choreW += ((want ? 1 : 0) - this.choreW) * smooth(0.2, dt);
    if (want) {
      const cur = (this.choreCur ??= structuredClone(want));
      const a = smooth(0.3, dt);
      const mixArm = (x: ArmPose, y: ArmPose) => {
        x.tw = (x.tw ?? 0) + ((y.tw ?? 0) - (x.tw ?? 0)) * a;
        x.sh += (y.sh - x.sh) * a;
        x.el += (y.el - x.el) * a;
        x.ar += (y.ar - x.ar) * a;
      };
      mixArm(cur.L, want.L);
      mixArm(cur.R, want.R);
      cur.lean += (want.lean - cur.lean) * a;
      cur.head += (want.head - cur.head) * a;
    }
    const k = this.choreW;
    const P = this.choreCur;
    if (k < 0.002 || !P) {
      if (k < 0.002) this.choreCur = null;
      return;
    }
    const bone = (n: VRMHumanBoneName) => vrm.humanoid.getNormalizedBoneNode(n);
    const q = _q;
    const e = _e;
    const arm = (side: 'left' | 'right', a: ArmPose) => {
      const hang = ARM_HANG - a.ar;
      bone(side === 'left' ? 'leftUpperArm' : 'rightUpperArm')?.quaternion.slerp(q.setFromEuler(e.set(a.sh, a.tw ?? 0, side === 'left' ? -hang : hang, 'XYZ')), k);
      const ax = side === 'left' ? _axL.set(Math.cos(hang), Math.sin(hang), 0) : _axR.set(Math.cos(hang), -Math.sin(hang), 0);
      bone(side === 'left' ? 'leftLowerArm' : 'rightLowerArm')?.quaternion.slerp(q.setFromAxisAngle(ax, a.el), k);
    };
    arm('left', P.L);
    arm('right', P.R);
    bone('spine')?.quaternion.slerp(q.setFromEuler(e.set(P.lean * 0.5, 0, 0)), k);
    bone('chest')?.quaternion.slerp(q.setFromEuler(e.set(P.lean * 0.5, 0, 0)), k);
    bone('head')?.quaternion.slerp(q.setFromEuler(e.set(P.head, 0, 0)), k);
  }

  /** 오른손 위치 (월드). 모델이 아직 없으면 false */
  handWorld(out: THREE.Vector3): boolean {
    const h = this.vrm?.humanoid.getRawBoneNode('rightHand');
    if (!h) return false;
    h.getWorldPosition(out);
    return true;
  }

  /** 골반 위치 (월드, 애니메이션으로 뛰어오른 높이까지). 모델이 아직 없으면 false — 큰기술 컷인 카메라가 따라간다 */
  hipsWorld(out: THREE.Vector3): boolean {
    const h = this.vrm?.humanoid.getRawBoneNode('hips');
    if (!h) return false;
    h.getWorldPosition(out);
    return true;
  }

  /** 클립이 있는 상태면 절차적 포즈 위에 모션캡처 자세를 섞는다 */
  private applyClip(f: Fighter, c: FrameClock, vrm: VRM) {
    const bone = (n: VRMHumanBoneName) => vrm.humanoid.getNormalizedBoneNode(n);
    for (const n of UNDRIVEN) bone(n)?.quaternion.identity();
    const hips = bone('hips')!;
    hips.position.x = this.hipsRest.x;
    hips.position.z = this.hipsRest.z;

    const lib = this.lib;
    const fr = Math.max(0, f.frame + c.sub);
    const speed = Math.hypot(this.loco.fwd, this.loco.lat);
    const choice = lib ? chooseClip(lib, f, fr, this.loco.phase / (Math.PI * 2), c.t, { casual: this.casual, speed, gait: this.gait }) : null;
    this.clipW += ((choice ? 1 : 0) - this.clipW) * smooth(choice ? 0.4 : 0.3, c.dt);
    if (choice) {
      if (this.lastChoice && this.lastChoice.key !== choice.key && this.clipW > 0.2) {
        for (const [b, q] of this.prevFinal) {
          const s = this.snap.get(b);
          if (s) s.copy(q);
          else this.snap.set(b, q.clone());
        }
        this.xfade = 0;
      }
      this.lastChoice = choice;
    }

    const use = choice ?? this.lastChoice;
    if (lib && use && this.clipW > 0.005) {
      sampleChoice(lib, use, this.deltas, this.hipsOff);
      if (use.key === 'idle') {
        // 섞이는 다른 클립이 있으면 그만큼 덜 고친다
        const k = use.mix ? 1 - use.mix.w : 1;
        for (const n of IDLE_LEGS) this.deltas.get(n as never)?.slerp(_identity, IDLE_SOFTEN.legs * k);
        for (const [n, q] of Object.entries(IDLE_POSE)) this.deltas.get(n as never)?.slerp(q!, IDLE_SOFTEN.arms * k);
      }
      for (const b of CLIP_BONES) {
        const node = bone(b);
        const D = this.deltas.get(b);
        if (!node || !D) continue;
        // 월드 변화량 → 이 모델의 부모 기준 로컬 회전
        const parent = this.parentOf.get(b);
        const local = parent ? this.tmpQ.copy(this.deltas.get(parent)!).invert().multiply(D) : this.tmpQ.copy(D);
        node.quaternion.slerp(local, this.clipW);
      }
      hips.position.lerp(this.tmpV.copy(this.hipsRest).addScaledVector(this.hipsOff, this.rig.hipsY), this.clipW);
    }

    if (this.xfade < 1) {
      this.xfade = Math.min(1, this.xfade + c.dt / 0.12);
      const w = 1 - Math.pow(1 - this.xfade, 2);
      for (const [b, q] of this.snap) {
        const node = bone(b);
        if (node) node.quaternion.copy(this.tmpQ.copy(q).slerp(node.quaternion, w));
      }
    }

    for (const b of CLIP_BONES) {
      const node = bone(b);
      if (!node) continue;
      let q = this.prevFinal.get(b);
      if (!q) this.prevFinal.set(b, (q = new THREE.Quaternion()));
      q.copy(node.quaternion);
    }
  }

  /** ms 동안 이 기분의 표정을 짓는다 (숫자 키 대사) */
  setFace(mood: PlayerMood, ms: number) {
    this.faceMood = MOOD_FACE[mood] ? { mood, until: performance.now() + ms } : null;
  }

  /** 코디 옷 입히기 (data/fashion id 목록) */
  setOutfit(ids: string[]) {
    this.outfit = ids;
    this.dresser?.apply(ids);
    // 잠옷 차림이면 신발을 벗는다 (침대에 신발 신고 눕지 않게)
    this.dresser?.setBarefoot(ids.includes(SLEEPWEAR[1]) && hasBodyUnderClothes(this.bodyId));
    this.syncGarment();
  }

  /**
   * 입은 코디에 맞는 진짜 옷 파일들(상의·하의 또는 갈아입는 옷 세트)을 불러와 입히고 코디 색을 입힌다.
   * 다 불러온 뒤에 한꺼번에 바꿔 입는다 (그 사이엔 지금 옷 그대로). 못 불러오면 기본 옷.
   */
  private syncGarment() {
    const pieces = garmentPieces(this.outfit, this.bodyId);
    const want = pieces.map((p) => `${p.url}#${p.cosmetic?.id ?? ''}`).join(',');
    if (want === this.garmentUrl) return;
    this.garmentUrl = want;
    const vrm = this.vrm;
    if (!vrm) return;
    const wear = (list: Garment[]) => {
      for (const g of this.garments) g.dispose();
      this.garments = list;
      this.rims = [...this.baseRims, ...list.flatMap((g) => setupMToonRim(g.root))];
      this.dresser?.setGarment(pieces.length > 0, false, pieces.find((p) => p.legs !== undefined)?.legs ?? null);
    };
    if (!pieces.length) return wear([]);
    // 옷 파일이 없는 조각(긴바지)은 몸에 칠하기만 한다
    const files = pieces.filter((p) => p.url);
    Promise.all(files.map((p) => Garment.load(p.url, vrm)))
      .then((list) => {
        if (this.disposed || this.vrm !== vrm || this.garmentUrl !== want) return list.forEach((g) => g.dispose());
        list.forEach((g, i) => this.dresser?.dyeGarment(g.root, files[i].cosmetic, files[i].url));
        wear(list);
      })
      .catch((e) => {
        console.warn('옷 불러오기 실패, 기본 옷 그대로:', e);
        if (this.garmentUrl === want) {
          this.garmentUrl = '';
          wear([]);
        }
      });
  }

  dispose() {
    this.disposed = true;
    for (const g of this.garments) g.dispose();
    this.dresser?.dispose();
    if (this.vrm) VRMUtils.deepDispose(this.vrm.scene);
  }

  private attach(vrm: VRM, tint?: number) {
    // 정규화 포즈에서 다리 길이·골반 높이를 재서 접지 계산에 쓴다
    vrm.humanoid.resetNormalizedPose();
    vrm.update(0);
    vrm.scene.updateMatrixWorld(true);
    const pos = (n: VRMHumanBoneName) => vrm.humanoid.getNormalizedBoneNode(n)!.getWorldPosition(new THREE.Vector3());
    this.rig = {
      thigh: pos('leftUpperLeg').distanceTo(pos('leftLowerLeg')),
      shin: pos('leftLowerLeg').distanceTo(pos('leftFoot')),
      hipsY: vrm.humanoid.getNormalizedBoneNode('hips')!.position.y,
      hipX: Math.abs(pos('leftUpperLeg').x - pos('hips').x),
    };
    this.gait = null; // 새 다리 치수로 다시 잰다
    this.v0 = vrm.meta?.metaVersion === '0';
    this.hipsRest.copy(vrm.humanoid.getNormalizedBoneNode('hips')!.position);
    if (this.v0) {
      // 골반 기본 위치도 1.0 기준으로
      this.hipsRest.x = -this.hipsRest.x;
      this.hipsRest.z = -this.hipsRest.z;
    }
    // 휴대폰 (앉아서 볼 때만 보인다): 오른손에 쥔다
    const hand = vrm.humanoid.getNormalizedBoneNode('rightHand');
    if (hand) {
      const ph = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.012, 0.15), new THREE.MeshStandardMaterial({ color: 0x1b1b1f, roughness: 0.3, metalness: 0.5 }));
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.065, 0.135), new THREE.MeshBasicMaterial({ color: 0x6fb6ff }));
      screen.rotation.x = -Math.PI / 2;
      screen.position.y = 0.007;
      ph.add(body, screen);
      ph.position.set(-0.07, 0.03, 0.02);
      if (this.v0) {
        // 0.x 모델은 손 뼈 기준 방향이 180° 돌아 있다
        ph.position.set(0.07, 0.03, -0.02);
        ph.rotation.y = Math.PI;
      }
      ph.visible = false;
      hand.add(ph);
      this.phoneMesh = ph;
      // 마이크: 손잡이(검정) + 그물 머리(은색). 주먹에서 엄지 쪽(위)으로 솟는다
      const mic = new THREE.Group();
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.014, 0.17, 12), new THREE.MeshStandardMaterial({ color: 0x1c1c22, roughness: 0.35, metalness: 0.5 }));
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.032, 14, 10), new THREE.MeshStandardMaterial({ color: 0xb8bcc4, roughness: 0.3, metalness: 0.9 }));
      head.position.y = 0.1;
      mic.add(grip, head);
      mic.position.set(-0.075, 0.02, 0.0);
      if (this.v0) mic.position.set(0.075, 0.02, 0.0);
      mic.visible = false;
      hand.add(mic);
      this.micMesh = mic;
    }

    // 클립 계산용: 모델에 실제로 있는 가장 가까운 부모 뼈
    for (const b of CLIP_BONES) {
      const parent = CLIP_PARENTS[b]?.find((p) => vrm.humanoid.getNormalizedBoneNode(p));
      if (parent) this.parentOf.set(b, parent);
    }

    // 주먹 쥐기 (매 프레임 handPose 로 쥔 정도가 바뀐다)
    setGrip(vrm, 'left', 1);
    setGrip(vrm, 'right', 1);

    // 2P 컬러: 재질 색에 곱해서 구분
    if (tint !== undefined) {
      const c = new THREE.Color(tint);
      vrm.scene.traverse((o) => {
        const mats = (o as THREE.Mesh).material;
        for (const m of Array.isArray(mats) ? mats : mats ? [mats] : []) {
          (m as THREE.MeshStandardMaterial).color?.multiply(c);
        }
      });
    }

    // 애니메이션 같은 또렷한 외곽선 (VRM 좌표는 미터 단위)
    addOutline(vrm.scene, 0.0035);
    keepFieldOutline(vrm.scene);
    this.rims = this.baseRims = setupMToonRim(vrm.scene);
    this.dresser = new OutfitDresser(vrm);
    if (this.outfit.length) {
      this.dresser.apply(this.outfit);
      this.dresser.setBarefoot(this.outfit.includes(SLEEPWEAR[1]) && hasBodyUnderClothes(this.bodyId));
    }
    this.root.remove(this.fallback.root);
    this.root.add(vrm.scene);
    this.vrm = vrm;
    // 불러오기 전에 정해 둔 갈아입는 옷이 있으면 이제 입힌다
    this.garmentUrl = '';
    this.syncGarment();
  }
}

/** 외형 정의로 캐릭터 표현을 만든다 */
export function createCharacter(look: number | Appearance): CharacterView & { dispose?(): void; setOutfit?(ids: string[]): void; setFace?(mood: PlayerMood, ms: number): void; loaded?: boolean } {
  if (typeof look !== 'number' && look.kind === 'vrm') {
    const v = new VrmCharacter(look.url, look.fallback, look.tint);
    if (look.outfit?.length) v.setOutfit(look.outfit);
    return v;
  }
  return new Mannequin(look);
}
