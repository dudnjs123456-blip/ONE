import { DIM_BASIC_TEMPO, FIGHTER_RADIUS, FPS, PLAYER_TEMPO } from './constants';
import { applyHit, autoDodge, detectHit, detectHitLenient, type CombatEvent, type PendingHit } from './combat';
import { bodySpecFor } from '../data/bodies';
import { mulberry32 } from './controllers';
import { Fighter, type FighterState } from './fighter';
import { NEUTRAL_INPUT, makeInput, type RelInput } from './input';
import { gainExp, saveProfile, type PlayerProfile } from './profile';
import { LIFE_WARNING, LifeTracker } from './life';
import { FIELD_SPAWNS, MONSTERS, MONSTER_RESPAWN_FRAMES, type MonsterType } from '../data/monsters';
import { DIR_OF_KEY, MOVES, findMove, totalFrames } from '../data/moves';

/** 차원 기본 공격(Ctrl): 팔 · 다리 네 버튼을 제자리 · 앞 · 뒤로 눌렀을 때 나가는 기술 (DimensionKeyboardController) */
const DIM_BASIC_IDS: ReadonlySet<string> = new Set(
  ([1, 2, 3, 4] as const)
    .flatMap((b) => ([4, 5, 6] as const).map((d) => findMove(b, d)))
    // 이어지는 기술(잽 → 원투)도 같은 빠르기로
    .flatMap((m) => (m ? [m.id, ...(m.chain ? [m.chain.into] : []), ...(m.cancels ?? []).map((c) => c.into)] : []))
    .filter((id): id is string => !!id),
);
import { expToNext } from '../data/progression';
import { EQUIPS, dimensionStats, ensureGear, rollDrop } from '../data/equipment';
import { buildParty, type PartyMember } from '../data/companions';
import { ARMS_STALL, SPOT_RANGE, TALK_RANGE, VILLAGE, VILLAGE_HOUSES, VILLAGE_NPCS, VILLAGE_SPAWN, VILLAGE_SPOTS, type VillageNpcDef } from '../data/village';
import { gateLocked } from '../story/chapter0';
import { MONSTER_CRIT_RATE, defenseFactor, monsterDefense, type HuntStats } from '../data/huntStats';
import { DIRT_PER_FRAME, DIRTY, dirtRate } from '../city/chores';
import {
  CHEST_SIZE, CHEST_STAND, COIN_NAME, INN, INN_BOOTHS, INN_DOOR_OUT, INN_ENTRY, INN_EXIT, INN_FURNITURE, INN_LEAVE, INN_MENU, INN_SLEEPY, INN_SPOT_RANGE, INN_WALLS,
  ROOM, ROOM_BED, ROOM_ENTRY, ROOM_EXIT, ROOM_FURNITURE, ROOM_WASH, STAIRS_STAND, TUB_STAND,
  SHOWER_FRAMES, SLEEP_FATIGUE_PER_MS, SLEEP_HP_PER_MS, SLEEP_HUNGER_PER_MS, SLEEP_LIE_FRAMES, SLEEP_MAX_MS, SLEEP_SETTLE_FRAMES, SLEEP_WAKE_FRAMES,
  bedStand, boothStand, inInn, inInnHall, inRoom, type InnBlock,
} from '../data/inn';
import { FIELD_NORTH, OUTSKIRTS_Z, PORTAL_RANGE, RADIUS_SLACK, RIVER_AREA, RIVER_GATE, RIVER_LEVEL, RIVER_PORTAL, ROAD_HALF, mapAt, onRoad, zoneAt, zoneOf, type HuntZone } from '../data/outskirts';

/** 필드: x 는 [-FIELD_HALF, FIELD_HALF], z 는 [-FIELD_NORTH, FIELD_HALF] (남쪽 끝 = 북문) */
export const FIELD_HALF = 22;

/**
 * 걸어 다닐 수 있는 곳: 사냥터 · 외곽 길 · 경계 마을 · 북문 (사각형 여러 개).
 * 앞의 두 칸(사냥터 · 강변 갈대밭)만 몬스터도 다닌다 — 외곽 길과 숲(OUTSKIRTS_Z 남쪽)엔 몬스터가 없다
 */
const WALK_RECTS = (() => {
  const r = FIGHTER_RADIUS;
  const h = FIELD_HALF - r;
  return [
    { x0: -h, x1: h, z0: -(FIELD_NORTH - r), z1: OUTSKIRTS_Z - r },
    // 강변 갈대밭 (멀리 떨어진 다음 지역, 통로로만 오간다. 북쪽 끝 너머는 강물)
    { x0: RIVER_AREA.x0 + r, x1: RIVER_AREA.x1 - r, z0: RIVER_AREA.z0 + r, z1: RIVER_AREA.z1 - r },
    // 외곽 길 (북문 → 갈림목, 양옆은 숲)
    { x0: -ROAD_HALF + r, x1: ROAD_HALF - r, z0: OUTSKIRTS_Z - 1, z1: h },
    { x0: VILLAGE.x0 + r, x1: VILLAGE.x1 - r, z0: VILLAGE.z0 + r, z1: VILLAGE.z1 - r },
    { x0: -VILLAGE.gate + r, x1: VILLAGE.gate - r, z0: FIELD_HALF - 1, z1: VILLAGE.z0 + 1 },
    // 달빛 여관 안 (마을에서 멀리 떨어진 곳, 문으로만 오간다)
    { x0: INN.x0 + r, x1: INN.x1 - r, z0: INN.z0 + r, z1: INN.z1 - r },
    // 여관 2층 객실 (모든 사람의 방이 같은 자리에 겹쳐 있다, 계단으로만 오간다)
    { x0: ROOM.x0 + r, x1: ROOM.x1 - r, z0: ROOM.z0 + r, z1: ROOM.z1 - r },
  ];
})();

/** 마을 담장 안(북문 포함)에 있나. 몬스터는 여기 있는 사람을 쫓지 않는다 */
export function inVillage(x: number, z: number): boolean {
  return z > FIELD_HALF && x > VILLAGE.x0 && x < VILLAGE.x1 && z < VILLAGE.z1;
}

/** 마을 담장 안 · 여관 안: 몬스터가 쫓지 않고, 편한 자세로 걷는다 */
export function inSafe(x: number, z: number): boolean {
  return inVillage(x, z) || inInn(x, z);
}

/** 걸을 수 있는 곳 밖으로 나가면 가장 가까운 걸을 수 있는 자리로 (벽을 따라 미끄러진다) */
export function clampWalk(f: { x: number; z: number }, monster = false) {
  let bx = f.x;
  let bz = f.z;
  let bd = Infinity;
  for (const rc of monster ? WALK_RECTS.slice(0, 2) : WALK_RECTS) {
    const x = Math.max(rc.x0, Math.min(rc.x1, f.x));
    const z = Math.max(rc.z0, Math.min(rc.z1, f.z));
    const d = (x - f.x) ** 2 + (z - f.z) ** 2;
    if (d === 0) {
      bd = 0;
      bx = f.x;
      bz = f.z;
      break;
    }
    if (d < bd) {
      bd = d;
      bx = x;
      bz = z;
    }
  }
  f.x = bx;
  f.z = bz;
  if (!monster) {
    pushOutOfHouses(f);
    if (inInnHall(f.x, f.z)) for (const b of INN_BLOCKS) pushOut(f, b);
    else if (inRoom(f.x, f.z)) for (const b of ROOM_FURNITURE) pushOut(f, b);
  }
}

const INN_BLOCKS: InnBlock[] = [...INN_WALLS, ...INN_FURNITURE];

/** 사각형 안으로 들어가지 않게 가장 가까운 변 바깥으로 민다 */
function pushOut(f: { x: number; z: number }, b: InnBlock) {
  const r = FIGHTER_RADIUS;
  const x0 = b.x0 - r;
  const x1 = b.x1 + r;
  const z0 = b.z0 - r;
  const z1 = b.z1 + r;
  if (f.x <= x0 || f.x >= x1 || f.z <= z0 || f.z >= z1) return;
  const d = [f.x - x0, x1 - f.x, f.z - z0, z1 - f.z];
  const k = d.indexOf(Math.min(...d));
  if (k === 0) f.x = x0;
  else if (k === 1) f.x = x1;
  else if (k === 2) f.z = z0;
  else f.z = z1;
}

/** 선분 a→b 가 상자(가운데 cx, cz · 반폭 hw, hd)를 지나가나 (자동진행 길 찾기) */
function segHitsBox(a: { x: number; z: number }, b: { x: number; z: number }, cx: number, cz: number, hw: number, hd: number): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  for (const [p, q] of [
    [-dx, a.x - (cx - hw)],
    [dx, cx + hw - a.x],
    [-dz, a.z - (cz - hd)],
    [dz, cz + hd - a.z],
  ]) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return false;
  }
  return true;
}

/** 마을 건물 안으로 들어가지 않게 가장 가까운 벽 바깥으로 민다 */
function pushOutOfHouses(f: { x: number; z: number }) {
  const r = FIGHTER_RADIUS;
  for (const h of VILLAGE_HOUSES) {
    const hw = h.w / 2 + r;
    const hd = h.d / 2 + r;
    const dx = f.x - h.x;
    const dz = f.z - h.z;
    if (Math.abs(dx) >= hw || Math.abs(dz) >= hd) continue;
    if (hw - Math.abs(dx) < hd - Math.abs(dz)) f.x = h.x + Math.sign(dx || 1) * hw;
    else f.z = h.z + Math.sign(dz || 1) * hd;
  }
}

/** 마을 NPC (서 있기만 한다, 모두에게 같은 자리) */
export interface VillageNpc {
  def: VillageNpcDef;
  fighter: Fighter;
}
/** 몬스터가 스폰 지점에서 이만큼 멀어지면 추적을 포기하고 돌아간다 */
const LEASH = 12;
/** 몬스터가 맞고 밀려 나갈 수 있는 한계: 구역 가장자리 + RADIUS_SLACK + 이만큼 (m) */
const MONSTER_FENCE = 3;
/** 필드는 다수 전투라 히트스톱을 짧게 */
const SHOW_SKILL_TEXT = false;
/**
 * 사냥 타격 멈춤 (2027-01-02 타격감 손질): 보통 5 · 치명타 · 묵직한 기술 7 · 막타 9 · 막힘 3.
 * 짧고 또렷하게 끊어 주고, 큰 한 방만 길게 눌러 준다.
 */
function fieldHitstop(out: { hitstop: number; event: { kind: string; heavy: boolean; crit?: boolean } }, defHp: number): number {
  if (out.event.kind === 'block') return Math.min(out.hitstop, 3);
  if (defHp <= 0) return 9;
  if (out.event.crit || out.event.heavy) return 7;
  return Math.min(out.hitstop, 5);
}
const CORPSE_FRAMES = 90;
const PLAYER_RESPAWN_FRAMES = 180;
const REGEN_DELAY = 300;
/** 태그(Tab) 교대 뒤 다시 바꿀 수 있을 때까지 (1초) */
export const TAG_COOLDOWN_FRAMES = 60;
/** 싸우던 캐릭터가 쓰러진 뒤 다음 캐릭터가 저절로 나오기까지 (쓰러지는 모습을 잠깐 보여 준다) */
export const AUTO_TAG_FRAMES = 40;
/** 걷기·달리기 속도 (서울과 같다: 방향키 걷기, Shift 달리기) */
const WALK_SPEED = 0.045;
const DASH_RUN_SPEED = 0.1;
/** 플레이어를 바라보는 거리 (이 안에서는 서로 정면을 유지) */
const FACE_RANGE = 3.5;
/** 사냥터에서도 이 거리 안에 몬스터가 없고 */
const CALM_RANGE = 7;
/** 마지막으로 때리거나 맞은 뒤 이만큼(프레임) 지나면 편한 자세로 돌아간다 */
const CALM_AFTER = 60 * 3;
/** 이만큼(프레임) 소식이 없는 사람은 같이 있는 걸로 치지 않는다 (창을 내려 둔 사람 등) */
const HUNTER_FRESH = 180;
/** 내가 때린 뒤 받은 모습으로 덮어쓰지 않는 프레임 */
const HIT_LOCK = 12;
/** 다른 사람 캐릭터 번호 (몬스터 번호와 겹치지 않게) */
const HUNTER_INDEX = 100000;

/** 플레이어/몬스터 컨트롤러가 매 프레임 내는 명령 */
export interface FieldCommand {
  /** 월드 기준 이동 방향. null 이면 제자리 (철권식 입력만) */
  move: { x: number; z: number } | null;
  /** 달리기 (Shift). 마을 안에선 안 누르면 걷는다 */
  run?: boolean;
  input: RelInput;
}

export interface PlayerController {
  read(world: FieldWorld): FieldCommand;
}

interface NetPose {
  x: number;
  z: number;
  y: number;
  fx: number;
  fz: number;
}

export interface Monster {
  id: number;
  type: MonsterType;
  fighter: Fighter;
  spawnIndex: number;
  /** 사는 구역 (이 안에서만 돌아다니고, 쫓다가도 구역 밖 RADIUS_SLACK 를 넘으면 돌아간다) */
  zone: HuntZone;
  homeX: number;
  homeZ: number;
  aggro: boolean;
  returning: boolean;
  rewarded: boolean;
  deadFrames: number;
  brain: MonsterBrain;
  /** 때린 사람 id (처치하면 모두 보상을 받는다) */
  hitters: Set<string>;
  /** (계산 담당이 아닐 때) 받은 위치. 이 자리로 부드럽게 따라간다 */
  net: NetPose | null;
  /** 내가 방금 때려서, 받은 모습으로 덮어쓰지 않는 프레임 (맞는 동작이 끊기지 않게) */
  hitLock: number;
  /** 서리(심)의 홀림 표식이 사라지는 프레임. 표식이 있으면 공격하기 전에 잠깐 머뭇거린다 */
  charmUntil: number;
  /** 이번 공격 앞에서 머뭇거린 프레임 수 */
  charmWait: number;
  /** 서리 A 홀림으로 멈춰 선 채 풀리는 프레임 (그동안 움직이지도 치지도 못한다) */
  holdUntil: number;
}

/**
 * 공격 보정 (차원 사냥터): 공격을 시작하는 순간 앞쪽 가까운 적을 향해 돌고, 닿지 않는 거리면 준비 동작 동안 다가간다.
 * 키보드 8방향 + 실제로 닿아야 맞는 판정이라, 보정 없이는 몬스터가 조금만 비켜 있어도 헛친다 (2026-12-13 사용자 의견).
 */
const ASSIST_RANGE = 3.2;
/** 앞쪽 ±80° 안의 적만 (노리던 적은 어느 쪽이든) */
const ASSIST_FRONT = Math.cos((80 * Math.PI) / 180);
/** 한 번에 다가가는 최대 거리 */
const ASSIST_STEP_MAX = 2.4;

/** 공 Q 「한 걸음 너머」: 이 거리 안의 적에게 거리를 접어 닿는다 */
export const FOLD_RANGE = 4.5;
/** 접은 뒤 상대 앞 어디에 서는지 (발차기 닿는 거리) */
const FOLD_STOP = 1.05;
/** 홀림 표식 4초 · 공격 앞에서 0.3초 머뭇 */
export const CHARM_FRAMES = 240;
const CHARM_HESITATE = 18;

/** 공 W 「접힌 틈」: 0.6초 동안 앞 120° 로 들어오는 공격을 옆으로 흘린다 */
export const WARD_FRAMES = 36;
const WARD_FRONT = Math.cos((60 * Math.PI) / 180);
/** 처음 흘릴 때 옆으로 비켜서는 거리 · 흘린 순간 멈칫 (프레임) */
const WARD_SLIP = 1.5;
const WARD_HITSTOP = 6;
/** 서리가 흘린 자리에 남기는 환영 소녀: 3초 (몬스터의 다음 공격이 닿을 만큼), 이 거리 안의 몬스터는 환영을 진짜로 안다 */
export const DECOY_FRAMES = 180;
const DECOY_LURE = 5;

/** 환영 소녀 (흘린 자리에 남는 그림자). key = 만든 사람 (나는 SELF_DECOY) */
export interface Decoy {
  fighter: Fighter;
  born: number;
  until: number;
  /** 마지막으로 몬스터가 헛되이 친 프레임 (그리기용) */
  hitFrame: number;
  /** 연계 「되비침」 (S → W): 이 환영을 친 몬스터는 움찔하고 홀린다 */
  mirror?: boolean;
}
export const SELF_DECOY = '@me';

/** 공 E 「건너뛰기」: 누른 방향으로 이만큼 순간이동 (벽 · 건물은 못 넘는다). 도착한 둘레의 몬스터는 서리 꼬리에 움찔 */
export const HOP_RANGE = 6;
const HOP_STEP = 0.2;
export const SCARE_RADIUS = 2.5;
export const SCARE_FRAMES = 30;
/** 거리 접기 소식을 모습에 싣는 시간 (한두 번 놓쳐도 닿게) */
const FOLD_SEND_FRAMES = 30;

/**
 * 공 R 「접힌 하늘」 (궁극기): 둘레 7m 공간을 접어 적들을 앞쪽 한 점으로 0.5초 동안 끌어모은 뒤,
 * 그 둘레를 별 모양으로 순간이동하며 다섯 번 찬다 (마지막은 띄우는 큰 발). 서리는 모인 적 위로 여우불을 돌려 홀린다.
 * 쓰는 동안 소녀는 맞지 않는다.
 */
export const SKY_RADIUS = 7;
export const SKY_PULL_FRAMES = 30;
export const SKY_KICKS = 5;
export const SKY_GAP = 15;
/** 끌려온 적들이 서는 원 반지름 (한 발에 모두 닿게 좁게) · 소녀가 서서 차는 거리 */
export const SKY_RING = 0.6;
const SKY_STAND = 1.15;
/** 모으는 점: 소녀 앞 이만큼 */
const SKY_AHEAD = 1.8;
/** 처음 끌어모을 때부터 마지막 발까지 */
export const SKY_TOTAL = SKY_PULL_FRAMES + SKY_KICKS * SKY_GAP + 10;

/** 심 A 「홀림」 (서리): 앞 8m 안 적 하나를 2초 동안 멈춰 세운다 (보스는 짧게 — 보스가 생길 때) */
export const HOLD_RANGE = 8;
export const HOLD_FRAMES = 120;
/** 심 S 「환영」 (서리): 소녀 둘레에 환영 셋을 4초 동안 흩뿌린다. 몬스터는 가까운 환영부터 친다 */
export const MIRAGE_COUNT = 3;
export const MIRAGE_FRAMES = 240;
export const MIRAGE_RADIUS = 2.2;
/** 연계 「자리 바꾸기」 (S → E): 이 거리 안 환영과 자리를 바꾼다 */
export const SWAP_RANGE = 10;
/** 심 D 「읽기」 (서리): 6초 동안 둘레 8m 적의 공격 준비를 미리 보이고, 약점을 짚어 소녀의 공격이 25% 세진다 */
export const READ_FRAMES = 360;
export const READ_RADIUS = 8;
export const READ_POWER = 1.25;
/** 나의 환영 셋 (환영 표의 열쇠) */
export const mirageKey = (owner: string, i: number) => `${owner}#${i}`;
/** 환영 열쇠의 주인 (W 환영은 열쇠 = 주인, S 환영은 "주인#번호") */
export const decoyOwner = (key: string) => key.split('#')[0];

/** 맞으면 서리가 홀림 표식을 붙이는 기술 (거리 접기 발차기들). 공격 보정도 안 한다 (스스로 자리를 잡는다) */
const SERI_CHARM = new Set(['rootFoldKick', 'rootSkyKick', 'rootSkyFinish', 'rootFoxHunt', 'rootReadCounter', 'rootReadCut', 'rootShadowKick']);
/** 연계 마무리: 늘 치명타 (여우 사냥 · 되받기 · 끊어 차기) */
const SERI_CRIT = new Set(['rootFoxHunt', 'rootReadCounter', 'rootReadCut']);
/** 연계 「그림자 발」 (S → Q): 환영이 이 거리 안 적에게 접혀 들어가 찬다 · 소녀 발차기와 맞추는 지연 */
export const SHADOW_RANGE = 4.5;
const SHADOW_DELAY = 7;
const SHADOW_LINGER = 45;
/** 연계 「꼬리 잡기」 (A → E): 멈춘 적 옆 이 거리에 내려선다 */
const GRAB_SIDE = 1.0;
/** 부 근 연계 (서리 → 서리) */
/** 「앞질러 홀림」 (D → A): 읽어 둔 적은 3초 멈춘다 */
export const HOLD_LONG = 180;
/** 「여우 울타리」 (A → S): 멈춘 적 둘레 이 거리에 환영을 둘러 세운다 */
export const FENCE_RADIUS = 1.6;
/** 「환영 눈길」 (S → A): 환영 둘레 이 거리 안 적을 홀린다 */
export const GAZE_RANGE = 3;
/** 「여러 눈」 (S → D): 환영 둘레 이 거리 안 적도 읽힌다 (환영을 남기고 움직여도 그 자리를 읽는다) */
export const MIRROR_READ = 6;
/** 「미끼 놓기」 (D → S): 읽힌 적 바로 앞 이 거리에 환영을 놓는다 */
const BAIT_AHEAD = 1.2;
/** 서리 기술 이름 (연계 순서 · 그리기용) */
export type SubKey = 'a' | 's' | 'd';

/** 접힌 하늘 (그리기 · 보내기용) */
export interface SkyFx {
  serial: number;
  cx: number;
  cz: number;
  frame: number;
}

