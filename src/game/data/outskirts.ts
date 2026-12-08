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
}

/** 사냥 구역 (이정표 · 오솔길 · 몬스터 자리가 같이 쓴다) */
export const HUNT_ZONES: HuntZone[] = [
  { id: 'goblin', name: '고블린 들판', level: 1, x: 0, z: -4 },
  { id: 'bandit', name: '산적 고개', level: 3, x: -12, z: -15 },
  { id: 'ogre', name: '오우거 숲', level: 6, x: 13, z: -20 },
  { id: 'knight', name: '흑기사 폐허', level: 9, x: 0, z: -33 },
];

export const zoneOf = (id: HuntZone['id']) => HUNT_ZONES.find((z) => z.id === id)!;

/** 외곽 길 위인가 (북문 바깥 ~ 갈림목). 몬스터가 쫓지 않는다 */
export function onRoad(x: number, z: number): boolean {
  return z > OUTSKIRTS_Z && z <= 22 && Math.abs(x) <= ROAD_HALF + 0.05;
}
