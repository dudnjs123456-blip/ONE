import { zoneOf, type HuntZone } from './outskirts';

export interface MonsterType {
  id: string;
  name: string;
  level: number;
  maxHp: number;
  /** 데미지 배율 */
  power: number;
  /** 방어력 (없으면 레벨 × 2 — data/huntStats.ts monsterDefense) */
  defense?: number;
  /** 치명 확률 (없으면 MONSTER_CRIT_RATE) */
  critRate?: number;
  exp: number;
  gold: number;
  color: number;
  /** 모델 크기 배율 */
  scale: number;
  runSpeed: number;
  /** 사용하는 기술 id (data/moves.ts) */
  moves: string[];
  /** 공격 사이 평균 대기 프레임. 작을수록 공격적 */
  attackGap: number;
  /** 플레이어를 발견하는 거리 (m). 0 이면 맞기 전엔 선공하지 않음 */
  aggroRange: number;
}

export const MONSTERS: Record<string, MonsterType> = {
  goblin: {
    id: 'goblin', name: '고블린', level: 1, maxHp: 55, power: 0.45, exp: 12, gold: 4,
    color: 0x5fae4a, scale: 0.8, runSpeed: 0.05,
    moves: ['jab', 'lowKick'], attackGap: 80, aggroRange: 0,
  },
  bandit: {
    id: 'bandit', name: '산적', level: 3, maxHp: 110, power: 0.75, exp: 30, gold: 12,
    color: 0x9a7448, scale: 1.0, runSpeed: 0.06,
    moves: ['jab', 'straight', 'midKick', 'lowKick'], attackGap: 60, aggroRange: 5,
  },
  ogre: {
    id: 'ogre', name: '오우거', level: 6, maxHp: 280, power: 1.3, exp: 95, gold: 45,
    color: 0xa23b3b, scale: 1.35, runSpeed: 0.045,
    moves: ['bodyBlow', 'highKick', 'sweep'], attackGap: 85, aggroRange: 6,
  },
  // Lv.6 오우거와 Lv.10 마왕 사이를 잇는 사냥감 (필드 가장자리)
  darkKnight: {
    id: 'darkKnight', name: '흑기사', level: 9, maxHp: 520, power: 1.7, exp: 220, gold: 95,
    color: 0x2b3550, scale: 1.2, runSpeed: 0.055,
    moves: ['dfJab', 'uppercut', 'midKick', 'sweep'], attackGap: 70, aggroRange: 7,
  },
  // ── 강변 갈대밭 (흑기사 폐허 옆 통로, Lv.10~) ──
  // 갈대 숲: 갈대 줄기를 창처럼 쥔 껍데기 가재. 먼저 덤비진 않지만 단단하다
  reedCrab: {
    id: 'reedCrab', name: '갈대 가재', level: 10, maxHp: 640, power: 1.85, exp: 270, gold: 105,
    color: 0xb0563a, scale: 1.0, runSpeed: 0.05,
    moves: ['jab', 'straight', 'lowKick'], attackGap: 72, aggroRange: 0,
  },
  // 진흙 늪: 몸을 부풀려 들이받는 커다란 늪 두꺼비
  bogToad: {
    id: 'bogToad', name: '늪 두꺼비', level: 12, maxHp: 860, power: 2.1, exp: 350, gold: 130,
    color: 0x6b7a3a, scale: 1.25, runSpeed: 0.045,
    moves: ['bodyBlow', 'sweep', 'midKick'], attackGap: 80, aggroRange: 5,
  },
  // 안개 여울: 물안개가 사람 꼴로 뭉친 것. 빠르고 거슬린다
  mistWraith: {
    id: 'mistWraith', name: '물안개 귀신', level: 14, maxHp: 780, power: 2.45, exp: 440, gold: 150,
    color: 0x9fc6d8, scale: 1.1, runSpeed: 0.065,
    moves: ['dfJab', 'highKick', 'jab', 'straight'], attackGap: 58, aggroRange: 7,
  },
  // 이무기 모래톱: 용이 되지 못한 큰 뱀. 강변에서 가장 세다
  riverSerpent: {
    id: 'riverSerpent', name: '강 이무기', level: 16, maxHp: 1500, power: 2.9, exp: 680, gold: 240,
    color: 0x3c6a78, scale: 1.45, runSpeed: 0.05,
    moves: ['uppercut', 'sweep', 'bodyBlow', 'highKick'], attackGap: 68, aggroRange: 7,
  },
};

export interface SpawnDef {
  type: string;
  x: number;
  z: number;
  /** 사는 구역. 이 구역 안에서만 돌아다니고, 쫓다가도 구역을 벗어나면 돌아간다 */
  zone: HuntZone['id'];
}

/**
 * 마을에서 멀어질수록 강한 몬스터. 외곽 길 끝(갈림목, z≈5)을 지나야 나온다 (data/outskirts.ts).
 * 고블린 들판(바로 앞) → 산적 고개(서북) · 오우거 숲(동북) → 흑기사 폐허(가장 북쪽). 모두 구역 원 안에 둔다
 */
const ring = (type: string, zone: HuntZone['id'], n: number, rk: number, a0: number): SpawnDef[] => {
  const zn = zoneOf(zone);
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 + a0;
    return { type, zone, x: Math.round((zn.x + Math.cos(a) * zn.r * rk) * 10) / 10, z: Math.round((zn.z + Math.sin(a) * zn.r * rk) * 10) / 10 };
  });
};
export const FIELD_SPAWNS: SpawnDef[] = [
  ...ring('goblin', 'goblin', 6, 0.55, 0.3),
  ...ring('bandit', 'bandit', 5, 0.55, 1.1),
  ...ring('ogre', 'ogre', 2, 0.4, 0.8),
  ...ring('darkKnight', 'knight', 2, 0.4, 0),
  // 강변 갈대밭
  ...ring('reedCrab', 'reed', 5, 0.55, 0.5),
  ...ring('bogToad', 'toad', 4, 0.5, 0.9),
  ...ring('mistWraith', 'mist', 3, 0.5, 0.2),
  ...ring('riverSerpent', 'serpent', 2, 0.4, 1.3),
];

export const MONSTER_RESPAWN_FRAMES = 60 * 6;
