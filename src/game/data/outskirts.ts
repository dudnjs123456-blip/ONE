/**
 * 경계 마을 북문 → 사냥터를 잇는 "외곽 길".
 * 북문을 나서면 바로 몬스터가 있던 것을, 숲을 가르는 길을 하나 내서 떼어 놓았다.
 * - 길(ROAD) 위엔 몬스터가 들어오지 못하고, 길 위 사람을 쫓지도 않는다
 * - 길 양옆은 빽빽한 숲이라 걸어 들어갈 수 없다
 * - 길 끝(갈림목)을 지나야 사냥터: 고블린 들판 → 산적 고개 · 오우거 숲 → 흑기사 폐허 (멀어질수록 강하다)
 * 좌표는 필드와 같은 월드 좌표 (북문 z = 22, 화면 안쪽 = -z = 북쪽).
 */

/** 사냥터 북쪽 끝 (z = -FIELD_NORTH). 남쪽 끝은 FIELD_HALF(22) = 북문 */
export const FIELD_NORTH = 40;
/** 이보다 남쪽(마을 쪽)은 길과 숲. 몬스터는 이 선을 넘어오지 못한다 */
export const OUTSKIRTS_Z = 6;
/** 길 반폭 (x 가 -half~half 인 곳만 걸을 수 있다) */
export const ROAD_HALF = 2.2;
/** 길 끝 갈림목 (이정표가 서 있는 곳, 여기서부터 사냥터) */
export const TRAILHEAD = { x: 0, z: 5 } as const;

/** 사냥 맵: 외곽 사냥터(1장 지역) · 강변 갈대밭(통로로 가는 다음 지역) */
export type MapId = 'outskirts' | 'river';

export interface HuntZone {
  id: 'goblin' | 'bandit' | 'ogre' | 'knight' | 'reed' | 'toad' | 'mist' | 'serpent';
  /** 이 구역이 있는 맵 */
  map: MapId;
  name: string;
  level: number;
  x: number;
  z: number;
  /** 구역 반지름. 몬스터는 이 안에서만 돌아다니고, 쫓다가도 이 밖으로 RADIUS_SLACK 넘게 나가면 돌아간다 */
  r: number;
  /** 경계 깃발 색 */
  flag: string;
  /** 오솔길이 구역에 닿는 입구 (이름 표지판이 선다) */
  gate: { x: number; z: number };
}

/** 오솔길 반폭 (흙 자국) */
export const TRAIL_HALF = 0.85;

/** 구역 반지름 바깥으로 이만큼까지는 쫓아 나온다 */
export const RADIUS_SLACK = 2;

/** 사냥 구역 (이정표 · 오솔길 · 몬스터 자리가 같이 쓴다). 서로, 그리고 오솔길과 겹치지 않게 떼어 놓았다 */
export const HUNT_ZONES: HuntZone[] = [
  { id: 'goblin', map: 'outskirts', name: '고블린 들판', level: 1, x: 0, z: -4, r: 5.5, flag: '#7fae3c', gate: { x: 0, z: 1.5 } },
  { id: 'bandit', map: 'outskirts', name: '산적 고개', level: 3, x: -12, z: -15, r: 6, flag: '#c98a2e', gate: { x: -10.3, z: -9.3 } },
  { id: 'ogre', map: 'outskirts', name: '오우거 숲', level: 6, x: 13, z: -20, r: 6, flag: '#b04a3a', gate: { x: 11, z: -14.5 } },
  { id: 'knight', map: 'outskirts', name: '흑기사 폐허', level: 9, x: 0, z: -33, r: 6, flag: '#6a4c9c', gate: { x: 0, z: -27 } },
];

/**
 * 오솔길 (갈림목에서 각 구역 입구까지). 고블린 들판을 가로지르지 않고 서쪽 · 동쪽으로 돌아간다.
 * 흑기사 폐허 길은 오우거 숲 길에서 갈라져 두 구역 사이로 올라간다. 겹치는 구간은 한 번만 적는다
 */
const P = { t: { x: 0, z: 5 }, jw: { x: -3, z: 3 }, je: { x: 3, z: 3 }, w1: { x: -8, z: -2 }, e1: { x: 8.5, z: -3 }, k1: { x: 5, z: -14 }, k2: { x: 1.5, z: -24 } };
/**
 * 강변 갈대밭으로 가는 통로 (흑기사 폐허 동쪽 숲속, 오솔길 끝). 지나면 강변 갈대밭 남쪽 통로 앞으로 옮겨 간다.
 * stand = 강에서 돌아오면 서는 자리 (통로 바로 앞, 오솔길 쪽)
 */
export const RIVER_GATE = { x: 14.5, z: -35, stand: { x: 13.2, z: -33.2 } } as const;
export const TRAIL_SEGMENTS: [{ x: number; z: number }, { x: number; z: number }][] = [
  [P.t, { x: 0, z: 1.5 }],
  [P.t, P.jw],
  [P.jw, P.w1],
  [P.w1, { x: -10.3, z: -9.3 }],
  [P.t, P.je],
  [P.je, P.e1],
  [P.e1, { x: 11, z: -14.5 }],
  [P.e1, P.k1],
  [P.k1, P.k2],
  [P.k2, { x: 0, z: -27 }],
  [P.k2, RIVER_GATE.stand],
];