/** 거리 접기 연출 (그리기용): 사라진 자리 → 나타난 자리 */
export interface FoldFx {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  frame: number;
  /** 서리가 달려가 홀리는 적 (없으면 null) */
  mid: number | null;
  /** 도착한 자리에서 서리가 꼬리로 겁준다 (E) */
  scare?: boolean;
  /** 연계 「비켜 읽기」 (D → E): 떠난 자리 둘레에서 치려던 몬스터들도 움찔 */
  wide?: boolean;
  /** 몇 번째 접기인가 (같은 차원 사람에게 한 번만 전해지게) */
  serial: number;
}

/** 같은 차원에 접속한 다른 사람. 그 사람 컴퓨터가 움직임을 정하고, 나는 받은 모습을 따라 그린다 */
export interface Hunter {
  id: string;
  name: string;
  fighter: Fighter;
  level: number;
  outfit: string[];
  body?: string;
  /** 차원에 들어온 시각 — 가장 먼저 들어온 사람이 몬스터를 계산한다 */
  joinedAt: number;
  target: NetPose | null;
  seenAt: number;
  hitLock: number;
  /** 내 방 침대에서 자는 중이면 침대 번호(0)와 눕는 정도 (0~1) */
  bed: number | null;
  rest: number;
  /** 샤워 칸(0~2) · 자기 방 욕조(ROOM_WASH)에서 씻는 중이면 그 번호 */
  booth: number | null;
  /** 여관 2층 누구 방에 있나 (방 주인 id). 같은 방에 있는 사람끼리만 보인다 */
  room: string | null;
  /** 공 W 로 공간을 비틀고 있다 (앞에서 오는 공격을 흘리는 중) */
  warding: boolean;
  /** 마지막으로 거리를 접은 모습 (잔상 그리기) */
  fold: FoldFx | null;
  /** 공 R 접힌 하늘을 쓰는 중이면 (frame = 내 프레임으로 고친 시작 시각) */
  sky: SkyFx | null;
  /** 마지막으로 받은 서리 홀림 번호 (한 번만 멈춰 세우게) */
  holdSerial: number;
}

/** 내 모습 (같은 차원 사람들에게 보낸다) */
export interface DimState extends NetPose {
  s: FighterState;
  f: number;
  m: string | null;
  hp: number;
  mh: number;
  lv: number;
  /** 여관: 자는 침대 · 눕는 정도(0~1, 0.05 단위) · 씻는 샤워 칸(욕조) · 있는 객실의 주인 id */
  b?: number;
  r?: number;
  w?: number;
  o?: string;
  /** 공 W: 흘리는 중 · 남긴 환영 [x, z, fx, fz, 남은 프레임] */
  g?: 1;
  i?: [number, number, number, number, number];
  /** 거리 접기 (Q · W · E): [번호, 떠난 x, z, 닿은 x, z, 꼬리로 겁주나] */
  e?: [number, number, number, number, number, 0 | 1 | 2];
  /** 공 R 접힌 하늘: [번호, 모으는 x, z, 시작한 뒤 지난 프레임] */
  k?: [number, number, number, number];
  /** 심 A 홀림: [번호, 몬스터 id, 홀린 뒤 지난 프레임] */
  h?: [number, number, number];
  /** 심 S 환영 셋: [남은 프레임, 보는 x, z, 환영1 x, z, 환영2 x, z, 환영3 x, z] */
  n?: number[];
}

/** 몬스터 한 마리 (계산 담당이 보낸다). d = 쓰러진 뒤 지난 프레임 (살아 있으면 -1) */
export interface DimMonster extends NetPose {
  i: number;
  t: string;
  sp: number;
  s: FighterState;
  f: number;
  m: string | null;
  hp: number;
  mh: number;
  d: number;
  a: 0 | 1;
  /** 서리 홀림으로 멈춰 선 남은 프레임 (없으면 빠진다) */
  hl?: number;
}

/**
 * 타격. 내가 몬스터를 때리면 계산 담당에게 (to = 담당 id), 몬스터가 사람을 때리면 계산 담당이 맞은 사람에게 (to = 그 사람).
 * 받는 쪽이 혼자 할 때와 같은 계산(applyHit)으로 체력을 깎는다.
 */
/** 치명타 주사위 (모든 FieldWorld 공용). 시험에선 roll 을 바꿔 끼워 확률 치명을 끄거나 켠다 */
export const critDice = { roll: (): number => Math.random() };

export interface DimHit {
  to: string;
  mid: number;
  m: string;
  counter: boolean;
  /** 치명타 (때린 쪽이 굴린다) · 때린 쪽 치명 피해 · 방어 관통 */
  crit?: boolean;
  cd?: number;
  pn?: number;
  remaining: number;
  power: number;
  x: number;
  z: number;
  fx: number;
  fz: number;
}

/** 몬스터 처치 (계산 담당이 알린다). who 에 든 사람은 모두 경험치·골드를 받는다 */
export interface DimKill {
  mid: number;
  t: string;
  who: string[];
  x: number;
  z: number;
}

export interface FloatText {
  x: number;
  y: number;
  z: number;
  text: string;
  kind: 'exp' | 'gold' | 'level';
}

/** 여관에서 F 로 쓰는 곳 */
export type InnSpotKind = 'bed' | 'shower' | 'tub' | 'chest';
/** roomOwner 가 이 값이면 내 방 */
export const SELF_ROOM = '@me';

export interface FieldHudState {
  level: number;
  exp: number;
  expNext: number;
  /** 차원 돈 (은화) */
  coin: number;
  kills: number;
  fatigue: number;
  hunger: number;
  dirt: number;
  /** 마스터 계정: 생활 수치 막대를 숨긴다 */
  noNeeds: boolean;
  hp: number;
  maxHp: number;
  auto: boolean;
  dead: boolean;
  respawnIn: number;
  /** defense: 몬스터 방어력 · dealt: 방어를 빼고 내 공격이 들어가는 비율 (0~1) */
  target: { name: string; level: number; hp: number; maxHp: number; defense: number; dealt: number } | null;
  log: { id: number; text: string }[];
  /** 같은 차원에 있는 다른 사람들 */
  others: { name: string; level: number }[];
  /** 이번 사냥(필드에 들어온 뒤) 성과 */
  session: { seconds: number; kills: number; exp: number; coin: number; deaths: number };
  /** 경계 마을 안에 있나 (여관 안 포함) */
  inVillage: boolean;
  /** 외곽 길 위 (북문 ~ 갈림목, 몬스터 없음) */
  onRoad: boolean;
  /** 사냥터에서 가장 가까운 사냥 구역 (고블린 들판 등) */
  zone: { name: string; level: number } | null;
  /** 통로 너머 맵에 있으면 그 맵 이름 (외곽 사냥터 · 마을이면 null) */
  map: string | null;
  /** 달빛 여관 안에 있나 */
  inInn: boolean;
  /** 여관 문 가까이: 'in' 들어가기 · 'out' 나가기 */
  innDoor: 'in' | 'out' | 'roomOut' | null;
  /** 여관: 가까이 있는 침대 · 샤워 칸 (E) */
  innSpot: { kind: InnSpotKind; index: number; label: string; busy: boolean } | null;
  /** 여관 2층 객실 안: 누구 방인지 */
  room: { owner: string; name: string; mine: boolean } | null;
  /** 객실 계단 앞 (F → 객실 고르기) */
  stairs: boolean;
  /** 처음 여관에 들어왔다: 달래가 방 열쇠를 준다 (화면이 장면을 띄우고 claimRoom) */
  keyPending: boolean;
  /** 자는 중: 단계 · 잔 시간(ms) */
  sleep: { phase: 'lie' | 'sleep' | 'wake'; sleptMs: number } | null;
  /** 씻는 중: 0~1 */
  shower: number | null;
  /** 말을 걸 수 있는 가까운 NPC */
  npc: { id: string; name: string; title: string; met: boolean } | null;
  /** 0장: 가까이 있는 살펴볼 곳 (NPC 가 더 가까우면 null) */
  spot: { id: 'board' | 'well' | 'book'; name: string; seen: boolean } | null;
  /** 무구 노점 앞 (장비를 은화로 산다) */
  shop: boolean;
  /** 태그 파티 (동료가 없으면 주인공 한 명). active = 지금 싸우는 캐릭터 */
  party: { id: string; name: string; isMe: boolean; hp: number; maxHp: number; active: boolean }[];
  /** 싸우던 캐릭터가 쓰러져 다음 캐릭터로 저절로 바뀌는 중 */
  tagging: boolean;
}

const idle = (): FieldCommand => ({ move: null, input: NEUTRAL_INPUT });
const q = (v: number) => Math.round(v * 100) / 100;

/** 몬스터 AI: 배회 → (선공 or 피격 시) 가장 가까운 사람 추적 → 근접하면 기술 사용 → 너무 멀어지면 귀환 */
export class MonsterBrain {
  private queue: RelInput[] = [];
  private cooldown: number;
  private wander: { x: number; z: number } | null = null;
  private wanderWait: number;

  constructor(
    private rng: () => number,
    private type: MonsterType,
  ) {
    this.cooldown = type.attackGap * rng();
    this.wanderWait = Math.floor(rng() * 120);
  }

  think(m: Monster, w: FieldWorld): FieldCommand {
    const f = m.fighter;
    // 마을(담장 안) · 여관 · 외곽 길 위 사람은 쫓지 않는다
    const p = w.nearestHunter(f.x, f.z, true);
    const dist = p ? Math.hypot(p.x - f.x, p.z - f.z) : Infinity;
    const home = Math.hypot(m.homeX - f.x, m.homeZ - f.z);
    const zn = m.zone;
    // 구역 밖으로 얼마나 나왔나 (사람 · 나)
    const outOfZone = (x: number, z: number) => Math.hypot(x - zn.x, z - zn.z) - zn.r;

    // 선공 몬스터도 자기 구역(+조금)에 들어온 사람만 노린다
    if (!m.aggro && !m.returning && p && this.type.aggroRange > 0 && dist < this.type.aggroRange && outOfZone(p.x, p.z) < RADIUS_SLACK) {
      m.aggro = true;
    }
    if (m.aggro && (!p || home > LEASH || outOfZone(f.x, f.z) > RADIUS_SLACK)) {
      m.aggro = false;
      m.returning = true;
      this.queue = [];
    }
    if (m.returning) {
      if (home < 0.6) {
        m.returning = false;
        f.hp = f.maxHp;
        m.hitters.clear();
      } else {
        return { move: { x: m.homeX - f.x, z: m.homeZ - f.z }, input: NEUTRAL_INPUT };
      }
    }

    if (this.queue.length) return { move: null, input: this.queue.shift()! };

    if (m.aggro && p) {
      if (dist > 1.1) return { move: { x: p.x - f.x, z: p.z - f.z }, input: NEUTRAL_INPUT };
      if (f.isActionable && --this.cooldown <= 0) {
        this.cooldown = this.type.attackGap * (0.6 + this.rng() * 0.8);
        const id = this.type.moves[Math.floor(this.rng() * this.type.moves.length)];
        const inp = MOVES[id].input!;
        this.queue.push(makeInput(DIR_OF_KEY[inp.dir], inp.button), makeInput(5));
      }
      return idle();
    }

    // 배회
    if (this.wanderWait > 0) {
      this.wanderWait--;
      return idle();
    }
    if (!this.wander) {
      // 집(스폰 자리) 둘레를 돌아다니되 구역 원 밖으로는 나가지 않는다
      const a = this.rng() * Math.PI * 2;
      const r = this.rng() * 3;
      let wx = m.homeX + Math.cos(a) * r;
      let wz = m.homeZ + Math.sin(a) * r;
      const d = Math.hypot(wx - zn.x, wz - zn.z);
      const lim = zn.r * 0.85;
      if (d > lim) {
        wx = zn.x + ((wx - zn.x) / d) * lim;
        wz = zn.z + ((wz - zn.z) / d) * lim;
      }
      this.wander = { x: wx, z: wz };
    }
    const dx = this.wander.x - f.x;
    const dz = this.wander.z - f.z;
    if (Math.hypot(dx, dz) < 0.3) {
      this.wander = null;
      this.wanderWait = 120 + Math.floor(this.rng() * 200);
      return idle();
    }
    return { move: { x: dx, z: dz }, input: NEUTRAL_INPUT };
  }
}

/**
 * RPG 필드 — 서울 집 컴퓨터로 접속하는 "다른 차원". 철권 엔진의 Fighter / 히트 판정을 그대로 쓰고,
 * 1:1 대신 플레이어 + 몬스터 다수를 돌린다. Match 와 마찬가지로 순수 로직.
 *
 * 같은 차원에 들어온 사람들은 모두 같은 몬스터를 본다:
 * 가장 먼저 들어온 사람(계산 담당)이 몬스터를 움직이고 장면을 보낸다. 나머지는 받은 장면을 따라 그리고,
 * 자기가 때린 타격은 계산 담당에게 보낸다. 접속하지 않았으면(netId 없음) 혼자 계산한다.
 */
export class FieldWorld {
  frame = 0;
  /** 이번 사냥 성과 (필드에 들어온 뒤부터) */
  private session = { kills: 0, exp: 0, coin: 0, deaths: 0 };
  hitstop = 0;
  readonly player: Fighter;
  /**
   * 태그 파티 (0 = 주인공). 필드 위엔 지금 싸우는 한 명(active)만 나오고, Tab 으로 바꾼다.
   * 싸우던 캐릭터가 쓰러지면 살아 있는 다음 캐릭터가 저절로 나오고, 모두 쓰러져야 포탈 앞으로 돌아간다.
   */
  party: PartyMember[];
  active = 0;
  /** 교대할 때마다 늘어난다 (화면이 모델을 바꾸고 연출을 띄운다) */
  tagSerial = 0;
  private tagReadyFrame = 0;
  auto = false;
  monsters: Monster[] = [];
  target: Monster | null = null;
  /** 치명타 굴림 (0~1). 몬스터 난수(rng)와 따로 둬야 같은 차원 사람끼리 어긋나지 않는다 */
  critRoll: () => number = () => critDice.roll();
  /** 경계 마을 사람들 */
  readonly npcs: VillageNpc[];
  /** 대화 중 (내 캐릭터는 멈춰 선다) */
  talking: VillageNpc | null = null;
  playerDeadFrames = 0;
  private gateWarned = -999;
  /** 퀘스트 자동진행: 걸어갈 길 (마지막이 목적지). 방향키를 누르면 멈춘다 */
  questPath: { x: number; z: number }[] | null = null;
  /** 자동진행으로 목적지에 막 도착했다 (화면이 말을 걸고 지운다) */
  questArrived: string | null = null;
  private questFor: string | null = null;
  private questStuck = 0;
  private questLastDist = Infinity;
  /** 방향키로 자동진행을 멈췄다 (화면이 자동진행 모드를 끄고 지운다) */
  questCancelled = false;
  /** 여관 침대에서 자는 중. since·last 는 실제 시각 (ms) */
  sleep: { bed: number; phase: 'lie' | 'sleep' | 'wake'; t: number; since: number; last: number } | null = null;
  /** 샤워 칸 · 내 방 욕조(ROOM_WASH)에서 씻는 중 */
  shower: { booth: number; t: number; dirt0: number } | null = null;
  /** 여관 2층 누구 방에 있나 (SELF_ROOM = 내 방, 아니면 그 사람 id). 객실 밖이면 null */
  roomOwner: string | null = null;
  roomOwnerName = '';
  /** 처음 여관에 들어왔다 (화면이 달래의 열쇠 장면을 띄운다) */
  keyPending = false;
  /** 여관 문을 지날 때마다 늘어난다 (화면을 잠깐 어둡게 · 카메라를 바로 옮긴다) */
  warpSerial = 0;
  /** 실제 시각 (시험에서 바꾼다) */
  nowMs: () => number = () => Date.now();
  log: { id: number; text: string }[] = [];

  // ── 같이 사냥 (접속했을 때만) ──
  /** 내 계정 id. 없으면 혼자 */
  netId: string | null = null;
  /** 이 차원에 들어온 시각 (계산 담당 순서) */
  joinedAt = Date.now();
  /** 누가 있는지 처음 확인했나. 확인 전엔 몬스터를 만들지 않는다 (먼저 온 사람의 몬스터를 받아야 하므로) */
  netReady = true;
  readonly hunters = new Map<string, Hunter>();
  /** 보낼 것: 내가 몬스터를 때림(→ 계산 담당) · 몬스터가 사람을 때림(→ 그 사람) · 처치 알림 */
  readonly hitOut: DimHit[] = [];
  readonly strikeOut: DimHit[] = [];
  readonly killOut: DimKill[] = [];

  private lastHurtFrame = -Infinity;
  /** 내가 마지막으로 공격한 프레임 */
  private lastFightFrame = -Infinity;
  private life = new LifeTracker();
  /** 마스터 계정: 생활 수치(피로도 · 배고픔 · 더러움)를 끈다 */
  setNoNeeds(on: boolean) {
    this.life.noNeeds = on;
  }
  /** 스폰 지점별 다음 스폰 프레임. -1 이면 이미 몬스터가 있음 */
  private spawnTimers: number[];
  private nextId = 1;
  private logId = 0;
  private rng: () => number;
  /** 강변 갈대밭 몬스터용 난수 (외곽 사냥터 몬스터의 움직임 · 공격 순서가 강변 몬스터 때문에 바뀌지 않게 따로 쓴다) */
  private riverRng: () => number;
  private combatEvents: CombatEvent[] = [];
  private texts: FloatText[] = [];
  /** 마지막 거리 접기 연출 (그리기가 읽는다) */
  foldFx: FoldFx | null = null;
  private foldSerial = 0;
  /** 공 R 접힌 하늘: 쓰는 중인 것 (그리기가 읽는다) · 끌어모으는 몬스터 번호 */
  skyFx: SkyFx | null = null;
  private skySerial = 0;
  private skyIds = new Set<number>();
  /** (계산 담당) 같은 차원 사람이 쓴 접힌 하늘로 끌어모으는 중인 것 */
  private skyPulls: { fx: SkyFx; ids: Set<number> }[] = [];
  /** 심 A 홀림: 마지막으로 홀린 적 (그리기 · 보내기용) */
  holdFx: { serial: number; mid: number; frame: number } | null = null;
  private holdSerial = 0;
  /** 심 S 환영: 마지막으로 흩뿌린 때 (그리기용) */
  mirageFx: { serial: number; frame: number } | null = null;
  private mirageSerial = 0;
  /** 심 D 읽기: 이 프레임까지 둘레 적을 읽는다 */
  readUntil = 0;
  /** 「여러 눈」 (S → D): 이번 읽기는 환영 둘레까지 닿는다 */
  readWide = false;
  /** 「속마음 읽기」 (A → D): 읽는 동안 이 몬스터에게 넣는 소녀 공격은 치명타 */
  exposedId: number | null = null;
  /** 이번 W 에 붙은 연계 (W 를 누를 때 정한다) */
  private wardCombo: SubKey | null = null;
  /** 연계 「그림자 발」: 환영이 찰 차례 */
  private shadowKicks: { key: string; mid: number; due: number }[] = [];
  /** 지금 누르고 있는 이동 방향 (없으면 null) */
  private moveDir: { x: number; z: number } | null = null;
  /** 공 W: 이 프레임까지 앞에서 오는 공격을 흘린다 · 마지막으로 흘린 프레임 (그리기용) */
  private wardUntil = 0;
  wardHitFrame = -Infinity;
  /** 이번 W 로 이미 비켜섰나 (환영은 한 번에 하나) */
  private wardSlipped = false;
  /** 흘린 자리에 남은 환영들 (나 + 같은 차원 사람) */
  readonly decoys = new Map<string, Decoy>();
  /** 공격을 흘렸다 (한 번 쓸 때 처음 한 번만. 화면이 Q 대기를 줄인다) */
  onWard: (() => void) | null = null;
  /** 공격 보정: 마지막으로 본 기술 번호 · 남은 다가가기 (프레임마다 나눠 움직인다) */
  private assistSerial = -1;
  private assist: { mid: number; want: number; budget: number } | null = null;
  private wasHost = false;
  /** 다른 사람이 보낸 몬스터 장면을 받은 적이 있나 */
  private gotScene = false;
  private hunterIndex = HUNTER_INDEX;

  constructor(
    private manual: PlayerController,
    private autoCtl: PlayerController,
    readonly profile: PlayerProfile,
    seed = 7,
    /** 같은 차원에 접속해서 들어간다 (누가 있는지 확인될 때까지 몬스터를 만들지 않는다) */
    online = false,
  ) {
    this.rng = mulberry32(seed);
    this.riverRng = mulberry32(seed * 31 + 17);
    this.player = new Fighter(0, 'PLAYER', { ...dimensionStats(profile), tempo: PLAYER_TEMPO, quick: { ids: DIM_BASIC_IDS, tempo: DIM_BASIC_TEMPO }, body: bodySpecFor(profile.body), autoDodge: true, manual: true });
    setHunt(this.player, dimensionStats(profile));
    // 접속하면 경계 마을 포탈 앞에서 시작한다 (자동사냥은 꺼 둔 채로, 켜면 북문을 나가 사냥)
    this.player.reset(VILLAGE_SPAWN.x, VILLAGE_SPAWN.z, 0, -1);
    this.party = buildParty(profile);
    // 1장에 처음 나오는 인물은 0장을 마친 사람에게만 보인다
    const ch0Done = !!profile.dimension?.ch0?.done;
    this.npcs = VILLAGE_NPCS.filter((def) => def.after !== 'ch0' || ch0Done).map((def, i) => {
      const f = new Fighter(HUNTER_INDEX - 1 - i, def.name, { maxHp: 1, power: 0, canBlock: false });
      f.reset(def.x, def.z, def.fx, def.fz);
      return { def, fighter: f };
    });
    this.spawnTimers = FIELD_SPAWNS.map(() => 0);
    if (online) this.netReady = false;
    else {
      this.wasHost = true;
      this.updateSpawns();
    }
    this.addLog(`차원에 접속했습니다. 여기는 ${VILLAGE.name}`);
    this.addLog('북문을 나서면 사냥터 · 자동사냥은 Z');
  }

