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

export interface HuntZone {
  id: 'goblin' | 'bandit' | 'ogre' | 'knight';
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
  { id: 'goblin', name: '고블린 들판', level: 1, x: 0, z: -4, r: 5.5, flag: '#7fae3c', gate: { x: 0, z: 1.5 } },
  { id: 'bandit', name: '산적 고개', level: 3, x: -12, z: -15, r: 6, flag: '#c98a2e', gate: { x: -10.3, z: -9.3 } },
  { id: 'ogre', name: '오우거 숲', level: 6, x: 13, z: -20, r: 6, flag: '#b04a3a', gate: { x: 11, z: -14.5 } },
  { id: 'knight', name: '흑기사 폐허', level: 9, x: 0, z: -33, r: 6, flag: '#6a4c9c', gate: { x: 0, z: -27 } },
];

/**
 * 오솔길 (갈림목에서 각 구역 입구까지). 고블린 들판을 가로지르지 않고 서쪽 · 동쪽으로 돌아간다.
 * 흑기사 폐허 길은 오우거 숲 길에서 갈라져 두 구역 사이로 올라간다. 겹치는 구간은 한 번만 적는다
 */
const P = { t: { x: 0, z: 5 }, jw: { x: -3, z: 3 }, je: { x: 3, z: 3 }, w1: { x: -8, z: -2 }, e1: { x: 8.5, z: -3 }, k1: { x: 5, z: -14 }, k2: { x: 1.5, z: -24 } };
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
];

/** (x, z) 에서 오솔길까지 가장 가까운 거리 */
export function trailDist(x: number, z: number): number {
  let best = Infinity;
  for (const [a, b] of TRAIL_SEGMENTS) {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz)));
    best = Math.min(best, Math.hypot(a.x + dx * t - x, a.z + dz * t - z));
  }
  return best;
}

/** 이 자리가 들어 있는 사냥 구역 (pad 만큼 넉넉히) */
export function zoneAt(x: number, z: number, pad = 0): HuntZone | null {
  return HUNT_ZONES.find((zn) => Math.hypot(zn.x - x, zn.z - z) <= zn.r + pad) ?? null;
}

export const zoneOf = (id: HuntZone['id']) => HUNT_ZONES.find((z) => z.id === id)!;

/** 외곽 길 위인가 (북문 바깥 ~ 갈림목). 몬스터가 쫓지 않는다 */
export function onRoad(x: number, z: number): boolean {
  return z > OUTSKIRTS_Z && z <= 22 && Math.abs(x) <= ROAD_HALF + 0.05;
}