// ── 강변 갈대밭: 서울 뒷면의 한강 자리. 경계 마을 · 외곽 사냥터와 멀리 떨어진 곳(동쪽 x≈222)에 따로 있어 통로로만 오간다.
// 북쪽 끝은 넓은 강(못 건넌다), 남쪽 끝에 돌아가는 통로. 갈대 숲 → 진흙 늪 · 안개 여울 → 이무기 모래톱 (멀어질수록 강하다)
/** 강변 갈대밭 걸을 수 있는 땅 (북쪽 z0 바로 너머가 강물) */
export const RIVER_AREA = { name: '강변 갈대밭', x0: 202, x1: 242, z0: -30, z1: 10 } as const;
/** 강물 (RIVER_AREA 북쪽 끝 너머, 건너편 기슭까지) */
export const RIVER_WATER = { z0: -46, z1: -30.4 } as const;
/** 통로를 지나려면 이 레벨 이상 (첫 구역 갈대 숲 레벨) */
export const RIVER_LEVEL = 10;
/** 강변 쪽 통로 (남쪽 끝). stand = 외곽에서 넘어오면 서는 자리 (북쪽을 본다) */
export const RIVER_PORTAL = { x: 222, z: 8.6, stand: { x: 222, z: 6.4 } } as const;
/** 통로에 이만큼 다가가면 지나간다 */
export const PORTAL_RANGE = 0.9;

const RH = { x: 222, z: 2 };
const RM = { x: 222, z: -11 };
const gateToward = (cx: number, cz: number, r: number, to: { x: number; z: number }) => {
  const d = Math.hypot(to.x - cx, to.z - cz);
  return { x: Math.round((cx + ((to.x - cx) / d) * r) * 10) / 10, z: Math.round((cz + ((to.z - cz) / d) * r) * 10) / 10 };
};
const RG = {
  reed: gateToward(212, -2, 6, RH),
  toad: gateToward(233, -6, 6, RH),
  mist: gateToward(210, -20, 6, RM),
  serpent: gateToward(232, -22, 6.5, RM),
};
export const RIVER_ZONES: HuntZone[] = [
  { id: 'reed', map: 'river', name: '갈대 숲', level: 10, x: 212, z: -2, r: 6, flag: '#c9b458', gate: RG.reed },
  { id: 'toad', map: 'river', name: '진흙 늪', level: 12, x: 233, z: -6, r: 6, flag: '#6f8a4a', gate: RG.toad },
  { id: 'mist', map: 'river', name: '안개 여울', level: 14, x: 210, z: -20, r: 6, flag: '#7fb6c9', gate: RG.mist },
  { id: 'serpent', map: 'river', name: '이무기 모래톱', level: 16, x: 232, z: -22, r: 6.5, flag: '#3d6f8a', gate: RG.serpent },
];
/** 강변 오솔길: 통로 앞 → 가운데 갈림 → 네 구역 입구 */
export const RIVER_TRAILS: [{ x: number; z: number }, { x: number; z: number }][] = [
  [RIVER_PORTAL.stand, RH],
  [RH, RG.reed],
  [RH, RG.toad],
  [RH, RM],
  [RM, RG.mist],
  [RM, RG.serpent],
];

/** 모든 맵의 사냥 구역 */
export const ALL_ZONES: HuntZone[] = [...HUNT_ZONES, ...RIVER_ZONES];
/** 모든 맵의 오솔길 */
export const ALL_TRAILS = [...TRAIL_SEGMENTS, ...RIVER_TRAILS];

/** 이 자리가 있는 맵 (경계 마을 · 여관도 외곽 쪽으로 친다) */
export function mapAt(x: number, _z?: number): MapId {
  return x > RIVER_AREA.x0 - 20 && x < RIVER_AREA.x1 + 20 ? 'river' : 'outskirts';
}

/** 강변 갈대밭 땅 위인가 */
export function inRiverArea(x: number, z: number): boolean {
  return x >= RIVER_AREA.x0 && x <= RIVER_AREA.x1 && z >= RIVER_AREA.z0 && z <= RIVER_AREA.z1;
}

/** (x, z) 에서 오솔길까지 가장 가까운 거리 */
export function trailDist(x: number, z: number, segs = ALL_TRAILS): number {
  let best = Infinity;
  for (const [a, b] of segs) {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz)));
    best = Math.min(best, Math.hypot(a.x + dx * t - x, a.z + dz * t - z));
  }
  return best;
}

/** 이 자리가 들어 있는 사냥 구역 (pad 만큼 넉넉히) */
export function zoneAt(x: number, z: number, pad = 0): HuntZone | null {
  return ALL_ZONES.find((zn) => Math.hypot(zn.x - x, zn.z - z) <= zn.r + pad) ?? null;
}

export const zoneOf = (id: HuntZone['id']) => ALL_ZONES.find((z) => z.id === id)!;

/** 외곽 길 위인가 (북문 바깥 ~ 갈림목). 몬스터가 쫓지 않는다 */
export function onRoad(x: number, z: number): boolean {
  return z > OUTSKIRTS_Z && z <= 22 && Math.abs(x) <= ROAD_HALF + 0.05;
}