  get level() {
    return this.profile.level;
  }

  /** 나를 가리키는 id (접속 안 했으면 'me') */
  get myId(): string {
    return this.netId ?? 'me';
  }

  /** 몬스터를 계산하는 사람: 소식이 끊기지 않은 사람 중 가장 먼저 들어온 사람 (같으면 id 가 작은 쪽) */
  get hostId(): string {
    let best = { id: this.myId, at: this.joinedAt };
    if (!this.netId) return best.id;
    for (const h of this.hunters.values()) {
      if (!this.fresh(h)) continue;
      if (h.joinedAt < best.at || (h.joinedAt === best.at && h.id < best.id)) best = { id: h.id, at: h.joinedAt };
    }
    return best.id;
  }

  get isHost(): boolean {
    return this.netReady && this.hostId === this.myId;
  }

  /** 같이 있는 사람이 있나 (없으면 아무것도 보내지 않는다) */
  get hasCompany(): boolean {
    for (const h of this.hunters.values()) if (this.fresh(h)) return true;
    return false;
  }

  /** 0장이 끝나기 전 새 사람은 북문을 못 나간다 (바위가 막는다) */
  get gateLocked(): boolean {
    return gateLocked(this.profile.dimension?.ch0 ?? null);
  }

  toggleAuto() {
    if (!this.auto && (this.sleep || this.shower || inInn(this.player.x, this.player.z))) {
      this.addLog('여관 안에서는 자동사냥을 켤 수 없어요 (밖으로 나가서 켜 주세요)');
      return;
    }
    if (!this.auto && this.gateLocked) {
      this.addLog('바위: "문 밖은 아직 안 돼. 마을 사람들부터 만나고 와."');
      return;
    }
    this.auto = !this.auto;
    this.addLog(`자동사냥 ${this.auto ? 'ON' : 'OFF'}`);
  }

  // ───────────────────────── 경계 마을 ─────────────────────────

  /** 말을 걸 수 있는 가장 가까운 NPC */
  nearbyNpc(): VillageNpc | null {
    const p = this.player;
    if (p.hp <= 0) return null;
    let best: VillageNpc | null = null;
    let bd = TALK_RANGE;
    for (const n of this.npcs) {
      const d = Math.hypot(n.fighter.x - p.x, n.fighter.z - p.z);
      if (d < bd) {
        bd = d;
        best = n;
      }
    }
    return best;
  }

  /** 0장: 살펴볼 수 있는 가장 가까운 곳 (말 걸 NPC 가 있으면 그쪽이 먼저) */
  nearbySpot(): (typeof VILLAGE_SPOTS)[number] | null {
    const p = this.player;
    if (p.hp <= 0 || this.nearbyNpc()) return null;
    let best: (typeof VILLAGE_SPOTS)[number] | null = null;
    let bd = SPOT_RANGE;
    for (const s of VILLAGE_SPOTS) {
      const d = Math.hypot(s.x - p.x, s.z - p.z);
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    return best;
  }

  /** 무구 노점 앞인가 (말 걸 NPC 가 있으면 그쪽이 먼저) */
  nearbyShop(): boolean {
    const p = this.player;
    return p.hp > 0 && !this.nearbyNpc() && Math.hypot(ARMS_STALL.x - p.x, ARMS_STALL.z - p.z) < SPOT_RANGE;
  }

  /** 장비를 바꿨다: 체력·공격력을 다시 계산한다 (몸 + 차원 장비) */
  refreshStats() {
    const st = dimensionStats(this.profile);
    const me = this.party[0];
    me.maxHp = st.maxHp;
    me.power = st.power;
    me.hp = Math.min(me.hp, me.maxHp);
    // 치명 · 방어는 지금은 파티 모두 같은 값 (장비는 주인공 것)
    setHunt(this.player, st);
    if (this.active === 0) {
      const p = this.player;
      p.maxHp = st.maxHp;
      p.power = st.power;
      p.hp = Math.min(p.hp, p.maxHp);
    }
    saveProfile(this.profile);
  }

  // ───────────────────────── 태그 (Tab) ─────────────────────────

  /** 지금 싸우는 캐릭터 */
  get activeMember(): PartyMember {
    return this.party[this.active];
  }

  /** active 다음으로 살아 있는 캐릭터 (없으면 -1) */
  private nextAlive(): number {
    const n = this.party.length;
    for (let k = 1; k < n; k++) {
      const i = (this.active + k) % n;
      if (this.party[i].hp > 0) return i;
    }
    return -1;
  }

  /** 필드 위 캐릭터를 i 번 파티원으로 바꾼다 (자리 · 방향은 그대로, 하던 동작은 끊긴다) */
  private swapTo(i: number) {
    const p = this.player;
    const cur = this.party[this.active];
    cur.hp = Math.max(0, Math.round(p.hp));
    const next = this.party[i];
    this.active = i;
    p.maxHp = next.maxHp;
    p.power = next.power;
    p.body = bodySpecFor(next.body);
    p.reset(p.x, p.z, p.fx, p.fz);
    p.hp = next.hp;
    this.playerDeadFrames = 0;
    this.wardUntil = 0;
    this.skyFx = null;
    this.readUntil = 0;
    this.exposedId = null;
    for (let i = 0; i < MIRAGE_COUNT; i++) this.decoys.delete(mirageKey(SELF_DECOY, i));
    this.tagSerial++;
    this.tagReadyFrame = this.frame + TAG_COOLDOWN_FRAMES;
    this.texts.push({ x: p.x, y: 2.6, z: p.z, text: `교대 · ${next.name}`, kind: 'exp' });
  }

  /**
   * Tab: 살아 있는 다음 캐릭터로 바꾼다. 동료가 없거나, 쓰러졌거나, 자는 중 · 씻는 중 · 대화 중이거나, 막 바꿨으면 안 된다.
   * @returns 바꿨으면 true
   */
  tag(): boolean {
    if (this.party.length < 2) {
      this.addLog('아직 함께 싸울 동료가 없어요');
      return false;
    }
    const p = this.player;
    if (p.hp <= 0 || this.sleep || this.shower || this.talking) return false;
    if (this.frame < this.tagReadyFrame) return false;
    const i = this.nextAlive();
    if (i < 0) {
      this.addLog('교대할 수 있는 동료가 없어요 (모두 쓰러짐)');
      return false;
    }
    this.swapTo(i);
    this.addLog(`${this.party[i].name}(으)로 교대`);
    return true;
  }

  /** 이야기 장면은 주인공 몫: 동료가 나와 있으면 주인공으로 돌린다 (쓰러져 있었으면 조금 회복시켜서) */
  forceMe() {
    if (this.active === 0) return;
    const me = this.party[0];
    if (me.hp <= 0) me.hp = Math.ceil(me.maxHp * 0.3);
    this.swapTo(0);
  }

  /** 이야기 보수로 은화를 받는다 */
  giveCoin(n: number, why: string) {
    this.addCoin(n);
    const p = this.player;
    this.texts.push({ x: p.x, y: 2.2, z: p.z, text: `+${n} ${COIN_NAME}`, kind: 'gold' });
    this.addLog(`${why} (+${n} ${COIN_NAME})`);
    saveProfile(this.profile);
  }

  /** 무구 노점: 장비를 은화로 사서 가방에 */
  buyGear(id: string): { ok: boolean; message: string } {
    const e = EQUIPS[id];
    if (!e?.price) return { ok: false, message: '노점에서 파는 물건이 아니에요' };
    if (this.coin < e.price) return { ok: false, message: `${COIN_NAME}가 모자라요 (${e.price} ${COIN_NAME} · 가진 돈 ${this.coin})` };
    this.addCoin(-e.price);
    ensureGear(this.profile).owned.push(id);
    saveProfile(this.profile);
    this.addLog(`${e.icon} ${e.name} 구입 (-${e.price} ${COIN_NAME})`);
    return { ok: true, message: `${e.icon} ${e.name}을(를) 샀다! 내 장비 탭에서 껴요` };
  }

  /** 0장 장면 동안 NPC 를 붙잡아 둔다 (talk() 처럼 서로 마주 보고, 끝나면 endTalk) */
  holdNpc(id: string): boolean {
    const n = this.npcs.find((v) => v.def.id === id);
    if (!n) return false;
    this.talking = n;
    if (this.auto) this.toggleAuto();
    this.player.faceToward(n.fighter);
    n.fighter.faceToward(this.player);
    return true;
  }

  /**
   * 퀘스트 자동진행: 그 NPC 앞까지 걸어간다. 가는 길에 건물이 있으면 마을 광장 한가운데를 거쳐 간다.
   * 도착하면 questArrived = npc id. 못 찾으면 false
   */
  walkToNpc(id: string): boolean {
    const n = this.npcs.find((v) => v.def.id === id);
    if (!n || this.player.hp <= 0 || this.sleep || this.shower) return false;
    if (this.auto) this.toggleAuto();
    const d = n.def;
    // 강변 갈대밭에 있으면 먼저 통로로 외곽 사냥터에 돌아온다
    if (this.mapId === 'river') this.crossPortal('outskirts');
    // 여관 안에서 마을 사람에게 가려면 먼저 마을로 나간다 (여관 안 사람이면 그대로)
    if (inRoom(this.player.x, this.player.z)) {
      if (inInnHall(d.x, d.z)) this.leaveRoom();
      else this.leaveInn();
    }
    if (inInnHall(this.player.x, this.player.z) && !inInnHall(d.x, d.z)) this.leaveInn();
    // NPC 가 바라보는 쪽 앞에 선다 (북문 쪽을 보는 사람은 마을 안쪽에서)
    let stand = { x: d.x + d.fx * 1.25, z: d.z + d.fz * 1.25 };
    if (stand.z < VILLAGE.z0 + 1.2) stand = { x: d.x, z: d.z + 1.3 };
    const p = this.player;
    const hub = { x: 0, z: 31.5 };
    const blocked = (a: { x: number; z: number }, b: { x: number; z: number }) => VILLAGE_HOUSES.some((h) => segHitsBox(a, b, h.x, h.z, h.w / 2 + 0.6, h.d / 2 + 0.6));
    this.questPath = blocked(p, stand) && !blocked(hub, stand) ? [hub, stand] : [stand];
    this.questFor = id;
    this.questArrived = null;
    this.questStuck = 0;
    return true;
  }

  /** 자동진행 멈춤 */
  stopQuestWalk() {
    this.questPath = null;
    this.questFor = null;
  }

  /**
   * 스킬 · 연계 이름 글자 (2027-01-02 사용자 의견: 스킬 쓸 때 글자는 안 보이게).
   * 이름은 동작 · 타격 연출로 보여 주고 글자는 띄우지 않는다. 다시 켜려면 SHOW_SKILL_TEXT.
   */
  private skillText(t: FloatText) {
    if (SHOW_SKILL_TEXT) this.texts.push(t);
  }

  /** 떠오르는 글자 (장면 연출용) */
  floatText(x: number, y: number, z: number, text: string) {
    this.texts.push({ x, y, z, text, kind: 'exp' });
  }

  hasMet(id: string): boolean {
    return !!this.profile.dimension?.met?.includes(id);
  }

  /**
   * 가까운 NPC 에게 말을 건다. 대사 목록을 돌려준다 (처음 만나면 첫 인사, 아니면 평소 대사 한 줄).
   * 자동사냥 중이면 끈다 (말하는 동안 멈춰 선다)
   */
  talk(): { npc: VillageNpcDef; lines: string[]; first: boolean } | null {
    const n = this.nearbyNpc();
    if (!n) return null;
    const first = !this.hasMet(n.def.id);
    this.talking = n;
    if (this.auto) this.toggleAuto();
    const p = this.player;
    p.faceToward(n.fighter);
    n.fighter.faceToward(p);
    const lines = first ? n.def.first : [n.def.again[Math.floor(this.rng() * n.def.again.length)]];
    return { npc: n.def, lines, first };
  }

  /**
   * 작은은발소녀 전용 기술 (서울과 같은 R · X · Y). 쓸 수 있으면 true, 다른 캐릭터면 안내만
   */
  useSkill(skill: 'flyingKick' | 'tornadoKick' | 'backTurnKick'): boolean {
    const p = this.player;
    if (this.profile.body !== 'smallSilverGirl') {
      this.addLog('작은은발소녀 전용 스킬이에요');
      return false;
    }
    if (p.hp <= 0 || this.talking || !p.isActionable) return false;
    const id = skill === 'flyingKick' ? 'smallSilverFlyingKick' : skill === 'tornadoKick' ? 'smallSilverTornadoKick' : 'smallSilverBackTurnKick';
    const t = this.target?.fighter;
    if (t && this.distTo(t) < FACE_RANGE * 1.5) p.faceToward(t);
    p.queueMove(MOVES[id]);
    return true;
  }

  /** 대화를 마쳤다: 처음 만난 사람으로 기록하고, 여관이면 쉬어 간다. 해 주는 일(식당이면 'meal')을 돌려준다 */
  endTalk(): VillageNpcDef['service'] | null {
    const n = this.talking;
    this.talking = null;
    if (!n) return null;
    const d = (this.profile.dimension ??= { visits: 0 });
    d.met ??= [];
    if (!d.met.includes(n.def.id)) d.met.push(n.def.id);
    if (n.def.service === 'rest') {
      const p = this.player;
      p.hp = p.maxHp;
      this.texts.push({ x: p.x, y: 2.4, z: p.z, text: 'HP 회복', kind: 'exp' });
      this.addLog(`${n.def.name}의 차를 마시고 기운을 차렸습니다 (HP 가득)`);
    }
    n.fighter.reset(n.def.x, n.def.z, n.def.fx, n.def.fz);
    return n.def.service ?? null;
  }

  // ───────────────────────── 은화 · 달빛 여관 ─────────────────────────

  /** 차원 돈 (은화). 서울 돈(profile.gold)과 따로 센다 */
  get coin(): number {
    return this.profile.dimension?.coin ?? 0;
  }

  private addCoin(n: number) {
    const d = (this.profile.dimension ??= { visits: 0 });
    d.coin = Math.max(0, (d.coin ?? 0) + n);
  }

  /** 다른 사람이 씻는 샤워 칸 (1층 · 같이 보이는 사람만) */
  private takenBooths(): Set<number> {
    const out = new Set<number>();
    for (const h of this.hunters.values()) if (this.fresh(h) && h.booth !== null && this.seesHunter(h)) out.add(h.booth);
    return out;
  }

  // ───────────────────────── 2층 객실 (내 방) ─────────────────────────

  /** 내 방 열쇠를 받았나 */
  get hasRoom(): boolean {
    return !!this.profile.dimension?.room;
  }

  /** 달래에게서 2층 내 방 열쇠를 받는다 */
  claimRoom() {
    const d = (this.profile.dimension ??= { visits: 0 });
    this.keyPending = false;
    if (d.room) return;
    d.room = { since: this.nowMs(), chest: [] };
    this.addLog('🔑 달빛 여관 2층 내 방 열쇠를 받았다 · 객실 계단(오른쪽 방)으로 올라가요');
    saveProfile(this.profile);
  }

  /** 지금 있는 객실 주인 id (객실 밖이면 null). 내 방이면 내 id */
  private roomKey(): string | null {
    if (!inRoom(this.player.x, this.player.z) || !this.roomOwner) return null;
    return this.roomOwner === SELF_ROOM ? this.myId : this.roomOwner;
  }

  /** 내 방 안에 있나 (침대 · 욕조 · 보관함을 쓸 수 있다) */
  get inOwnRoom(): boolean {
    return inRoom(this.player.x, this.player.z) && this.roomOwner === SELF_ROOM;
  }

  /** 이 사람이 나와 같은 곳에 있어 보이나: 객실은 같은 방에 있는 사람끼리만 */
  seesHunter(h: Hunter): boolean {
    const at = h.target ?? h.fighter;
    const theirs = inRoom(at.x, at.z) ? h.room : null;
    return theirs === this.roomKey();
  }

  /** 객실 계단 앞인가 */
  nearStairs(): boolean {
    const p = this.player;
    if (p.hp <= 0 || this.sleep || this.shower || this.talking || !inInnHall(p.x, p.z)) return false;
    return Math.hypot(p.x - STAIRS_STAND.x, p.z - STAIRS_STAND.z) < 1.1;
  }

  /** 계단에서 갈 수 있는 방: 내 방 + 지금 같은 차원에 있는 사람들 방 (구경) */
  roomChoices(): { owner: string; name: string; mine: boolean }[] {
    const out = [{ owner: SELF_ROOM, name: '내 방', mine: true }];
    for (const h of this.hunters.values()) if (this.fresh(h)) out.push({ owner: h.id, name: `${h.name}의 방`, mine: false });
    return out;
  }

  /** 2층 객실로 올라간다 (owner = SELF_ROOM 이면 내 방). 열쇠가 없으면 달래가 먼저 열쇠를 준다 */
  enterRoom(owner: string): boolean {
    const p = this.player;
    if (p.hp <= 0 || this.sleep || this.shower || inRoom(p.x, p.z)) return false;
    if (owner === SELF_ROOM && !this.hasRoom) {
      this.keyPending = true;
      return false;
    }
    const h = owner === SELF_ROOM ? null : this.hunters.get(owner);
    if (owner !== SELF_ROOM && !h) return false;
    this.auto = false;
    this.roomOwner = owner;
    this.roomOwnerName = h ? h.name : '';
    p.reset(ROOM_ENTRY.x, ROOM_ENTRY.z, 0, -1);
    this.warpSerial++;
    this.addLog(h ? `🚪 ${h.name} 님의 방에 놀러 왔어요 (구경만 할 수 있어요)` : '🏠 내 방에 들어왔다 · 침대(자기) · 욕조(씻기) · 보관함(장비 맡기기)');
    return true;
  }

  /** 객실에서 1층 계단 앞으로 내려간다 */
  leaveRoom() {
    const p = this.player;
    if (p.hp <= 0 || !inRoom(p.x, p.z) || this.sleep || this.shower) return;
    p.reset(STAIRS_STAND.x, STAIRS_STAND.z, 0, 1);
    this.roomOwner = null;
    this.roomOwnerName = '';
    this.warpSerial++;
    this.addLog(`${INN.name} 1층으로 내려왔습니다`);
  }

  /** 새로고침 전 객실 안에 있었으면: 내 방으로 친다 (열쇠가 없으면 1층 계단 앞) */
  restoreRoomPlace() {
    const p = this.player;
    if (!inRoom(p.x, p.z)) return;
    if (this.hasRoom) this.roomOwner = SELF_ROOM;
    else p.reset(STAIRS_STAND.x, STAIRS_STAND.z, 0, 1);
  }

  /** 보관함에 든 장비 */
  get chest(): string[] {
    return this.profile.dimension?.room?.chest ?? [];
  }

  /** 가방의 장비를 내 방 보관함에 넣는다 */
  storeGear(id: string): { ok: boolean; message: string } {
    const room = this.profile.dimension?.room;
    if (!room || !this.inOwnRoom) return { ok: false, message: '내 방 보관함에서만 할 수 있어요' };
    if (room.chest.length >= CHEST_SIZE) return { ok: false, message: `보관함이 가득 찼어요 (${CHEST_SIZE}칸)` };
    const g = ensureGear(this.profile);
    const i = g.owned.indexOf(id);
    if (i < 0) return { ok: false, message: '가방에 없는 장비예요' };
    g.owned.splice(i, 1);
    room.chest.push(id);
    saveProfile(this.profile);
    const e = EQUIPS[id];
    return { ok: true, message: `${e?.icon ?? '📦'} ${e?.name ?? id}을(를) 보관함에 넣었다` };
  }

  /** 보관함의 장비를 가방으로 꺼낸다 */
  takeGear(id: string): { ok: boolean; message: string } {
    const room = this.profile.dimension?.room;
    if (!room || !this.inOwnRoom) return { ok: false, message: '내 방 보관함에서만 할 수 있어요' };
    const i = room.chest.indexOf(id);
    if (i < 0) return { ok: false, message: '보관함에 없는 장비예요' };
    room.chest.splice(i, 1);
    ensureGear(this.profile).owned.push(id);
    saveProfile(this.profile);
    const e = EQUIPS[id];
    return { ok: true, message: `${e?.icon ?? '📦'} ${e?.name ?? id}을(를) 가방에 꺼냈다` };
  }

  /** 여관에서 F 로 쓰는 가장 가까운 곳: 1층 샤워 칸 · 내 방 침대 · 욕조 · 보관함 (남의 방에선 아무것도 못 쓴다) */
  nearbyInnSpot(): { kind: InnSpotKind; index: number } | null {
    const p = this.player;
    if (p.hp <= 0 || this.sleep || this.shower || !inInn(p.x, p.z)) return null;
    let best: { kind: InnSpotKind; index: number } | null = null;
    let bd = INN_SPOT_RANGE;
    const near = (x: number, z: number, kind: InnSpotKind, index: number) => {
      const d = Math.hypot(x - p.x, z - p.z);
      if (d < bd) {
        bd = d;
        best = { kind, index };
      }
    };
    if (inRoom(p.x, p.z)) {
      if (!this.inOwnRoom) return null;
      const st = bedStand(ROOM_BED);
      near(st.x, st.z, 'bed', 0);
      near(TUB_STAND.x, TUB_STAND.z, 'tub', ROOM_WASH);
      near(CHEST_STAND.x, CHEST_STAND.z, 'chest', 0);
      return best;
    }
    INN_BOOTHS.forEach((b, i) => {
      const st = boothStand(b);
      near(st.x, st.z, 'shower', i);
    });
    return best;
  }

  /** F: 가까운 침대에 눕거나 샤워 칸 · 욕조에 들어간다 (보관함은 화면이 창을 연다) */
  useInnSpot(): boolean {
    const s = this.nearbyInnSpot();
    if (!s || s.kind === 'chest') return false;
    return s.kind === 'bed' ? this.lieDown(0) : this.startShower(s.index);
  }

  /** 내 방 침대에 눕는다 (내 방이라 공짜). 실제 시간으로 자고, 창을 닫아도 계속 잔다 */
  lieDown(bed = 0): boolean {
    const b = ROOM_BED;
    const life = this.profile.life;
    if (bed !== 0 || this.sleep || this.shower) return false;
    if (!this.inOwnRoom) {
      this.addLog('잠은 2층 내 방 침대에서 자요');
      return false;
    }
    if (life.fatigue < INN_SLEEPY) {
      this.addLog(`😐 아직 졸리지 않다 (피로도 ${INN_SLEEPY} 이상부터 잘 수 있어요 · 지금 ${Math.round(life.fatigue)})`);
      return false;
    }
    this.addLog('🛏️ 내 침대에 누웠다');
    this.auto = false;
    const st = bedStand(b);
    this.player.reset(st.x, st.z, 1, 0);
    const now = this.nowMs();
    this.sleep = { bed, phase: 'lie', t: 0, since: now, last: now };
    return true;
  }

  /** 새로고침·다시 접속: 내 방 침대에서 잠든 채로 이어서 잔다 (그동안 흐른 실제 시간만큼 쉰 것으로 친다) */
  resumeSleep(): boolean {
    const s = this.profile.dimension?.sleep;
    if (!s) return false;
    // 예전 공용 침대에서 자던 사람: 그 사이 2층 내 방이 생겼다
    if (!this.hasRoom) {
      this.profile.dimension!.room = { since: this.nowMs(), chest: [] };
    }
    s.bed = 0;
    const st = bedStand(ROOM_BED);
    this.player.reset(st.x, st.z, 1, 0);
    this.roomOwner = SELF_ROOM;
    this.roomOwnerName = '';
    this.sleep = { bed: 0, phase: 'sleep', t: SLEEP_SETTLE_FRAMES, since: s.at, last: s.at };
    this.applySleepTime();
    return true;
  }

  /** 깨운다 (아무 키 · 화면 누르기). 다 누운 뒤에만 */
  wakeUp() {
    const s = this.sleep;
    if (!s || s.phase !== 'sleep' || s.t < SLEEP_SETTLE_FRAMES) return;
    this.startWake();
  }

  /** 곧바로 침대에서 나온다 (로그아웃할 때) */
  leaveBed() {
    if (!this.sleep) return;
    this.applySleepTime();
    this.sleep = null;
    if (this.profile.dimension) delete this.profile.dimension.sleep;
  }

  /** 눕는 정도 0~1 (렌더러 자세) */
  get restAmount(): number {
    const s = this.sleep;
    if (!s) return 0;
    if (s.phase === 'lie') return Math.min(1, s.t / SLEEP_LIE_FRAMES);
    if (s.phase === 'sleep') return 1;
    return Math.max(0, 1 - s.t / SLEEP_WAKE_FRAMES);
  }

  private startWake() {
    const s = this.sleep!;
    this.applySleepTime();
    const slept = s.last - s.since;
    s.phase = 'wake';
    s.t = 0;
    if (this.profile.dimension) delete this.profile.dimension.sleep;
    const m = Math.floor(slept / 60_000);
    const span = m >= 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m}분`;
    this.addLog(`☀️ 잘 잤다! (${span} 잠) · 피로도 ${Math.round(this.profile.life.fatigue)}`);
  }

  /** 잠든 뒤 흐른 실제 시간만큼 쉰다 (서울 집 침대와 같은 속도) */
  private applySleepTime() {
    const s = this.sleep;
    if (!s) return;
    const now = Math.min(this.nowMs(), s.since + SLEEP_MAX_MS);
    const dt = Math.max(0, now - s.last);
    s.last = Math.max(s.last, now);
    if (dt <= 0) return;
    const life = this.profile.life;
    life.fatigue = Math.max(0, life.fatigue - dt * SLEEP_FATIGUE_PER_MS);
    life.hunger = Math.min(100, life.hunger + dt * SLEEP_HUNGER_PER_MS);
    const p = this.player;
    p.hp = Math.min(p.maxHp, Math.round(p.hp + p.maxHp * dt * SLEEP_HP_PER_MS));
  }

  private stepSleep() {
    const s = this.sleep!;
    s.t++;
    if (s.phase === 'lie') {
      if (s.t >= SLEEP_LIE_FRAMES) {
        s.phase = 'sleep';
        s.t = 0;
        // 다 누웠다: 이때부터 창을 닫아도 계속 잔다
        const d = (this.profile.dimension ??= { visits: 0 });
        d.sleep = { bed: s.bed, at: s.since };
        this.addLog('😴 잠이 들었다… (아무 키나 누르면 일어나요)');
      }
      return;
    }
    if (s.phase === 'sleep') {
      this.applySleepTime();
      if (s.t >= SLEEP_SETTLE_FRAMES) {
        const cmd = this.manual.read(this);
        if (cmd.move || cmd.input.buttons.some(Boolean)) return this.startWake();
      }
      if (this.nowMs() - s.since >= SLEEP_MAX_MS) {
        this.addLog('12시간을 자고 저절로 깼다');
        this.startWake();
      }
      return;
    }
    if (s.t >= SLEEP_WAKE_FRAMES) this.sleep = null;
  }

  /** 1층 샤워 칸(커튼) · 내 방 욕조(병풍)에 들어가 씻는다 (공짜) */
  startShower(booth: number): boolean {
    if (this.sleep || this.shower) return false;
    const tub = booth === ROOM_WASH;
    const b = tub ? null : INN_BOOTHS[booth];
    if (tub ? !this.inOwnRoom : !b || !inInnHall(this.player.x, this.player.z)) return false;
    if (!tub && this.takenBooths().has(booth)) {
      this.addLog('누가 씻고 있어요. 다른 칸을 써 주세요');
      return false;
    }
    this.auto = false;
    const st = tub ? TUB_STAND : boothStand(b!);
    this.player.reset(st.x, st.z, 0, -1);
    this.shower = { booth, t: 0, dirt0: this.profile.life.dirt ?? 0 };
    this.addLog(tub ? '🛁 병풍을 치고 욕조에 몸을 담갔다…' : '🚿 커튼을 치고 씻는 중…');
    return true;
  }

  private stepShower() {
    const s = this.shower!;
    s.t++;
    const life = this.profile.life;
    life.dirt = s.dirt0 * Math.max(0, 1 - s.t / SHOWER_FRAMES);
    if (s.t < SHOWER_FRAMES) return;
    life.dirt = 0;
    // 따뜻한 물: 피로가 조금 풀린다 (내 방 욕조에 몸을 담그면 조금 더)
    const tub = s.booth === ROOM_WASH;
    const ease = tub ? 6 : 3;
    life.fatigue = Math.max(0, life.fatigue - ease);
    this.shower = null;
    this.texts.push({ x: this.player.x, y: 2.3, z: this.player.z, text: '개운하다!', kind: 'exp' });
    this.addLog(`${tub ? '🛁 따뜻한 물에 푹 담갔다' : '🧼 깨끗이 씻었다'} (더러움 0 · 피로도 -${ease})`);
  }

  /** 식당에서 사 먹는다 (은화) */
  buyMeal(id: string): { ok: boolean; message: string } {
    const meal = INN_MENU.find((m) => m.id === id);
    if (!meal) return { ok: false, message: '없는 메뉴예요' };
    const life = this.profile.life;
    if (meal.hunger > meal.fatigue && life.hunger < 5) return { ok: false, message: '배불러서 더는 못 먹겠다…' };
    if (this.coin < meal.price) return { ok: false, message: `${COIN_NAME}가 모자라요 (${meal.price} ${COIN_NAME} · 가진 돈 ${this.coin})` };
    this.addCoin(-meal.price);
    life.hunger = Math.max(0, life.hunger - meal.hunger);
    life.fatigue = Math.max(0, life.fatigue - meal.fatigue);
    const p = this.player;
    if (meal.hp) p.hp = p.maxHp;
    this.texts.push({ x: p.x, y: 2.3, z: p.z, text: `${meal.icon} 냠냠`, kind: 'exp' });
    const fx = [meal.hunger ? `배고픔 -${meal.hunger}` : '', meal.fatigue ? `피로도 -${meal.fatigue}` : '', meal.hp ? 'HP 가득' : ''].filter(Boolean).join(' · ');
    const message = `${meal.icon} ${meal.name} 먹었다 (${fx})`;
    this.addLog(message);
    return { ok: true, message };
  }

  /** 여관 문: 마을 쪽 문으로 걸어 들어가면 여관 안 · 안쪽 남문으로 걸어 나오면 마을 */
  /** 통로를 막 지났다: 이 프레임까진 다시 지나지 않는다 (넘어가자마자 되돌아오지 않게) */
  private portalCool = 0;
  private portalWarned = -999;

  /** 지금 있는 맵 */
  get mapId() {
    return mapAt(this.player.x, this.player.z);
  }

  /** 강변 갈대밭 통로: 외곽 사냥터(흑기사 폐허 옆) ↔ 강변 갈대밭 남쪽 끝. 걸어 들어가면 지나간다 */
  private passPortal() {
    const p = this.player;
    if (p.hp <= 0 || this.frame < this.portalCool) return;
    if (Math.hypot(p.x - RIVER_GATE.x, p.z - RIVER_GATE.z) < PORTAL_RANGE) {
      if (this.level < RIVER_LEVEL) {
        // 아직 약하면 통로가 밀어낸다
        const dx = p.x - RIVER_GATE.x;
        const dz = p.z - RIVER_GATE.z;
        const d = Math.hypot(dx, dz) || 1;
        p.x = RIVER_GATE.x + (dx / d) * (PORTAL_RANGE + 0.05);
        p.z = RIVER_GATE.z + (dz / d) * (PORTAL_RANGE + 0.05);
        if (this.frame - this.portalWarned > 240) {
          this.portalWarned = this.frame;
          this.addLog(`통로 너머 기운이 너무 세서 밀려났다 (Lv.${RIVER_LEVEL}부터 지나갈 수 있어요)`);
        }
        return;
      }
      this.crossPortal('river');
    } else if (Math.hypot(p.x - RIVER_PORTAL.x, p.z - RIVER_PORTAL.z) < PORTAL_RANGE) {
      this.crossPortal('outskirts');
    }
  }

  /** 통로 너머로 옮겨 간다 (to = 도착할 맵) */
  crossPortal(to: 'river' | 'outskirts') {
    const p = this.player;
    if (p.hp <= 0) return;
    const at = to === 'river' ? RIVER_PORTAL.stand : RIVER_GATE.stand;
    if (to === 'river') p.reset(at.x, at.z, 0, -1);
    else p.reset(at.x, at.z, -0.6, 0.8);
    this.target = null;
    this.portalCool = this.frame + 30;
    this.warpSerial++;
    this.addLog(to === 'river' ? `🌊 ${RIVER_AREA.name}에 들어섰다 · 강 건너는 못 간다` : '🌲 외곽 사냥터로 돌아왔다 · 흑기사 폐허 옆');
  }

  private passInnDoor() {
    const p = this.player;
    const mv = p.freeMove;
    if (!mv || p.hp <= 0) return;
    const len = Math.hypot(mv.x, mv.z) || 1;
    const r = FIGHTER_RADIUS;
    if (inRoom(p.x, p.z)) {
      if (mv.z / len > 0.5 && p.z >= ROOM.z1 - r - 0.03 && Math.abs(p.x - ROOM_EXIT.x) < ROOM_EXIT.halfWidth) this.leaveRoom();
      return;
    }
    if (inInnHall(p.x, p.z)) {
      if (mv.z / len > 0.5 && p.z >= INN.z1 - r - 0.03 && Math.abs(p.x - INN_EXIT.x) < INN_EXIT.halfWidth) this.leaveInn();
      return;
    }
    if (mv.x / len < -0.5 && p.x <= INN_DOOR_OUT.x + r + 0.03 && p.x > INN_DOOR_OUT.x - 0.2 && Math.abs(p.z - INN_DOOR_OUT.z) < INN_DOOR_OUT.halfWidth) this.enterInn();
  }

  /** 여관 문 가까이 있나: 'in' = 마을 쪽 문 앞 (들어가기) · 'out' = 여관 안 남문 앞 (나가기) · 'roomOut' = 객실 문 앞 (1층으로) */
  innDoorNear(): 'in' | 'out' | 'roomOut' | null {
    const p = this.player;
    if (p.hp <= 0 || this.sleep || this.shower || this.talking) return null;
    if (inRoom(p.x, p.z)) return Math.abs(p.x - ROOM_EXIT.x) < 1.2 && p.z > ROOM.z1 - 1.3 ? 'roomOut' : null;
    if (inInnHall(p.x, p.z)) return Math.abs(p.x - INN_EXIT.x) < 1.2 && p.z > INN.z1 - 1.3 ? 'out' : null;
    return Math.hypot(p.x - INN_DOOR_OUT.x, p.z - INN_DOOR_OUT.z) < 1.6 ? 'in' : null;
  }

  /** 여관에 들어간다 (문으로 걸어 들어가거나 버튼) */
  enterInn() {
    const p = this.player;
    if (p.hp <= 0 || inInn(p.x, p.z)) return;
    this.auto = false;
    p.reset(INN_ENTRY.x, INN_ENTRY.z, 0, -1);
    this.warpSerial++;
    this.addLog(`🏠 ${INN.name}에 들어왔습니다 · 씻는 곳(왼쪽) · 먹는 곳(가운데) · 객실 계단(오른쪽)`);
    // 처음 오면 달래가 2층 내 방 열쇠를 준다
    if (!this.hasRoom) this.keyPending = true;
  }

  /** 여관에서 마을로 나간다 */
  leaveInn() {
    const p = this.player;
    if (p.hp <= 0 || !inInn(p.x, p.z) || this.sleep || this.shower) return;
    p.reset(INN_LEAVE.x, INN_LEAVE.z, 1, 0);
    this.roomOwner = null;
    this.roomOwnerName = '';
    this.warpSerial++;
    this.addLog(`${VILLAGE.name}로 나왔습니다`);
  }

  drainCombatEvents(): CombatEvent[] {
    const e = this.combatEvents;
    this.combatEvents = [];
    return e;
  }

  drainTexts(): FloatText[] {
    const t = this.texts;
    this.texts = [];
    return t;
  }

  /** 살아 있는 사람 중 (x, z) 에서 가장 가까운 사람 (나 포함). outside = 마을 · 여관 · 외곽 길 위 사람은 빼고 */
  nearestHunter(x: number, z: number, outside = false): Fighter | null {
    let best: Fighter | null = null;
    let bd = DECOY_LURE;
    // 가까운 환영이 있으면 진짜 사람보다 먼저 속는다
    for (const { fighter: f } of this.decoys.values()) {
      if (outside && (inSafe(f.x, f.z) || onRoad(f.x, f.z))) continue;
      const d = Math.hypot(f.x - x, f.z - z);
      if (d < bd) {
        bd = d;
        best = f;
      }
    }
    if (best) return best;
    bd = Infinity;
    for (const f of this.aliveHunters()) {
      if (outside && (inSafe(f.x, f.z) || onRoad(f.x, f.z))) continue;
      const d = Math.hypot(f.x - x, f.z - z);
      if (d < bd) {
        bd = d;
        best = f;
      }
    }
    return best;
  }

  /**
   * 편한 자세(서울처럼 선 자세·걷기)로 다녀도 되나. 마을 · 여관 · 외곽 길은 늘 편하게,
   * 사냥터에선 가까이(7m) 몬스터가 없고 한동안(3초) 싸우지 않았을 때만 — 아니면 철권 싸움 자세
   */
  isCalm(f: Fighter): boolean {
    if (inSafe(f.x, f.z) || onRoad(f.x, f.z)) return true;
    if (f.state !== 'idle' && f.state !== 'run') return false;
    if (f === this.player && this.frame - Math.max(this.lastHurtFrame, this.lastFightFrame) < CALM_AFTER) return false;
    for (const m of this.monsters) {
      const mf = m.fighter;
      if (mf.hp > 0 && Math.hypot(mf.x - f.x, mf.z - f.z) < CALM_RANGE) return false;
    }
    return true;
  }

  step() {
    this.frame++;
    if (this.player.state === 'attack') this.lastFightFrame = this.frame;
    const host = this.isHost;
    if (host && !this.wasHost) this.takeOver();
    this.wasHost = host;

    const p = this.player;
    p.snapshot();
    for (const m of this.monsters) m.fighter.snapshot();
    for (const n of this.npcs) n.fighter.snapshot();
    if (this.talking && (p.hp <= 0 || Math.hypot(this.talking.fighter.x - p.x, this.talking.fighter.z - p.z) > TALK_RANGE + 1.5)) this.talking = null;
    this.moveDir = null;
    this.stepHunters();
    this.stepDecoys();
    this.stepShadows();
    this.stepSky();
    this.updateTarget();

    if (p.hp > 0 && (this.sleep || this.shower)) {
      // 여관 침대에서 자는 중 · 샤워 칸에서 씻는 중: 제자리에 멈춰 있다 (생활 수치는 잠·샤워가 정한다)
      if (this.sleep) this.stepSleep();
      else this.stepShower();
      p.freeMove = null;
      p.feed(NEUTRAL_INPUT);
    } else if (p.hp > 0) {
      // 생활 수치: 사냥하는 동안에도 지치고 배고파진다 (기술을 쓸수록 더 피곤)
      const life = this.life.tick(this.profile.life, { running: p.state === 'run' || p.state === 'dash', attackSerial: p.moveSerial });
      p.moveScale = life.slow * (life.canRun ? 1 : 0.8);
      if (life.warn) this.addLog(LIFE_WARNING[life.warn]);
      // 땀·먼지: 서울과 같은 속도 (뛰고 싸울수록 빨리). 여관 샤워 칸에서 씻는다
      const pl = this.profile.life;
      const dirt0 = pl.dirt ?? 0;
      if (!this.life.noNeeds) pl.dirt = Math.min(100, dirt0 + DIRT_PER_FRAME * dirtRate(this.life.activity, 0));
      if (dirt0 <= DIRTY && (pl.dirt ?? 0) > DIRTY) this.addLog('💦 땀 냄새가 난다… 여관에서 씻고 싶다');
      let cmd = this.talking ? idle() : (this.auto ? this.autoCtl : this.manual).read(this);
      if (this.questPath && !this.talking) {
        if (cmd.move || this.auto) {
          // 직접 움직이면 자동진행을 멈춘다
          this.stopQuestWalk();
          this.questCancelled = true;
          this.addLog('자동 진행을 멈췄어요 (G 로 다시)');
        } else {
          const tgt = this.questPath[0];
          const dx = tgt.x - p.x;
          const dz = tgt.z - p.z;
          const dist = Math.hypot(dx, dz);
          const last = this.questPath.length === 1;
          // 건물 모서리 같은 데 걸려 한참 못 가면 다음 지점으로 넘긴다
          this.questStuck = dist < this.questLastDist - 0.01 ? 0 : this.questStuck + 1;
          this.questLastDist = dist;
          if (dist < (last ? 0.35 : 0.8) || this.questStuck > 90) {
            this.questPath.shift();
            this.questStuck = 0;
            this.questLastDist = Infinity;
            if (!this.questPath.length) {
              this.questArrived = this.questFor;
              this.stopQuestWalk();
            }
          } else cmd = { move: { x: dx, z: dz }, run: dist > 2.5, input: NEUTRAL_INPUT };
        }
      }
      // 서울과 같이: 방향키 = 걷기, Shift = 달리기 (자동사냥은 늘 달린다)
      p.runSpeed = cmd.run ? DASH_RUN_SPEED : WALK_SPEED;
      p.freeMove = cmd.move;
      this.moveDir = cmd.move;
      p.feed(cmd.input);
    } else {
      p.freeMove = null;
      p.feed(NEUTRAL_INPUT);
    }
    if (host) {
      for (const m of this.monsters) {
        let cmd = m.fighter.hp > 0 ? m.brain.think(m, this) : idle();
        // 서리에게 홀려 멈춰 섰다: 움직이지도 치지도 못한다
        if (m.holdUntil > this.frame) cmd = idle();
        if (cmd.input.buttons.some(Boolean)) {
          if (m.charmUntil > this.frame && m.charmWait < CHARM_HESITATE) {
            m.charmWait++;
            cmd = idle();
          }
        } else m.charmWait = 0;
        m.fighter.freeMove = cmd.move;
        m.fighter.feed(cmd.input);
      }
    } else {
      // 계산 담당이 보낸 몬스터 모습을 따라간다
      for (const m of this.monsters) {
        m.fighter.frame++;
        if (m.net) follow(m.fighter, m.net);
      }
    }

    if (this.hitstop > 0) {
      this.hitstop--;
      return;
    }

    // 쿼터뷰 고정 카메라: 화면 안쪽 = -z
    const ctx = { awayX: 0, awayZ: -1 };
    p.tick({ opponent: this.target?.fighter ?? p, ...ctx });
    this.aimAssist();
    const before = host ? this.monsters.map(zoneDist) : [];
    if (host) for (const m of this.monsters) m.fighter.tick({ opponent: this.nearestHunter(m.fighter.x, m.fighter.z) ?? p, ...ctx });

    this.separate(host);
    if (host) this.monsters.forEach((m, i) => fenceMonster(m, before[i]));
    this.faceTargets(host);
    this.resolveHits(host);
    this.updateDeaths(host);
    if (host) this.updateSpawns();
    this.regen();
  }

  hud(): FieldHudState {
    const p = this.player;
    const t = this.target;
    const pr = this.profile;
    return {
      level: pr.level,
      exp: pr.exp,
      expNext: expToNext(pr.level),
      coin: this.coin,
      kills: pr.kills,
      fatigue: Math.round(pr.life.fatigue),
      hunger: Math.round(pr.life.hunger),
      dirt: Math.round(pr.life.dirt ?? 0),
      noNeeds: this.life.noNeeds,
      hp: p.hp,
      maxHp: p.maxHp,
      auto: this.auto,
      // 다음 캐릭터가 남아 있으면 "사망"이 아니라 교대 중
      dead: p.hp <= 0 && this.nextAlive() < 0,
      tagging: p.hp <= 0 && this.nextAlive() >= 0,
      party: this.party.map((m, i) => ({ id: m.id, name: m.name, isMe: m.isMe, hp: i === this.active ? Math.max(0, Math.round(p.hp)) : m.hp, maxHp: i === this.active ? p.maxHp : m.maxHp, active: i === this.active })),
      respawnIn: Math.ceil((PLAYER_RESPAWN_FRAMES - this.playerDeadFrames) / FPS),
      target: t && { name: t.type.name, level: t.type.level, hp: t.fighter.hp, maxHp: t.fighter.maxHp, defense: t.fighter.defense, dealt: defenseFactor(t.fighter.defense, this.player.pierce) },
      log: this.log.slice(-6),
      others: [...this.hunters.values()].filter((h) => this.fresh(h)).map((h) => ({ name: h.name, level: h.level })),
      session: { seconds: Math.floor(this.frame / FPS), ...this.session },
      inVillage: inSafe(p.x, p.z),
      onRoad: onRoad(p.x, p.z),
      map: mapAt(p.x, p.z) === 'river' ? RIVER_AREA.name : null,
      zone: (() => {
        if ((mapAt(p.x, p.z) === 'outskirts' && p.z > OUTSKIRTS_Z) || inSafe(p.x, p.z)) return null;
        const zn = zoneAt(p.x, p.z, 0.5);
        return zn && { name: zn.name, level: zn.level };
      })(),
      inInn: inInn(p.x, p.z),
      innDoor: this.innDoorNear(),
      innSpot: (() => {
        const s = this.nearbyInnSpot();
        if (!s) return null;
        const label = s.kind === 'bed' ? '내 침대에 눕기' : s.kind === 'tub' ? '욕조에서 씻기' : s.kind === 'chest' ? `보관함 열기 (${this.chest.length}/${CHEST_SIZE})` : '샤워하기';
        return { kind: s.kind, index: s.index, label, busy: s.kind === 'shower' && this.takenBooths().has(s.index) };
      })(),
      room: (() => {
        const k = this.roomKey();
        if (!k) return null;
        const mine = this.roomOwner === SELF_ROOM;
        return { owner: k, name: mine ? '내 방' : `${this.roomOwnerName}의 방`, mine };
      })(),
      stairs: this.nearStairs(),
      keyPending: this.keyPending,
      sleep: this.sleep && { phase: this.sleep.phase, sleptMs: Math.max(0, this.sleep.last - this.sleep.since) },
      shower: this.shower && Math.min(1, this.shower.t / SHOWER_FRAMES),
      npc: (() => {
        const n = this.nearbyNpc();
        return n && { id: n.def.id, name: n.def.name, title: n.def.title, met: this.hasMet(n.def.id) };
      })(),
      spot: (() => {
        const s = this.nearbySpot();
        return s && { id: s.id, name: s.name, seen: !!this.profile.dimension?.ch0?.clues?.includes(s.id) };
      })(),
      shop: this.nearbyShop(),
    };
  }

  // ───────────────────────── 같이 사냥 (주고받기) ─────────────────────────

  /** 같은 차원에 누가 들어왔다 (접속 정보) */
  upsertHunter(id: string, name: string, joinedAt: number, outfit: string[] = [], body?: string) {
    let h = this.hunters.get(id);
    if (!h) {
      const f = new Fighter(this.hunterIndex++, name, { canBlock: false, body: bodySpecFor(body) });
      f.reset(0, 0, 0, -1);
      h = { id, name, fighter: f, level: 1, outfit, body, joinedAt, target: null, seenAt: this.frame, hitLock: 0, bed: null, rest: 0, booth: null, room: null, warding: false, fold: null, sky: null, holdSerial: -1 };
      this.hunters.set(id, h);
      this.addLog(`👋 ${name} 님이 차원에 들어왔어요`);
    }
    h.name = name;
    h.joinedAt = joinedAt;
    h.outfit = outfit;
    h.body = body;
    h.fighter.body = bodySpecFor(body);
  }

  removeHunter(id: string) {
    const h = this.hunters.get(id);
    if (!h) return;
    this.hunters.delete(id);
    this.decoys.delete(id);
    for (let i = 0; i < MIRAGE_COUNT; i++) this.decoys.delete(mirageKey(id, i));
    for (const m of this.monsters) m.hitters.delete(id);
    this.addLog(`${h.name} 님이 차원에서 나갔어요`);
  }

  /** 보낼 내 모습 */
  netState(): DimState {
    const p = this.player;
    const out: DimState = { x: q(p.x), z: q(p.z), y: q(p.y), fx: q(p.fx), fz: q(p.fz), s: p.state, f: p.frame, m: p.move?.id ?? null, hp: Math.round(p.hp), mh: p.maxHp, lv: this.profile.level };
    if (this.sleep) {
      out.b = this.sleep.bed;
      out.r = Math.round(this.restAmount * 20) / 20;
    }
    if (this.shower) out.w = this.shower.booth;
    const room = this.roomKey();
    if (room) out.o = room;
    if (this.isWarding) out.g = 1;
    const dc = this.decoys.get(SELF_DECOY);
    const fo = this.foldFx;
    if (fo && this.frame - fo.frame < FOLD_SEND_FRAMES) out.e = [fo.serial, q(fo.x0), q(fo.z0), q(fo.x1), q(fo.z1), fo.wide ? 2 : fo.scare ? 1 : 0];
    const sk = this.skyFx;
    if (sk) out.k = [sk.serial, q(sk.cx), q(sk.cz), this.frame - sk.frame];
    if (dc) out.i = [q(dc.fighter.x), q(dc.fighter.z), q(dc.fighter.fx), q(dc.fighter.fz), dc.until - this.frame];
    const ho = this.holdFx;
    if (ho && this.frame - ho.frame < FOLD_SEND_FRAMES) out.h = [ho.serial, ho.mid, this.frame - ho.frame];
    const mir = this.myMirages();
    if (mir.length === MIRAGE_COUNT) {
      const f0 = mir[0].fighter;
      out.n = [mir[0].until - this.frame, q(f0.fx), q(f0.fz), ...mir.flatMap((d) => [q(d.fighter.x), q(d.fighter.z)]), mir[0].mirror ? 1 : 0];
    }
    return out;
  }

  applyHunterState(id: string, s: DimState) {
    const h = this.hunters.get(id);
    if (!h || !s || typeof s.x !== 'number') return;
    const f = h.fighter;
    const first = !h.target;
    h.seenAt = this.frame;
    h.level = s.lv ?? h.level;
    h.bed = s.b === 0 ? 0 : null;
    h.rest = h.bed !== null ? Math.min(1, Math.max(0, Number(s.r) || 0)) : 0;
    h.booth = typeof s.w === 'number' && s.w >= 0 && s.w <= ROOM_WASH ? s.w : null;
    h.room = typeof s.o === 'string' && s.o ? s.o.slice(0, 64) : null;
    h.warding = s.g === 1;
    this.applyDecoy(id, h, s);
    this.applyFold(h, s);
    this.applySky(h, s);
    this.applyHold(h, s);
    this.applyMirage(id, h, s);
    h.target = { x: s.x, z: s.z, y: s.y, fx: s.fx, fz: s.fz };
    if (first) placeAt(f, h.target);
    if (this.frame < h.hitLock) return;
    syncPose(f, s);
    f.maxHp = s.mh;
    f.hp = s.hp;
  }

  /** (계산 담당) 보낼 몬스터 장면 */
  netMonsters(): DimMonster[] {
    return this.monsters.map((m) => {
      const f = m.fighter;
      return {
        i: m.id, t: m.type.id, sp: m.spawnIndex, x: q(f.x), z: q(f.z), y: q(f.y), fx: q(f.fx), fz: q(f.fz),
        s: f.state, f: f.frame, m: f.move?.id ?? null, hp: Math.round(f.hp), mh: f.maxHp, d: m.rewarded ? m.deadFrames : -1, a: m.aggro ? 1 : 0,
        ...(m.holdUntil > this.frame ? { hl: m.holdUntil - this.frame } : {}),
      };
    });
  }

  /** 계산 담당이 보낸 몬스터 장면을 그대로 따른다 */
  applyMonsters(list: DimMonster[]) {
    if (!Array.isArray(list)) return;
    this.gotScene = true;
    const seen = new Set<number>();
    for (const d of list.slice(0, 64)) {
      const type = MONSTERS[d?.t];
      const def = FIELD_SPAWNS[d?.sp];
      if (!type || !def || typeof d.i !== 'number') continue;
      seen.add(d.i);
      let m = this.monsters.find((x) => x.id === d.i);
      if (m && m.type !== type) {
        this.monsters = this.monsters.filter((x) => x !== m);
        m = undefined;
      }
      if (!m) {
        m = this.makeMonster(d.i, type, d.sp);
        placeAt(m.fighter, d);
        this.monsters.push(m);
      }
      m.net = { x: d.x, z: d.z, y: d.y, fx: d.fx, fz: d.fz };
      m.aggro = d.a === 1;
      m.holdUntil = typeof d.hl === 'number' && d.hl > 0 ? this.frame + Math.min(HOLD_FRAMES, d.hl) : Math.min(m.holdUntil, this.frame);
      if (d.d >= 0) {
        m.rewarded = true;
        m.deadFrames = Math.max(m.deadFrames, d.d);
      }
      if (this.frame >= m.hitLock || d.hp <= 0) {
        syncPose(m.fighter, d);
        m.fighter.maxHp = d.mh;
        m.fighter.hp = d.hp;
      }
      this.nextId = Math.max(this.nextId, d.i + 1);
    }
    const gone = this.monsters.filter((m) => !seen.has(m.id));
    if (gone.length) {
      this.monsters = this.monsters.filter((m) => seen.has(m.id));
      if (this.target && gone.includes(this.target)) this.target = null;
    }
    for (let i = 0; i < this.spawnTimers.length; i++) this.spawnTimers[i] = this.monsters.some((m) => m.spawnIndex === i) ? -1 : this.frame + MONSTER_RESPAWN_FRAMES;
  }

  /** (계산 담당) 같이 있는 사람이 몬스터를 때렸다 */
  receiveHunterHit(from: string, h: DimHit) {
    const hu = this.hunters.get(from);
    const mv = MOVES[h?.m];
    const m = this.monsters.find((x) => x.id === h?.mid);
    if (!hu || !mv || !m || m.fighter.hp <= 0 || !this.isHost) return;
    const att = poseAttacker(hu.fighter, h, mv);
    const out = applyHit({ att, def: m.fighter, mv, blocked: false, counter: !!h.counter, crit: !!h.crit || SERI_CRIT.has(mv.id) });
    this.combatEvents.push(out.event);
    if (SERI_CHARM.has(mv.id)) m.charmUntil = this.frame + CHARM_FRAMES;
    m.aggro = true;
    m.returning = false;
    m.hitters.add(from);
  }

  /** 계산 담당이 알려 준, 몬스터가 나를 때린 타격 */
  receiveStrike(h: DimHit) {
    const mv = MOVES[h?.m];
    const p = this.player;
    if (!mv || p.hp <= 0 || p.isInvulnerable() || this.isSkying) return;
    const m = this.monsters.find((x) => x.id === h.mid);
    const att = poseAttacker(m?.fighter ?? new Fighter(h.mid, 'monster', { canBlock: false }), h, mv);
    if (this.wards(p, att, this.isWarding)) {
      this.ward(att);
      this.hitstop = Math.max(this.hitstop, WARD_HITSTOP);
      return;
    }
    const stance = p.isAirborne() ? null : p.blockStance();
    const blocked = !mv.unblockable && ((stance === 'stand' && mv.level !== 'low') || (stance === 'crouch' && mv.level === 'low'));
    const out = applyHit({ att, def: p, mv, blocked, counter: !blocked && !!h.counter, crit: !blocked && !!h.crit });
    this.combatEvents.push(out.event);
    this.hitstop = Math.max(this.hitstop, fieldHitstop(out, p.hp));
    this.lastHurtFrame = this.frame;
  }

  /** 계산 담당이 알린 처치: 내가 때렸던 몬스터면 보상을 받는다 */
  receiveKill(k: DimKill) {
    const type = MONSTERS[k?.t];
    if (!type || !Array.isArray(k.who) || !k.who.includes(this.myId)) return;
    this.grantKill(type, k.x, k.z);
  }

  // ───────────────────────── 내부 ─────────────────────────

  private fresh(h: Hunter) {
    return this.frame - h.seenAt < HUNTER_FRESH;
  }

  private aliveHunters(): Fighter[] {
    const out: Fighter[] = [];
    if (this.player.hp > 0) out.push(this.player);
    for (const h of this.hunters.values()) if (this.fresh(h) && h.target && h.fighter.hp > 0) out.push(h.fighter);
    return out;
  }

  private stepHunters() {
    for (const h of this.hunters.values()) {
      const f = h.fighter;
      f.snapshot();
      f.frame++;
      if (h.target) follow(f, h.target);
    }
  }

  /** 계산 담당이 되었다: 받은 장면에서 이어서 계산한다 */
  private takeOver() {
    for (const m of this.monsters) {
      m.net = null;
      if (m.fighter.hp <= 0) m.rewarded = true;
    }
    const wait = this.gotScene ? MONSTER_RESPAWN_FRAMES : 0;
    for (let i = 0; i < this.spawnTimers.length; i++) this.spawnTimers[i] = this.monsters.some((m) => m.spawnIndex === i) ? -1 : this.frame + wait;
  }

  addLog(text: string) {
    this.log.push({ id: ++this.logId, text });
    if (this.log.length > 20) this.log.shift();
  }

  private distTo(f: Fighter) {
    return Math.hypot(f.x - this.player.x, f.z - this.player.z);
  }

  /**
   * 자동: 가까운 몬스터 (나를 공격 중인 몬스터 우선). 레벨에 맞는 사냥감을 고른다 —
   * 나보다 너무 약하면 경험치가 적으니 덜 노리고, 2 레벨 넘게 강하면 위험하니 피한다.
   * 수동: 8m 이내만
   */
  private updateTarget() {
    if (this.target && (this.target.fighter.hp <= 0 || !this.monsters.includes(this.target))) this.target = null;

    let best: Monster | null = null;
    let bestScore = Infinity;
    const here = mapAt(this.player.x, this.player.z);
    for (const m of this.monsters) {
      if (m.fighter.hp <= 0) continue;
      // 다른 맵(통로 너머) 몬스터는 노리지 않는다
      if (m.zone.map !== here) continue;
      const d = this.distTo(m.fighter);
      if (!this.auto && d > 8) continue;
      let score = d - (m.aggro ? 3 : 0);
      if (this.auto && !m.aggro) {
        const gap = this.level - m.type.level;
        if (gap > 3) score += (gap - 3) * 3;
        if (gap < -2) score += 100;
      }
      if (score < bestScore) {
        bestScore = score;
        best = m;
      }
    }

    if (!this.target) {
      this.target = best;
    } else if (best && best !== this.target) {
      const td = this.distTo(this.target.fighter);
      if ((td > 4 && bestScore < td - 2) || (!this.auto && td > 10)) this.target = best;
    }
  }

  /**
   * 서로 겹치지 않게 민다. 내가 움직임을 정하는 것(나 · 계산 담당이면 몬스터)만 밀리고,
   * 남이 정하는 것(다른 사람 · 받은 몬스터)은 그 자리에 둔다.
   */
  private separate(host: boolean) {
    const all: { f: Fighter; local: boolean }[] = [];
    if (this.player.state !== 'ko') all.push({ f: this.player, local: true });
    for (const m of this.monsters) if (m.fighter.state !== 'ko') all.push({ f: m.fighter, local: host });
    for (const h of this.hunters.values()) if (h.target && this.fresh(h) && h.fighter.state !== 'ko' && this.seesHunter(h)) all.push({ f: h.fighter, local: false });
    const min = FIGHTER_RADIUS * 2;
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const A = all[i];
        const B = all[j];
        if (!A.local && !B.local) continue;
        const a = A.f;
        const b = B.f;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const d = Math.hypot(dx, dz);
        if (d < min && d > 1e-6) {
          const push = A.local && B.local ? (min - d) / 2 : min - d;
          if (A.local) {
            a.x -= (dx / d) * push;
            a.z -= (dz / d) * push;
          }
          if (B.local) {
            b.x += (dx / d) * push;
            b.z += (dz / d) * push;
          }
        }
      }
    }
    for (const { f, local } of all) if (local) clampWalk(f, f !== this.player);
    this.passInnDoor();
    this.passPortal();
    // 0장이 끝나기 전엔 북문 앞에서 멈춘다
    if (this.gateLocked && this.player.z < VILLAGE.z0 + 0.7) {
      this.player.z = VILLAGE.z0 + 0.7;
      if (this.frame - this.gateWarned > 240) {
        this.gateWarned = this.frame;
        this.addLog('바위: "어딜. 문 밖은 아직 안 돼."');
      }
    }
    // NPC 와 겹치지 않게 (NPC 는 움직이지 않는다)
    if (this.player.state !== 'ko') {
      for (const n of this.npcs) {
        const dx = this.player.x - n.fighter.x;
        const dz = this.player.z - n.fighter.z;
        const d = Math.hypot(dx, dz);
        if (d < min && d > 1e-6) {
          this.player.x = n.fighter.x + (dx / d) * min;
          this.player.z = n.fighter.z + (dz / d) * min;
        }
      }
    }
  }

  private faceTargets(host: boolean) {
    const p = this.player;
    const t = this.target?.fighter;
    if (t && this.distTo(t) < FACE_RANGE) p.faceToward(t);
    if (!host) return;
    for (const m of this.monsters) {
      if (!m.aggro || m.holdUntil > this.frame) continue; // 홀려 멈춘 적은 돌아보지도 못한다
      const h = this.nearestHunter(m.fighter.x, m.fighter.z);
      if (h && Math.hypot(h.x - m.fighter.x, h.z - m.fighter.z) < FACE_RANGE) m.fighter.faceToward(h);
    }
  }

  private resolveHits(host: boolean) {
    const p = this.player;
    const hits: PendingHit[] = [];
    let stop = 0;
    for (const m of this.monsters) {
      // 공간을 비틀고 있을 땐 피하지 않고 흘린다
      if (!this.isWarding && !this.isSkying) autoDodge(p, m.fighter);
      for (const dc of this.decoys.values()) {
        if (!detectHit(m.fighter, dc.fighter)) continue;
        m.fighter.moveHits.push(dc.fighter);
        dc.hitFrame = this.frame;
        // 되비침: 환영을 친 몬스터가 거꾸로 움찔하고 홀린다 (몬스터 모습은 계산 담당이 정한다)
        if (dc.mirror && host && m.fighter.flinch(SCARE_FRAMES)) {
          this.charm(m);
          this.skillText({ x: m.fighter.x, y: 2.1, z: m.fighter.z, text: '되비침!', kind: 'exp' });
        }
      }
      // 내 공격은 너그럽게 (키보드 8방향 + 움직이는 몬스터라 딱 닿기 어렵다). 몬스터의 공격은 정확한 판정 그대로
      const h1 = detectHitLenient(p, m.fighter);
      if (h1) hits.push(h1);
      // 몬스터의 공격은 계산 담당만 판정한다 (맞은 사람에게 알린다)
      if (!host) continue;
      // 접힌 하늘을 쓰는 동안엔 맞지 않는다
      const h2 = this.isSkying ? null : detectHit(m.fighter, p);
      if (h2 && this.wards(p, m.fighter, this.isWarding)) {
        m.fighter.moveHits.push(p);
        this.ward(m.fighter);
        stop = WARD_HITSTOP;
      } else if (h2) hits.push(h2);
      for (const hu of this.hunters.values()) {
        if (!this.fresh(hu) || !hu.target || hu.fighter.hp <= 0 || hu.sky) continue;
        const hr = detectHit(m.fighter, hu.fighter);
        if (!hr) continue;
        const remaining = totalFrames(hr.mv) - m.fighter.frame + 1;
        if (this.wards(hu.fighter, m.fighter, hu.warding)) {
          // 흘리는 중인 사람: 여기선 맞은 모습을 만들지 않고 알리기만 한다 (흘렸는지는 그 사람 컴퓨터가 정한다)
          m.fighter.moveHits.push(hu.fighter);
        } else {
          hr.crit = this.critRoll() < m.fighter.critRate;
          const out = applyHit(hr);
          this.combatEvents.push(out.event);
          hu.hitLock = this.frame + HIT_LOCK;
        }
        this.strikeOut.push(this.packHit(hu.id, m.id, m.fighter, hr, remaining));
      }
    }

    for (const h of hits) {
      const remaining = totalFrames(h.mv) - h.att.frame + 1;
      // 모든 공격은 치명 확률만큼 치명타 · 서리의 연계 마무리와 서리가 읽어 준 적은 늘 치명타
      const mine = h.att === p && h.def !== p;
      if (!h.blocked) h.crit = (mine && (SERI_CRIT.has(h.mv.id) || this.isExposed(h.def))) || this.critRoll() < h.att.critRate;
      const power0 = p.power;
      if (mine && this.isReading) p.power = power0 * READ_POWER;
      const out = applyHit(h);
      this.combatEvents.push(out.event);
      stop = Math.max(stop, fieldHitstop(out, h.def.hp));
      if (h.def === p) {
        this.lastHurtFrame = this.frame;
      } else {
        const m = this.monsters.find((m) => m.fighter === h.def)!;
        if (SERI_CHARM.has(h.mv.id)) this.charm(m);
        m.aggro = true;
        m.returning = false;
        m.hitters.add(this.myId);
        if (!host) {
          m.hitLock = this.frame + HIT_LOCK;
          this.hitOut.push(this.packHit(this.hostId, m.id, p, h, remaining));
        }
      }
      p.power = power0;
    }
    if (stop) this.hitstop = Math.max(this.hitstop, stop);
  }

  private packHit(to: string, mid: number, att: Fighter, h: PendingHit, remaining: number): DimHit {
    return { to, mid, m: h.mv.id, counter: h.counter, crit: !!h.crit, cd: att.critDamage, pn: att.pierce, remaining, power: att.power, x: q(att.x), z: q(att.z), fx: q(att.fx), fz: q(att.fz) };
  }

  private updateDeaths(host: boolean) {
    for (const m of this.monsters) {
      const f = m.fighter;
      if (host && f.hp <= 0 && !m.rewarded) {
        m.rewarded = true;
        const who = [...m.hitters];
        if (who.includes(this.myId) || !this.netId) this.grantKill(m.type, f.x, f.z);
        if (this.netId && who.some((id) => id !== this.myId)) this.killOut.push({ mid: m.id, t: m.type.id, who, x: q(f.x), z: q(f.z) });
      }
      if (m.rewarded && f.state === 'ko') m.deadFrames++;
    }

    if (host) {
      const gone = this.monsters.filter((m) => m.deadFrames > CORPSE_FRAMES);
      for (const m of gone) this.spawnTimers[m.spawnIndex] = this.frame + MONSTER_RESPAWN_FRAMES;
      if (gone.length) this.monsters = this.monsters.filter((m) => !gone.includes(m));
    }

    const p = this.player;
    // 이야기 장면(1장 고블린 떼 등) 동안은 쓰러지지 않는다: 바닥 직전에서 버틴다
    if (this.storyShield && p.hp <= 0) {
      p.reset(p.x, p.z, p.fx, p.fz);
      p.hp = 1;
      this.playerDeadFrames = 0;
    }
    if (p.hp <= 0 && p.state === 'ko') {
      this.playerDeadFrames++;
      const next = this.nextAlive();
      if (next >= 0) {
        // 태그: Tab 을 누르지 않아도 살아 있는 다음 캐릭터가 저절로 나온다
        if (this.playerDeadFrames >= AUTO_TAG_FRAMES) {
          const down = this.activeMember.name;
          this.swapTo(next);
          this.addLog(`${down} 쓰러짐 — ${this.party[next].name}(으)로 교대`);
        }
      } else if (this.playerDeadFrames >= PLAYER_RESPAWN_FRAMES) {
        // 모두 쓰러졌다: 주인공으로 포탈 앞에서 깨어나고, 동료도 모두 일어난다
        this.playerDeadFrames = 0;
        this.session.deaths++;
        // 먼저 주인공으로 돌린 뒤 모두 일으킨다 (바꾸면서 쓰러진 체력을 다시 적지 않게)
        if (this.active !== 0) this.swapTo(0);
        for (const m of this.party) m.hp = m.maxHp;
        // 멀리(강변 갈대밭)서 쓰러졌으면 카메라를 바로 옮긴다
        if (Math.hypot(p.x - VILLAGE_SPAWN.x, p.z - VILLAGE_SPAWN.z) > 80) this.warpSerial++;
        p.reset(VILLAGE_SPAWN.x, VILLAGE_SPAWN.z, 0, -1);
        this.target = null;
        this.addLog(`${VILLAGE.name} 포탈 앞에서 다시 깨어났습니다`);
      }
    }
  }

  /** 몬스터를 잡을 때마다 (이야기 의뢰 세기용, 화면이 단다) */
  onKill: ((monsterId: string) => void) | null = null;
  /** 이야기 장면 중: 체력이 0 이 되어도 쓰러지지 않고 1 에서 버틴다 (빈사 연출) */
  storyShield = false;

  /**
   * 근이 처음 터진다 (1장 첫 발현): 둘레 몬스터를 크게 밀쳐 내고 빛 글자. 몬스터 계산을 맡은 사람만 실제로 민다
   * (같은 차원 사람들끼리 몬스터 자리가 어긋나지 않게)
   */
  /**
   * 공 Q 「한 걸음 너머」 (작은은빛소녀 주 근): 앞쪽 가까운 적(노리던 적 먼저) 바로 앞으로 거리를 접어 나타나 찬다.
   * 앞에 적이 없으면 보는 쪽으로 3m 접어 허공을 찬다 (짧은 회피로도 쓴다). 맞은 적에겐 서리가 홀림 표식을 붙인다.
   * 움직임은 내 컴퓨터가 정하고(다른 사람에겐 평소 모습 보내기로), 타격은 보통 기술처럼 판정 · 전달된다.
   * @returns 썼으면 true
   */
  foldKick(label: string): boolean {
    const p = this.player;
    if (p.hp <= 0 || !p.isActionable || this.sleep || this.shower) return false;
    // 서리 기술이 걸려 있으면 가장 최근 것과 이어진다: A 여우 사냥 · S 그림자 발 · D 끊어 차기
    let mv = MOVES.rootFoldKick;
    let prefer: Monster | null = null;
    let combo: string | null = null;
    for (const k of this.comboOrder()) {
      if (k === 'a' && this.foxHunt()) return true;
      if (k === 's' && this.startShadows()) {
        combo = '그림자 발!';
        break;
      }
      if (k === 'd') {
        prefer = this.windingTarget();
        if (prefer) {
          mv = MOVES.rootReadCut;
          combo = '끊어 차기!';
          break;
        }
      }
    }
    let best: Monster | null = prefer;
    let bestScore = Infinity;
    for (const m of prefer ? [] : this.monsters) {
      const f = m.fighter;
      if (f.hp <= 0 || m.rewarded) continue;
      const dx = f.x - p.x;
      const dz = f.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > FOLD_RANGE) continue;
      const front = d > 0.01 ? (dx * p.fx + dz * p.fz) / d : 1;
      const mine = m === this.target;
      if (!mine && front < 0.2) continue; // 등 뒤 적은 노리던 적일 때만
      const score = d - front * 1.5 - (mine ? 3 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = m;
      }
    }
    const x0 = p.x;
    const z0 = p.z;
    if (best) {
      const t = best.fighter;
      const d = Math.max(0.01, Math.hypot(t.x - p.x, t.z - p.z));
      const ux = (t.x - p.x) / d;
      const uz = (t.z - p.z) / d;
      const go = Math.max(0, d - FOLD_STOP);
      p.x += ux * go;
      p.z += uz * go;
      clampWalk(p);
      p.faceToward(t);
      this.target = best;
    } else {
      p.x += p.fx * 3;
      p.z += p.fz * 3;
      clampWalk(p);
    }
    this.setFold(x0, z0, best?.id ?? null);
    this.skillText({ x: p.x, y: 2.6, z: p.z, text: combo ?? label, kind: combo ? 'level' : 'exp' });
    p.queueMove(mv);
    return true;
  }

  /**
   * 공 W 「접힌 틈」 (작은은빛소녀): 0.6초 동안 앞쪽 공간을 비튼다. 그사이 앞 120° 에서 들어온 공격은 옆으로 흐르고,
   * 소녀는 옆으로 비켜서며, 서리가 있던 자리에 환영 소녀를 남겨 적이 그쪽을 치게 한다. 공격하거나 맞으면 풀린다.
   * @returns 썼으면 true
   */
  foldWard(label: string): boolean {
    const p = this.player;
    if (p.hp <= 0 || !p.isActionable || p.isAirborne() || this.sleep || this.shower) return false;
    this.wardUntil = this.frame + WARD_FRAMES;
    this.wardSlipped = false;
    // 서리 기술과 잇기: A 눈 맞춤 (흘린 적도 멈춰 세움) · S 되비침 (환영을 친 적이 움찔) · D 되받기 (등 뒤로 반격)
    this.wardCombo = this.comboOrder()[0] ?? null;
    let text = label;
    if (this.wardCombo === 's') {
      for (const dc of this.myMirages()) dc.mirror = true;
      text = '되비침!';
    }
    this.skillText({ x: p.x, y: 2.6, z: p.z, text, kind: this.wardCombo === 's' ? 'level' : 'exp' });
    return true;
  }

  /** 지금 공간을 비틀고 있나 */
  get isWarding(): boolean {
    const p = this.player;
    return this.frame < this.wardUntil && p.hp > 0 && (p.isActionable || p.state === 'sidestep');
  }

  /** def 가 흘리는 중이고 att 이 앞 120° 안에서 들어오나 */
  private wards(def: Fighter, att: Fighter, warding: boolean): boolean {
    if (!warding) return false;
    const dx = att.x - def.x;
    const dz = att.z - def.z;
    const d = Math.hypot(dx, dz);
    return d < 1e-4 || (dx * def.fx + dz * def.fz) / d >= WARD_FRONT;
  }

  /** 공격 하나를 흘렸다. 처음이면 옆으로 비켜서고, 있던 자리에 환영이 남는다 */
  private ward(att: Fighter) {
    const p = this.player;
    this.wardHitFrame = this.frame;
    if (!this.wardSlipped && this.wardCombo === 'd' && this.isReading && this.readCounter(att)) return;
    if (!this.wardSlipped && this.wardCombo === 'a') this.eyeLock(att);
    this.skillText({ x: p.x, y: 2.2, z: p.z, text: '흘림!', kind: 'exp' });
    if (this.wardSlipped) return;
    this.wardSlipped = true;
    const x0 = p.x;
    const z0 = p.z;
    this.setDecoy(SELF_DECOY, p, { x: x0, z: z0, fx: p.fx, fz: p.fz }, DECOY_FRAMES);
    // 공격이 온 쪽의 좌우 중, 실제로 비켜설 수 있고 다른 몬스터가 먼 쪽으로
    const d = Math.max(0.01, Math.hypot(att.x - x0, att.z - z0));
    const ux = (att.x - x0) / d;
    const uz = (att.z - z0) / d;
    let best = { x: x0, z: z0 };
    let bestScore = -Infinity;
    for (const s of [1, -1]) {
      p.x = x0 - uz * s * WARD_SLIP;
      p.z = z0 + ux * s * WARD_SLIP;
      clampWalk(p);
      let room = 4;
      for (const m of this.monsters) if (m.fighter.hp > 0) room = Math.min(room, Math.hypot(m.fighter.x - p.x, m.fighter.z - p.z));
      const score = Math.hypot(p.x - x0, p.z - z0) * 2 + room;
      if (score > bestScore) {
        bestScore = score;
        best = { x: p.x, z: p.z };
      }
    }
    p.x = best.x;
    p.z = best.z;
    const bx = att.x - p.x;
    const bz = att.z - p.z;
    const b = Math.hypot(bx, bz);
    if (b > 0.01) {
      p.fx = bx / b;
      p.fz = bz / b;
    }
    this.setFold(x0, z0, null);
    this.onWard?.();
  }

  private setFold(x0: number, z0: number, mid: number | null, scare = false) {
    const p = this.player;
    this.foldFx = { x0, z0, x1: p.x, z1: p.z, frame: this.frame, mid, scare, serial: ++this.foldSerial };
  }

  /**
   * 공 E 「건너뛰기」 (작은은빛소녀): 누르고 있는 방향(안 누르면 보는 쪽)으로 최대 6m 순간이동한다. 몬스터는 지나치지만
   * 벽 · 건물 · 닫힌 문 앞에선 멈춘다. 도착한 자리 둘레의 몬스터는 서리가 꼬리를 휘둘러 움찔하게 한다.
   * @returns 썼으면 true (막혀서 거의 못 움직이면 false)
   */
  foldHop(label: string): boolean {
    const p = this.player;
    const stepping = p.state === 'dash' || p.state === 'backdash' || p.state === 'sidestep';
    if (p.hp <= 0 || !(p.isActionable || stepping) || p.isAirborne() || this.sleep || this.shower) return false;
    // 서리 기술과 잇기: A 꼬리 잡기 · S 자리 바꾸기 · D 비켜 읽기
    let wide = false;
    for (const k of this.comboOrder()) {
      if (k === 'a' && this.tailGrab()) return true;
      if (k === 's' && this.swapMirage()) return true;
      if (k === 'd') {
        wide = true;
        break;
      }
    }
    const dir = this.moveDir ?? { x: p.fx, z: p.fz };
    const len = Math.hypot(dir.x, dir.z) || 1;
    const ux = dir.x / len;
    const uz = dir.z / len;
    const x0 = p.x;
    const z0 = p.z;
    // 조금씩 나아가며 막히는 데서 멈춘다 (한 번에 옮기면 얇은 벽을 넘을 수 있다)
    const at = { x: x0, z: z0 };
    for (let d = 0; d < HOP_RANGE - 1e-6; d += HOP_STEP) {
      const next = { x: at.x + ux * HOP_STEP, z: at.z + uz * HOP_STEP };
      clampWalk(next);
      if (this.gateLocked && next.z < VILLAGE.z0 + 0.7) break;
      if ((next.x - at.x) * ux + (next.z - at.z) * uz < HOP_STEP * 0.3) break;
      at.x = next.x;
      at.z = next.z;
    }
    if (Math.hypot(at.x - x0, at.z - z0) < 0.5) {
      this.addLog('앞이 막혀 건너뛸 수 없어요');
      return false;
    }
    p.x = at.x;
    p.z = at.z;
    p.fx = ux;
    p.fz = uz;
    this.setFold(x0, z0, null, true);
    if (wide && this.foldFx) this.foldFx.wide = true;
    this.skillText({ x: p.x, y: 2.6, z: p.z, text: wide ? '비켜 읽기!' : label, kind: wide ? 'level' : 'exp' });
    this.scare(p.x, p.z, true);
    if (wide) this.readScare(x0, z0, true);
    return true;
  }

  /** 서리의 꼬리: 둘레 몬스터가 움찔한다. 계산 담당이 아니면 내 화면에만 먼저 보여 주고, 진짜 움찔은 계산 담당이 정한다 */
  private scare(x: number, z: number, mine: boolean) {
    for (const m of this.monsters) {
      const f = m.fighter;
      if (Math.hypot(f.x - x, f.z - z) > SCARE_RADIUS || !f.flinch(SCARE_FRAMES)) continue;
      if (!this.isHost) m.hitLock = this.frame + HIT_LOCK;
      if (mine) this.skillText({ x: f.x, y: 2.1, z: f.z, text: '움찔!', kind: 'exp' });
    }
  }

  /**
   * 공 R 「접힌 하늘」 (작은은빛소녀 궁극기): 둘레 SKY_RADIUS 안의 적을 앞쪽 한 점으로 끌어모은 뒤, 별 모양으로 순간이동하며
   * 다섯 번 찬다. 끌어모으기는 몬스터 계산 담당이 하고 (내가 아니면 내 모습에 실어 보낸다), 발차기는 보통 기술처럼 판정 · 전달된다.
   * @returns 썼으면 true (둘레에 적이 없으면 false — 궁극기를 헛되이 쓰지 않게)
   */
  foldSky(label: string): boolean {
    const p = this.player;
    if (p.hp <= 0 || !p.isActionable || p.isAirborne() || this.sleep || this.shower || this.isSkying) return false;
    const center = { x: p.x + p.fx * SKY_AHEAD, z: p.z + p.fz * SKY_AHEAD };
    clampWalk(center);
    const ids = this.skyTargets(p.x, p.z);
    if (!ids.size) {
      this.addLog('둘레에 끌어모을 적이 없어요');
      return false;
    }
    this.skyIds = ids;
    this.skyFx = { serial: ++this.skySerial, cx: center.x, cz: center.z, frame: this.frame };
    this.skillText({ x: p.x, y: 2.8, z: p.z, text: label, kind: 'exp' });
    // 끌려오는 동안 몬스터는 하던 공격을 멈춘다
    for (const m of this.monsters) if (ids.has(m.id)) m.fighter.flinch(SKY_PULL_FRAMES + 6);
    return true;
  }

  /** 지금 접힌 하늘을 쓰는 중인가 (그동안 맞지 않는다) */
  get isSkying(): boolean {
    return !!this.skyFx && this.player.hp > 0;
  }

  /** (x, z) 둘레 SKY_RADIUS 안의 살아 있는 몬스터 */
  private skyTargets(x: number, z: number): Set<number> {
    const ids = new Set<number>();
    for (const m of this.monsters) {
      const f = m.fighter;
      if (f.hp > 0 && !m.rewarded && Math.hypot(f.x - x, f.z - z) <= SKY_RADIUS) ids.add(m.id);
    }
    return ids;
  }

  /** 몬스터들을 모으는 점 둘레 원으로 끌어당긴다 (남은 끌기 시간에 맞춰 나눠서, 끝나면 딱 닿게) */
  private pullToward(fx: SkyFx, ids: Set<number>, age: number, hold = false) {
    const left = SKY_PULL_FRAMES - age;
    // 다 모은 뒤엔 (hold) 접힌 공간이 붙잡아 둔다: 맞고 밀려나도 원으로 되끌려 온다
    if (left <= 0 && !hold) return;
    const list = this.monsters.filter((m) => ids.has(m.id) && m.fighter.hp > 0);
    list.forEach((m, i) => {
      const f = m.fighter;
      let dx = f.x - fx.cx;
      let dz = f.z - fx.cz;
      let d = Math.hypot(dx, dz);
      // 한가운데 있던 적은 순서대로 둘레에 나눠 세운다
      if (d < 0.05) {
        const a = (i / list.length) * Math.PI * 2;
        dx = Math.cos(a);
        dz = Math.sin(a);
        d = 1;
      }
      const want = { x: fx.cx + (dx / d) * SKY_RING, z: fx.cz + (dz / d) * SKY_RING };
      const k = left > 0 ? 1 / left : 0.3;
      f.x += (want.x - f.x) * k;
      f.z += (want.z - f.z) * k;
      clampWalk(f);
      if (m.net) {
        m.net.x = f.x;
        m.net.z = f.z;
      }
      // 끌려오며 가운데(소녀가 찰 자리)를 본다
      const bx = fx.cx - f.x;
      const bz = fx.cz - f.z;
      const b = Math.hypot(bx, bz);
      if (b > 0.01) {
        f.fx = bx / b;
        f.fz = bz / b;
      }
    });
  }

  /** 접힌 하늘 진행: 끌어모으기 → 다섯 번 발차기. 계산 담당은 같은 차원 사람이 쓴 것도 끌어모은다 */
  private stepSky() {
    for (const pull of this.skyPulls) this.pullToward(pull.fx, pull.ids, this.frame - pull.fx.frame);
    this.skyPulls = this.skyPulls.filter((x) => this.frame - x.fx.frame < SKY_PULL_FRAMES);
    for (const h of this.hunters.values()) if (h.sky && this.frame - h.sky.frame >= SKY_TOTAL) h.sky = null;

    const sk = this.skyFx;
    if (!sk) return;
    const p = this.player;
    const age = this.frame - sk.frame;
    if (p.hp <= 0 || age >= SKY_TOTAL) {
      this.skyFx = null;
      return;
    }
    // 끌어모으기는 계산 담당이 진짜로 한다. 아니면 내 화면에서 먼저 끌어 보여 주고, 진짜 자리는 계산 담당이 보낸다
    this.pullToward(sk, this.skyIds, age, true);
    const k = age - SKY_PULL_FRAMES;
    const kick = k >= 0 && k % SKY_GAP === 0 && k / SKY_GAP < SKY_KICKS;
    // 타격 멈칫 중이거나 앞 발이 아직 안 끝났으면 시계를 멈춘다 (다음 발이 앞 발을 덮지 않게)
    if (this.hitstop > 0 || (kick && !p.isActionable)) {
      sk.frame++;
      return;
    }
    if (!kick) return;
    const i = k / SKY_GAP;
    // 별을 그리듯 144° 씩 돌며 둘레에서 나타나 가운데로 찬다. 첫 발은 소녀가 있던 쪽에서
    const a0 = Math.atan2(p.z - sk.cz, p.x - sk.cx);
    const a = i === 0 ? a0 : a0 + i * ((Math.PI * 4) / 5);
    const x0 = p.x;
    const z0 = p.z;
    p.x = sk.cx + Math.cos(a) * SKY_STAND;
    p.z = sk.cz + Math.sin(a) * SKY_STAND;
    clampWalk(p);
    const bx = sk.cx - p.x;
    const bz = sk.cz - p.z;
    const b = Math.hypot(bx, bz);
    if (b > 0.01) {
      p.fx = bx / b;
      p.fz = bz / b;
    }
    let mid: number | null = null;
    let best = Infinity;
    for (const m of this.monsters) {
      if (!this.skyIds.has(m.id) || m.fighter.hp <= 0) continue;
      const d = Math.hypot(m.fighter.x - p.x, m.fighter.z - p.z);
      if (d < best) {
        best = d;
        mid = m.id;
      }
    }
    if (mid !== null) this.target = this.monsters.find((m) => m.id === mid) ?? this.target;
    this.setFold(x0, z0, mid);
    p.queueMove(i === SKY_KICKS - 1 ? MOVES.rootSkyFinish : MOVES.rootSkyKick);
  }

  // ───────────────────── 심 (서리) A S D · 연계 ─────────────────────

  /**
   * 심 A 「홀림」 (작은은빛소녀의 서리): 앞쪽 HOLD_RANGE 안 적 하나(노리던 적 우선)를 2초 동안 멈춰 세운다.
   * 멈춘 동안 Q 를 쓰면 연계 「여우 사냥」 — 그 적 등 뒤로 거리를 접어 치명타 발차기.
   * 진짜로 멈춰 세우는 건 몬스터 계산 담당이 한다 (내가 아니면 내 모습의 `h` 로 알린다).
   * @returns 썼으면 true (홀릴 적이 없으면 false)
   */
  seoriHold(label: string): boolean {
    const p = this.player;
    if (p.hp <= 0 || this.sleep || this.shower) return false;
    const via = this.subCombo('a');
    if (via === 's' && this.mirageGaze()) return true;
    if (via === 'd' && this.foreHold()) return true;
    let best: Monster | null = null;
    let bestScore = Infinity;
    for (const m of this.monsters) {
      const f = m.fighter;
      if (f.hp <= 0 || m.rewarded) continue;
      const dx = f.x - p.x;
      const dz = f.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > HOLD_RANGE) continue;
      const front = d > 0.01 ? (dx * p.fx + dz * p.fz) / d : 1;
      const mine = m === this.target;
      if (!mine && front < 0) continue;
      const score = d - front * 2 - (mine ? 4 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = m;
      }
    }
    if (!best) {
      this.addLog('앞에 홀릴 적이 없어요');
      return false;
    }
    this.holdBy(best);
    this.target = best;
    this.skillText({ x: p.x, y: 2.6, z: p.z, text: label, kind: 'exp' });
    return true;
  }

  /** 내가 홀렸다: 멈춰 세우고 (계산 담당이 아니면 내 화면에 먼저 보이고) 같은 차원에 알린다 */
  private holdBy(m: Monster, left = HOLD_FRAMES) {
    this.hold(m, left);
    if (!this.isHost) m.hitLock = this.frame + HIT_LOCK;
    // 같은 차원엔 "홀린 지 몇 프레임" 으로 알린다 — 길게 멈춘 홀림은 그만큼 미래에 건 셈 (음수)
    this.holdFx = { serial: ++this.holdSerial, mid: m.id, frame: this.frame + (left - HOLD_FRAMES) };
  }

  /** 지금 쓰려는 서리 기술(self)에 이어질 다른 서리 기술 — 가장 최근 것 */
  private subCombo(self: SubKey): SubKey | null {
    return this.comboOrder().find((k) => k !== self) ?? null;
  }

  /** 가까운 멈춘 적 (SWAP_RANGE 안) */
  private nearestHeld(): Monster | null {
    const p = this.player;
    let best: Monster | null = null;
    let bd = SWAP_RANGE;
    for (const m of this.monsters) {
      if (!this.isHeld(m)) continue;
      const d = Math.hypot(m.fighter.x - p.x, m.fighter.z - p.z) - (m.id === this.holdFx?.mid ? 1 : 0);
      if (d < bd) {
        bd = d;
        best = m;
      }
    }
    return best;
  }

  /** 부 근 연계 「환영 눈길」 (S → A): 환영을 노리던 적을 홀린다 — 앞뒤 상관없이 환영에 가장 가까운 적 */
  private mirageGaze(): boolean {
    const mir = this.myMirages();
    let best: Monster | null = null;
    let bd = GAZE_RANGE;
    for (const m of this.monsters) {
      const f = m.fighter;
      if (f.hp <= 0 || m.rewarded || this.isHeld(m)) continue;
      for (const dc of mir) {
        const d = Math.hypot(f.x - dc.fighter.x, f.z - dc.fighter.z);
        if (d < bd) {
          bd = d;
          best = m;
        }
      }
    }
    if (!best) return false;
    this.holdBy(best);
    this.target = best;
    this.skillText({ x: best.fighter.x, y: 2.4, z: best.fighter.z, text: '환영 눈길!', kind: 'level' });
    return true;
  }

  /** 부 근 연계 「앞질러 홀림」 (D → A): 읽힌 적 중 치려던 적을 (앞뒤 상관없이) 먼저 홀려 3초 멈춘다 */
  private foreHold(): boolean {
    const p = this.player;
    let best: Monster | null = null;
    let bd = Infinity;
    for (const m of this.monsters) {
      if (!this.isRead(m) || m.fighter.state !== 'attack') continue;
      const d = Math.hypot(m.fighter.x - p.x, m.fighter.z - p.z);
      if (d < bd) {
        bd = d;
        best = m;
      }
    }
    if (!best) return false;
    this.holdBy(best, HOLD_LONG);
    this.target = best;
    this.skillText({ x: best.fighter.x, y: 2.4, z: best.fighter.z, text: '앞질러 홀림!', kind: 'level' });
    return true;
  }

  /** 지금 걸려 있는 서리 기술 — 가장 최근에 쓴 것부터 (연계는 이 순서로 고른다) */
  comboOrder(): SubKey[] {
    const p = this.player;
    const list: { k: SubKey; at: number }[] = [];
    if (this.monsters.some((m) => this.isHeld(m) && Math.hypot(m.fighter.x - p.x, m.fighter.z - p.z) <= SWAP_RANGE)) list.push({ k: 'a', at: this.holdFx?.frame ?? -1 });
    if (this.myMirages().length) list.push({ k: 's', at: this.mirageFx?.frame ?? -1 });
    if (this.isReading) list.push({ k: 'd', at: this.readUntil - READ_FRAMES });
    return list.sort((a, b) => b.at - a.at).map((x) => x.k);
  }

  /** 연계 「끊어 차기」 (D → Q) 대상: 읽힌 적 중 지금 치려고 준비하거나 치는 중인 가장 가까운 적 */
  private windingTarget(): Monster | null {
    const p = this.player;
    let best: Monster | null = null;
    let bd = FOLD_RANGE + 1;
    for (const m of this.monsters) {
      const f = m.fighter;
      const mv = f.move;
      if (!this.isRead(m) || f.state !== 'attack' || !mv || f.frame > mv.startup + mv.active) continue;
      const d = Math.hypot(f.x - p.x, f.z - p.z);
      if (d < bd) {
        bd = d;
        best = m;
      }
    }
    return best;
  }

  /** 연계 「그림자 발」 (S → Q): 환영마다 가까운 적을 하나씩 골라, 소녀 발차기와 함께 접혀 들어가 찬다. 찬 환영은 사라진다 */
  private startShadows(): boolean {
    const taken = new Set<number>();
    const plan: { key: string; mid: number; due: number }[] = [];
    for (let i = 0; i < MIRAGE_COUNT; i++) {
      const key = mirageKey(SELF_DECOY, i);
      const dc = this.decoys.get(key);
      if (!dc) continue;
      let best: Monster | null = null;
      let bd = SHADOW_RANGE;
      for (const m of this.monsters) {
        if (m.fighter.hp <= 0 || m.rewarded) continue;
        const d = Math.hypot(m.fighter.x - dc.fighter.x, m.fighter.z - dc.fighter.z) + (taken.has(m.id) ? 2 : 0);
        if (d < bd) {
          bd = d;
          best = m;
        }
      }
      if (!best) continue;
      taken.add(best.id);
      plan.push({ key, mid: best.id, due: this.frame + SHADOW_DELAY });
    }
    if (!plan.length) return false;
    this.shadowKicks.push(...plan);
    return true;
  }

  private stepShadows() {
    if (!this.shadowKicks.length) return;
    const p = this.player;
    const host = this.isHost;
    const left: typeof this.shadowKicks = [];
    for (const sk of this.shadowKicks) {
      if (sk.due > this.frame) {
        left.push(sk);
        continue;
      }
      const dc = this.decoys.get(sk.key);
      const m = this.monsters.find((x) => x.id === sk.mid);
      if (!dc || !m || m.fighter.hp <= 0 || p.hp <= 0) continue;
      const t = m.fighter;
      const f = dc.fighter;
      // 환영이 그 적 앞으로 접혀 들어가 찬다 (차고 나면 곧 흩어진다)
      const d = Math.max(0.01, Math.hypot(t.x - f.x, t.z - f.z));
      const ux = (t.x - f.x) / d;
      const uz = (t.z - f.z) / d;
      const go = Math.max(0, d - FOLD_STOP);
      const at = { x: f.x + ux * go, z: f.z + uz * go };
      clampWalk(at);
      // 나타나자마자 또렷하게 (번지듯 나타나는 6프레임은 건너뛴다) · 차고 나서 0.75초 동안 흩어진다
      const g = this.setDecoy(sk.key, p, { x: at.x, z: at.z, fx: ux, fz: uz }, SHADOW_LINGER);
      g.born = this.frame - 6;
      g.hitFrame = this.frame;
      const mv = MOVES.rootShadowKick;
      g.fighter.frame = mv.startup;
      g.fighter.power = p.power * (this.isReading ? READ_POWER : 1);
      setHunt(g.fighter, p);
      const h: PendingHit = { att: g.fighter, def: t, mv, blocked: false, counter: false, crit: this.critRoll() < p.critRate };
      const remaining = totalFrames(mv) - g.fighter.frame + 1;
      const out = applyHit(h);
      this.combatEvents.push(out.event);
      this.charm(m);
      m.aggro = true;
      m.returning = false;
      m.hitters.add(this.myId);
      if (!host) {
        m.hitLock = this.frame + HIT_LOCK;
        this.hitOut.push(this.packHit(this.hostId, m.id, g.fighter, h, remaining));
      }
    }
    this.shadowKicks = left;
  }

  /** 연계 「눈 맞춤」 (A → W): 처음 흘린 공격의 주인도 서리가 노려봐 멈춰 세운다 */
  private eyeLock(att: Fighter) {
    let best: Monster | null = null;
    let bd = 1.5;
    for (const m of this.monsters) {
      if (m.fighter.hp <= 0 || m.rewarded) continue;
      const d = Math.hypot(m.fighter.x - att.x, m.fighter.z - att.z);
      if (d < bd) {
        bd = d;
        best = m;
      }
    }
    if (!best) return;
    this.holdBy(best);
    this.skillText({ x: best.fighter.x, y: 2.4, z: best.fighter.z, text: '눈 맞춤!', kind: 'level' });
  }

  /** 연계 「꼬리 잡기」 (A → E): 멈춘 적 바로 옆으로 건너가 둘레를 꼬리로 겁주고, 그 적은 다시 2초 멈춘다 */
  private tailGrab(): boolean {
    const p = this.player;
    let best: Monster | null = null;
    let bd = SWAP_RANGE;
    for (const m of this.monsters) {
      if (!this.isHeld(m)) continue;
      const d = Math.hypot(m.fighter.x - p.x, m.fighter.z - p.z) - (m.id === this.holdFx?.mid ? 1 : 0);
      if (d < bd) {
        bd = d;
        best = m;
      }
    }
    if (!best) return false;
    const t = best.fighter;
    const x0 = p.x;
    const z0 = p.z;
    const d = Math.max(0.01, Math.hypot(t.x - x0, t.z - z0));
    const ux = (t.x - x0) / d;
    const uz = (t.z - z0) / d;
    // 다가가는 길의 옆 (등 뒤는 여우 사냥 자리로 비워 둔다)
    const at = { x: t.x - ux * 0.3 - uz * GRAB_SIDE, z: t.z - uz * 0.3 + ux * GRAB_SIDE };
    clampWalk(at);
    if (Math.hypot(at.x - x0, at.z - z0) < 0.5) return false;
    p.x = at.x;
    p.z = at.z;
    p.faceToward(t);
    this.target = best;
    this.setFold(x0, z0, best.id, true);
    this.skillText({ x: p.x, y: 2.6, z: p.z, text: '꼬리 잡기!', kind: 'level' });
    this.scare(p.x, p.z, true);
    this.holdBy(best);
    return true;
  }

  /** 연계 「비켜 읽기」 (D → E): 떠난 자리 둘레(읽기 범위)에서 치려던 몬스터가 모두 헛손질하고 움찔한다 */
  private readScare(x: number, z: number, mine: boolean) {
    for (const m of this.monsters) {
      const f = m.fighter;
      if (f.hp <= 0 || f.state !== 'attack' || Math.hypot(f.x - x, f.z - z) > READ_RADIUS || !f.flinch(SCARE_FRAMES)) continue;
      if (!this.isHost) m.hitLock = this.frame + HIT_LOCK;
      if (mine) this.skillText({ x: f.x, y: 2.1, z: f.z, text: '빗나감!', kind: 'exp' });
    }
  }

  /** 적을 멈춰 세운다 (하던 공격도 끊긴다) + 홀림 표식 */
  private hold(m: Monster, left: number) {
    m.holdUntil = Math.max(m.holdUntil, this.frame + left);
    m.fighter.flinch(left);
    this.charm(m);
  }

  /** 서리에게 홀려 멈춰 선 적인가 */
  isHeld(m: Monster): boolean {
    return m.holdUntil > this.frame && m.fighter.hp > 0 && !m.rewarded;
  }

  /** 연계 「여우 사냥」 (A → Q): 멈춘 적이 닿는 거리에 있으면 그 등 뒤로 거리를 접어 치명타 발차기 */
  private foxHunt(): boolean {
    const p = this.player;
    let best: Monster | null = null;
    let bd = HOLD_RANGE;
    for (const m of this.monsters) {
      if (!this.isHeld(m)) continue;
      const d = Math.hypot(m.fighter.x - p.x, m.fighter.z - p.z) - (m.id === this.holdFx?.mid ? 1 : 0);
      if (d < bd) {
        bd = d;
        best = m;
      }
    }
    if (!best) return false;
    const t = best.fighter;
    const x0 = p.x;
    const z0 = p.z;
    // 적이 보는 쪽의 반대 (등 뒤). 등 뒤가 막혀 있으면 그 앞에라도 선다
    p.x = t.x - t.fx * FOLD_STOP;
    p.z = t.z - t.fz * FOLD_STOP;
    clampWalk(p);
    if (Math.hypot(p.x - t.x, p.z - t.z) < 0.5) {
      const d = Math.max(0.01, Math.hypot(t.x - x0, t.z - z0));
      p.x = t.x - ((t.x - x0) / d) * FOLD_STOP;
      p.z = t.z - ((t.z - z0) / d) * FOLD_STOP;
      clampWalk(p);
    }
    p.faceToward(t);
    this.target = best;
    this.setFold(x0, z0, best.id);
    this.skillText({ x: p.x, y: 2.6, z: p.z, text: '여우 사냥!', kind: 'level' });
    p.queueMove(MOVES.rootFoxHunt);
    return true;
  }

  /**
   * 심 S 「환영」: 소녀 둘레(보는 쪽 ±60° · 뒤)에 환영 셋을 4초 동안 흩뿌린다. 몬스터는 가까운 환영부터 친다.
   * 환영이 있는 동안 E 를 쓰면 연계 「자리 바꾸기」 — 순간이동 대신 환영 하나와 자리를 바꾼다.
   */
  seoriMirage(label: string): boolean {
    const p = this.player;
    if (p.hp <= 0 || this.sleep || this.shower) return false;
    const via = this.subCombo('s');
    const spots = via === 'a' ? this.fenceSpots() : via === 'd' ? this.baitSpots() : null;
    const a0 = Math.atan2(p.fx, p.fz);
    for (let i = 0; i < MIRAGE_COUNT; i++) {
      const a = a0 + Math.PI / 3 + (i * Math.PI * 2) / MIRAGE_COUNT;
      const at = spots?.[i] ?? { x: p.x + Math.sin(a) * MIRAGE_RADIUS, z: p.z + Math.cos(a) * MIRAGE_RADIUS, fx: p.fx, fz: p.fz };
      clampWalk(at);
      this.decoys.delete(mirageKey(SELF_DECOY, i));
      this.setDecoy(mirageKey(SELF_DECOY, i), p, at, MIRAGE_FRAMES);
    }
    this.mirageFx = { serial: ++this.mirageSerial, frame: this.frame };
    const text = !spots ? label : via === 'a' ? '여우 울타리!' : '미끼 놓기!';
    this.skillText({ x: p.x, y: 2.6, z: p.z, text, kind: spots ? 'level' : 'exp' });
    return true;
  }

  /** 부 근 연계 「여우 울타리」 (A → S): 멈춘 적 둘레에 환영 셋을 둘러 세운다 — 둘레 몬스터가 그쪽으로 몰린다 */
  private fenceSpots(): { x: number; z: number; fx: number; fz: number }[] | null {
    const m = this.nearestHeld();
    if (!m) return null;
    const t = m.fighter;
    const p = this.player;
    const a0 = Math.atan2(p.x - t.x, p.z - t.z);
    const out: { x: number; z: number; fx: number; fz: number }[] = [];
    for (let i = 0; i < MIRAGE_COUNT; i++) {
      const a = a0 + Math.PI / MIRAGE_COUNT + (i * Math.PI * 2) / MIRAGE_COUNT;
      const sx = Math.sin(a);
      const sz = Math.cos(a);
      out.push({ x: t.x + sx * FENCE_RADIUS, z: t.z + sz * FENCE_RADIUS, fx: -sx, fz: -sz });
    }
    return out;
  }

  /** 부 근 연계 「미끼 놓기」 (D → S): 읽힌 적(치려던 적 먼저) 바로 앞에 환영을 하나씩 놓아 대신 맞게 한다. 모자란 자리는 소녀 둘레 */
  private baitSpots(): ({ x: number; z: number; fx: number; fz: number } | null)[] | null {
    const p = this.player;
    const read = this.monsters
      .filter((m) => this.isRead(m))
      .map((m) => ({ m, d: Math.hypot(m.fighter.x - p.x, m.fighter.z - p.z) - (m.fighter.state === 'attack' ? 100 : 0) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, MIRAGE_COUNT);
    if (!read.length) return null;
    const out: ({ x: number; z: number; fx: number; fz: number } | null)[] = read.map(({ m }) => {
      const f = m.fighter;
      return { x: f.x + f.fx * BAIT_AHEAD, z: f.z + f.fz * BAIT_AHEAD, fx: -f.fx, fz: -f.fz };
    });
    while (out.length < MIRAGE_COUNT) out.push(null);
    return out;
  }

  /** 지금 서 있는 내 환영들 (번호 순) */
  myMirages(): Decoy[] {
    const out: Decoy[] = [];
    for (let i = 0; i < MIRAGE_COUNT; i++) {
      const dc = this.decoys.get(mirageKey(SELF_DECOY, i));
      if (dc) out.push(dc);
    }
    return out;
  }

  /** 연계 「자리 바꾸기」 (S → E): 누른 쪽(안 누르면 몬스터에게서 가장 먼) 환영과 자리를 바꾼다. 빈 자리엔 환영이 남는다 */
  private swapMirage(): boolean {
    const p = this.player;
    const dir = this.moveDir;
    let best: { key: string; dc: Decoy } | null = null;
    let bestScore = -Infinity;
    for (let i = 0; i < MIRAGE_COUNT; i++) {
      const key = mirageKey(SELF_DECOY, i);
      const dc = this.decoys.get(key);
      if (!dc) continue;
      const f = dc.fighter;
      const dx = f.x - p.x;
      const dz = f.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > SWAP_RANGE || d < 0.3) continue;
      let score: number;
      if (dir) {
        const len = Math.hypot(dir.x, dir.z) || 1;
        const along = (dx * dir.x + dz * dir.z) / (d * len);
        if (along < 0.3) continue;
        score = along;
      } else {
        score = 8;
        for (const m of this.monsters) if (m.fighter.hp > 0) score = Math.min(score, Math.hypot(m.fighter.x - f.x, m.fighter.z - f.z));
      }
      if (score > bestScore) {
        bestScore = score;
        best = { key, dc };
      }
    }
    if (!best) return false;
    const x0 = p.x;
    const z0 = p.z;
    const left = best.dc.until - this.frame;
    p.x = best.dc.fighter.x;
    p.z = best.dc.fighter.z;
    this.setDecoy(best.key, p, { x: x0, z: z0, fx: p.fx, fz: p.fz }, left);
    this.setFold(x0, z0, null, true);
    this.skillText({ x: p.x, y: 2.6, z: p.z, text: '자리 바꾸기!', kind: 'level' });
    this.scare(p.x, p.z, true);
    return true;
  }

  /** 같은 차원 사람이 서리 홀림을 썼다: 계산 담당이면 그 몬스터를 멈춰 세운다 (같은 번호는 한 번만) */
  private applyHold(h: Hunter, s: DimState) {
    const k = s.h;
    if (!Array.isArray(k) || k.length < 3 || !k.every((n) => Number.isFinite(n)) || h.holdSerial === k[0]) return;
    h.holdSerial = k[0];
    const m = this.monsters.find((x) => x.id === k[1]);
    if (!m || !this.isHost || m.fighter.hp <= 0 || k[2] < HOLD_FRAMES - HOLD_LONG || k[2] >= HOLD_FRAMES) return;
    if (Math.hypot(m.fighter.x - s.x, m.fighter.z - s.z) > HOLD_RANGE + 3) return;
    this.hold(m, HOLD_FRAMES - k[2]);
  }

  /** 같은 차원 사람이 흩뿌린 환영 셋 (그 사람이 보낸 모습에 들어 있다) */
  private applyMirage(id: string, h: Hunter, s: DimState) {
    const n = s.n;
    const ok = Array.isArray(n) && (n.length === 3 + MIRAGE_COUNT * 2 || n.length === 4 + MIRAGE_COUNT * 2) && n.every((v) => Number.isFinite(v)) && n[0] > 0;
    const mirror = ok && n![3 + MIRAGE_COUNT * 2] === 1;
    for (let i = 0; i < MIRAGE_COUNT; i++) {
      const key = mirageKey(id, i);
      const x = ok ? n![3 + i * 2] : NaN;
      const z = ok ? n![4 + i * 2] : NaN;
      if (!ok || Math.hypot(x - s.x, z - s.z) > SWAP_RANGE + 10) this.decoys.delete(key);
      else this.setDecoy(key, h.fighter, { x, z, fx: n![1], fz: n![2] }, Math.min(MIRAGE_FRAMES, n![0])).mirror = mirror;
    }
  }

  /**
   * 심 D 「읽기」: 6초 동안 둘레 READ_RADIUS 적의 공격 준비를 미리 보이고(그리기), 약점을 짚어 소녀의 공격이 25% 세진다.
   * 읽는 동안 W 로 흘리면 연계 「되받기」 — 옆으로 비켜서는 대신 그 적 등 뒤로 넘어가 치명타 반격.
   * @returns 썼으면 true (둘레에 적이 없으면 false)
   */
  seoriRead(label: string): boolean {
    const p = this.player;
    if (p.hp <= 0 || this.sleep || this.shower) return false;
    const via = this.subCombo('d');
    const wide = via === 's';
    if (!this.monsters.some((m) => m.fighter.hp > 0 && !m.rewarded && this.inReadRange(m, wide))) {
      this.addLog('둘레에 읽을 적이 없어요');
      return false;
    }
    this.readUntil = this.frame + READ_FRAMES;
    this.readWide = wide;
    this.exposedId = null;
    let text = wide ? '여러 눈!' : label;
    // 「여러 눈」 (S → D): 환영들이 눈이 되어 둘레를 읽고, 환영은 처음부터 다시 4초 선다
    if (wide) for (const dc of this.myMirages()) dc.until = this.frame + MIRAGE_FRAMES;
    // 「속마음 읽기」 (A → D): 멈춘 적을 다시 처음부터 멈추고, 읽는 동안 그 적에게 넣는 공격은 모두 치명타
    const held = via === 'a' ? this.nearestHeld() : null;
    if (held) {
      this.holdBy(held);
      this.exposedId = held.id;
      text = '속마음 읽기!';
    }
    this.skillText({ x: p.x, y: 2.6, z: p.z, text, kind: via ? 'level' : 'exp' });
    return true;
  }

  /** 읽기가 닿는 거리인가 — 소녀 둘레, 「여러 눈」이면 환영 둘레도 */
  private inReadRange(m: Monster, wide: boolean): boolean {
    const p = this.player;
    const f = m.fighter;
    if (Math.hypot(f.x - p.x, f.z - p.z) <= READ_RADIUS) return true;
    return wide && this.myMirages().some((dc) => Math.hypot(f.x - dc.fighter.x, f.z - dc.fighter.z) <= MIRROR_READ);
  }

  /** 「속마음 읽기」로 속이 드러난 적인가 (소녀 공격이 치명타) */
  isExposed(def: Fighter): boolean {
    if (this.exposedId === null || !this.isReading) return false;
    const m = this.monsters.find((x) => x.id === this.exposedId);
    return !!m && m.fighter === def && m.fighter.hp > 0;
  }

  /** 서리가 둘레 적을 읽고 있나 */
  get isReading(): boolean {
    return this.frame < this.readUntil && this.player.hp > 0;
  }

  /** 읽기가 닿는 적인가 (그리기: 공격 준비 · 약점 표시) */
  isRead(m: Monster): boolean {
    return this.isReading && m.fighter.hp > 0 && !m.rewarded && this.inReadRange(m, this.readWide);
  }

  /** 연계 「되받기」 (D → W): 읽은 공격을 흘리고 그 적 등 뒤로 넘어가 반격한다 */
  private readCounter(att: Fighter): boolean {
    const p = this.player;
    let best: Monster | null = null;
    let bd = 1.5;
    for (const m of this.monsters) {
      if (m.fighter.hp <= 0) continue;
      const d = Math.hypot(m.fighter.x - att.x, m.fighter.z - att.z);
      if (d < bd) {
        bd = d;
        best = m;
      }
    }
    if (!best || !this.isRead(best)) return false;
    this.wardHitFrame = this.frame;
    this.wardSlipped = true;
    const x0 = p.x;
    const z0 = p.z;
    p.x = att.x - att.fx * FOLD_STOP;
    p.z = att.z - att.fz * FOLD_STOP;
    clampWalk(p);
    const dx = att.x - p.x;
    const dz = att.z - p.z;
    const d = Math.hypot(dx, dz);
    if (d > 0.01) {
      p.fx = dx / d;
      p.fz = dz / d;
    }
    this.target = best;
    this.setFold(x0, z0, best.id);
    this.skillText({ x: p.x, y: 2.6, z: p.z, text: '되받기!', kind: 'level' });
    p.queueMove(MOVES.rootReadCounter);
    this.onWard?.();
    return true;
  }

  /** 같은 차원 사람이 접힌 하늘을 썼다: 계산 담당이면 그 사람 둘레 몬스터를 끌어모은다 (같은 번호는 한 번만) */
  private applySky(h: Hunter, s: DimState) {
    const k = s.k;
    if (!Array.isArray(k) || k.length < 4 || !k.every((n) => Number.isFinite(n))) {
      h.sky = null;
      return;
    }
    if (h.sky?.serial === k[0]) return;
    if (Math.hypot(k[1] - s.x, k[2] - s.z) > SKY_AHEAD + 1 || k[3] < 0 || k[3] >= SKY_TOTAL) return;
    h.sky = { serial: k[0], cx: k[1], cz: k[2], frame: this.frame - k[3] };
    if (this.isHost && k[3] < SKY_PULL_FRAMES) {
      const ids = this.skyTargets(s.x, s.z);
      for (const m of this.monsters) if (ids.has(m.id)) m.fighter.flinch(SKY_PULL_FRAMES - k[3] + 6);
      this.skyPulls.push({ fx: h.sky, ids });
    }
  }

  /** 같은 차원 사람이 거리를 접었다 (잔상 · 계산 담당이면 겁주기까지). 같은 번호는 한 번만 */
  private applyFold(h: Hunter, s: DimState) {
    const e = s.e;
    if (!Array.isArray(e) || e.length < 6 || !e.every((n) => Number.isFinite(n)) || h.fold?.serial === e[0]) return;
    if (Math.hypot(e[3] - s.x, e[4] - s.z) > 12 || Math.hypot(e[3] - e[1], e[4] - e[2]) > Math.max(HOP_RANGE, SWAP_RANGE) + 1) return;
    h.fold = { serial: e[0], x0: e[1], z0: e[2], x1: e[3], z1: e[4], scare: e[5] >= 1, wide: e[5] === 2, mid: null, frame: this.frame };
    if (h.fold.scare && this.isHost) this.scare(e[3], e[4], false);
    if (h.fold.wide && this.isHost) this.readScare(e[1], e[2], false);
  }

  /** 환영을 세운다. 이미 있으면 자리와 남은 시간만 고친다 */
  private setDecoy(key: string, of: Fighter, at: { x: number; z: number; fx: number; fz: number }, left: number): Decoy {
    let dc = this.decoys.get(key);
    // 자리가 다르면 새로 남긴 환영
    if (!dc || Math.hypot(dc.fighter.x - at.x, dc.fighter.z - at.z) > 0.1) {
      const f = new Fighter(of.index, of.name, { canBlock: false, body: of.body ?? undefined });
      f.reset(at.x, at.z, at.fx, at.fz);
      f.snapshot();
      dc = { fighter: f, born: this.frame, until: 0, hitFrame: -Infinity };
      this.decoys.set(key, dc);
    }
    dc.until = this.frame + left;
    return dc;
  }

  private stepDecoys() {
    for (const [key, dc] of this.decoys) {
      if (this.frame >= dc.until) this.decoys.delete(key);
      else {
        dc.fighter.snapshot();
        dc.fighter.frame++;
      }
    }
  }

  /** 같은 차원 사람이 남긴 환영 (그 사람이 보낸 모습에 들어 있다) */
  private applyDecoy(id: string, h: Hunter, s: DimState) {
    const i = s.i;
    if (!Array.isArray(i) || i.length < 5 || !i.every((n) => Number.isFinite(n)) || i[4] <= 0 || Math.hypot(i[0] - s.x, i[1] - s.z) > 20) {
      this.decoys.delete(id);
      return;
    }
    this.setDecoy(id, h.fighter, { x: i[0], z: i[1], fx: i[2], fz: i[3] }, Math.min(DECOY_FRAMES, i[4]));
  }

  /** 공격 보정: 새 기술이 시작되면 겨눌 적을 골라 돌고, 멀면 준비 동작 동안 나눠서 다가간다 */
  private aimAssist() {
    const p = this.player;
    if (p.moveSerial !== this.assistSerial) {
      this.assistSerial = p.moveSerial;
      this.assist = null;
      const mv = p.move;
      // 거리 접기는 스스로 자리를 잡는다
      if (p.state === 'attack' && mv && !SERI_CHARM.has(mv.id)) {
        let best: Monster | null = null;
        let bestScore = Infinity;
        for (const m of this.monsters) {
          const f = m.fighter;
          if (f.hp <= 0 || m.rewarded) continue;
          const dx = f.x - p.x;
          const dz = f.z - p.z;
          const d = Math.hypot(dx, dz);
          if (d > ASSIST_RANGE) continue;
          const front = d > 0.01 ? (dx * p.fx + dz * p.fz) / d : 1;
          const mine = m === this.target;
          if (!mine && front < ASSIST_FRONT) continue;
          const score = d - front - (mine ? 1.5 : 0);
          if (score < bestScore) {
            bestScore = score;
            best = m;
          }
        }
        if (best) {
          // 주먹·발이 상대 몸에 확실히 닿는 거리 (기술 사거리의 70%, 너무 붙지는 않게)
          this.assist = { mid: best.id, want: Math.max(0.7, mv.range * 0.7), budget: ASSIST_STEP_MAX };
        }
      }
    }
    const a = this.assist;
    if (!a) return;
    const mv = p.move;
    const t = this.monsters.find((m) => m.id === a.mid)?.fighter;
    // 발·주먹이 실제로 나가는 순간(판정 끝)까지만 따라간다. 그 뒤엔 헛치면 헛친 것
    if (p.state !== 'attack' || !mv || !t || t.hp <= 0 || p.frame > mv.startup + mv.active - 1) {
      this.assist = null;
      return;
    }
    const d = Math.hypot(t.x - p.x, t.z - p.z);
    if (d < 1e-4) return;
    const ux = (t.x - p.x) / d;
    const uz = (t.z - p.z) / d;
    // 공격 중엔 faceToward 가 방향을 안 바꾼다 (철권식 고정) → 직접 돌린다
    p.fx = ux;
    p.fz = uz;
    // 상대가 움직여도 닿는 거리를 지킨다 (한 프레임 최대 0.25m, 한 번에 모두 ASSIST_STEP_MAX 까지)
    const go = Math.min(d - a.want, 0.25, a.budget);
    if (go > 0.01) {
      p.x += ux * go;
      p.z += uz * go;
      a.budget -= go;
      clampWalk(p);
    }
  }

  /** 서리(심)의 홀림 표식을 붙인다 */
  private charm(m: Monster) {
    const fresh = m.charmUntil <= this.frame;
    m.charmUntil = this.frame + CHARM_FRAMES;
    if (fresh) this.skillText({ x: m.fighter.x, y: 2.3, z: m.fighter.z, text: '홀림', kind: 'level' });
  }

  rootBurst(text: string, radius = 6) {
    const p = this.player;
    this.skillText({ x: p.x, y: 2.8, z: p.z, text, kind: 'exp' });
    if (!this.isHost) return;
    for (const m of this.monsters) {
      const f = m.fighter;
      const dx = f.x - p.x;
      const dz = f.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > radius || f.hp <= 0) continue;
      const k = (radius - d + 2) / Math.max(0.3, d);
      f.x += dx * k;
      f.z += dz * k;
      clampWalk(f, true);
    }
  }

  private grantKill(type: MonsterType, x: number, z: number) {
    this.onKill?.(type.id);
    // 차원에서 번 돈은 은화 (서울 돈 G 와 따로)
    this.profile.kills++;
    this.addCoin(type.gold);
    this.session.kills++;
    this.session.exp += type.exp;
    this.session.coin += type.gold;
    this.texts.push({ x, y: 2.2, z, text: `+${type.exp} EXP`, kind: 'exp' });
    this.texts.push({ x, y: 1.8, z, text: `+${type.gold} ${COIN_NAME}`, kind: 'gold' });
    this.addLog(`${type.name} 처치 (+${type.exp} EXP, +${type.gold} ${COIN_NAME})`);
    // 가끔 장비를 떨어뜨린다 (내 가방에만 — 같은 차원 사람들 몬스터 계산과 어긋나지 않게 공유 난수는 쓰지 않는다)
    const drop = rollDrop(type.id, Math.random);
    if (drop) {
      const e = EQUIPS[drop];
      ensureGear(this.profile).owned.push(drop);
      this.texts.push({ x, y: 2.6, z, text: `${e.icon} ${e.name}`, kind: 'level' });
      this.addLog(`${type.name}이(가) ${e.icon} ${e.name}을(를) 떨어뜨렸다! (장비창 T)`);
    }
    this.onExp(type.exp);
  }

  private onExp(n: number) {
    if (gainExp(this.profile, n) === 0) return;
    const st = dimensionStats(this.profile);
    const p = this.player;
    p.maxHp = st.maxHp;
    p.power = st.power;
    setHunt(p, st);
    p.hp = p.maxHp;
    this.texts.push({ x: p.x, y: 2.6, z: p.z, text: 'LEVEL UP!', kind: 'level' });
    this.addLog(`레벨 업! Lv.${this.profile.level} (HP ${st.maxHp}, 공격력 x${st.power.toFixed(2)})`);
  }

  private rngFor(zone: HuntZone['id']): () => number {
    return zoneOf(zone).map === 'river' ? this.riverRng : this.rng;
  }

  private makeMonster(id: number, type: MonsterType, spawnIndex: number): Monster {
    const def = FIELD_SPAWNS[spawnIndex];
    const f = new Fighter(id, type.name, {
      maxHp: type.maxHp,
      power: type.power,
      canBlock: false,
      runSpeed: type.runSpeed,
      size: type.scale,
    });
    f.defense = type.defense ?? monsterDefense(type.level);
    f.critRate = type.critRate ?? MONSTER_CRIT_RATE;
    return {
      id,
      type,
      fighter: f,
      spawnIndex,
      zone: zoneOf(def.zone),
      homeX: def.x,
      homeZ: def.z,
      aggro: false,
      returning: false,
      rewarded: false,
      deadFrames: 0,
      brain: new MonsterBrain(this.rngFor(def.zone), type),
      hitters: new Set(),
      net: null,
      hitLock: 0,
      charmUntil: 0,
      charmWait: 0,
      holdUntil: 0,
    };
  }

  private updateSpawns() {
    if (!this.netReady) return;
    FIELD_SPAWNS.forEach((def, i) => {
      const at = this.spawnTimers[i];
      if (at < 0 || this.frame < at) return;
      // 사람 바로 옆에는 스폰하지 않는다
      if (this.aliveHunters().some((f) => Math.hypot(def.x - f.x, def.z - f.z) < 3)) {
        this.spawnTimers[i] = this.frame + 60;
        return;
      }
      const m = this.makeMonster(this.nextId++, MONSTERS[def.type], i);
      const a = this.rngFor(def.zone)() * Math.PI * 2;
      m.fighter.reset(def.x, def.z, Math.cos(a), Math.sin(a));
      this.monsters.push(m);
      this.spawnTimers[i] = -1;
    });
  }

  /** 한동안 맞지 않으면 HP 자연 회복 */
  private regen() {
    const p = this.player;
    if (this.frame % 30 !== 0) return;
    // 쉬고 있는 동료: 살아 있으면 천천히 회복, 쓰러진 동료는 마을(안전한 곳)에 돌아오면 일어난다
    const safe = inSafe(p.x, p.z);
    for (let i = 0; i < this.party.length; i++) {
      const m = this.party[i];
      if (i === this.active || m.hp >= m.maxHp) continue;
      if (m.hp > 0 || safe) m.hp = Math.min(m.maxHp, m.hp + Math.ceil(m.maxHp * 0.03));
    }
    if (p.hp <= 0 || this.frame - this.lastHurtFrame < REGEN_DELAY) return;
    p.hp = Math.min(p.maxHp, p.hp + Math.ceil(p.maxHp * 0.03));
  }
}

/** 받은 위치로 부드럽게 따라간다 (멀면 바로 그 자리에) */
function follow(f: Fighter, t: NetPose) {
  const d = Math.hypot(t.x - f.x, t.z - f.z);
  const k = d > 4 ? 1 : 0.3;
  f.x += (t.x - f.x) * k;
  f.z += (t.z - f.z) * k;
  f.y += (t.y - f.y) * 0.5;
  const fx = f.fx + (t.fx - f.fx) * 0.4;
  const fz = f.fz + (t.fz - f.fz) * 0.4;
  const len = Math.hypot(fx, fz) || 1;
  f.fx = fx / len;
  f.fz = fz / len;
}

function placeAt(f: Fighter, t: NetPose) {
  f.x = t.x;
  f.z = t.z;
  f.y = t.y;
  const len = Math.hypot(t.fx, t.fz) || 1;
  f.fx = t.fx / len;
  f.fz = t.fz / len;
  f.snapshot();
}

/** 받은 동작(상태·기술·프레임)으로 맞춘다 */
function syncPose(f: Fighter, s: { s: FighterState; m: string | null; f: number }) {
  if (f.state !== s.s || (f.move?.id ?? null) !== s.m) {
    f.state = s.s;
    f.move = s.m ? (MOVES[s.m] ?? null) : null;
    f.frame = s.f;
  } else if (Math.abs(f.frame - s.f) > 6) f.frame = s.f;
}

/** 받은 타격의 공격자를 때린 순간의 모습으로 놓는다 (경직·밀림 계산이 혼자 할 때와 같게) */
function poseAttacker(att: Fighter, h: DimHit, mv: (typeof MOVES)[string]): Fighter {
  att.x = h.x;
  att.z = h.z;
  att.fx = h.fx;
  att.fz = h.fz;
  att.power = h.power;
  att.critDamage = h.cd ?? att.critDamage;
  att.pierce = h.pn ?? 0;
  att.frame = totalFrames(mv) + 1 - h.remaining;
  att.moveHits.length = 0;
  return att;
}

const zoneDist = (m: Monster) => Math.hypot(m.fighter.x - m.zone.x, m.fighter.z - m.zone.z);

/**
 * 몬스터는 맞고 밀려도 자기 구역 + RADIUS_SLACK + MONSTER_FENCE 밖으로 더 나가지 않는다
 * (돌아가는 중인 몬스터를 띄워 치며 구역 밖으로 끌고 나가는 것을 막는 보이지 않는 벽).
 * 벽 밖으로 '더 멀어지는' 움직임만 막는다 — 기술로 끌려와 이미 밖에 있는 몬스터를 순간이동시키지 않는다.
 * @param before 이번 프레임 움직이기 전, 구역 가운데와의 거리
 */
function fenceMonster(m: Monster, before: number) {
  const f = m.fighter;
  const zn = m.zone;
  const dx = f.x - zn.x;
  const dz = f.z - zn.z;
  const d = Math.hypot(dx, dz);
  const lim = Math.max(zn.r + RADIUS_SLACK + MONSTER_FENCE, before);
  if (d <= lim || d < 1e-6) return;
  f.x = zn.x + (dx / d) * lim;
  f.z = zn.z + (dz / d) * lim;
}

/** 사냥 능력치 (치명 · 방어 · 관통)를 몸에 옮긴다 */
function setHunt(f: Fighter, st: HuntStats) {
  f.critRate = st.critRate;
  f.critDamage = st.critDamage;
  f.defense = st.defense;
  f.pierce = st.pierce;
}
