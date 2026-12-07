/**
 * 경계 마을 "달빛 여관" 1층 안 (게스트하우스). 마을의 여관 문(동쪽)으로 걸어 들어가면 여기로 옮겨진다.
 * 1층은 여러 사람이 같이 쓰는 곳이라 같은 차원 사람들이 모두 같은 방을 본다 (좌표는 필드와 같은 월드 좌표, 마을에서 멀리 떨어진 곳).
 * 잠은 2층 "내 방"(개인 객실)에서 잔다 — 처음 여관에 들어오면 달래가 열쇠를 준다 (아래 ROOM).
 *
 *   북(-z)
 *   ┌──────────┬────────────┬────────────┐
 *   │ 씻는 곳  │  먹는 곳   │ 객실 계단  │
 *   │ 샤워 3칸 │ 주방·식탁  │ → 2층 객실 │
 *   ├──문──────┴────문──────┴───문───────┤
 *   │          복도 · 로비 (안내 데스크)  │
 *   └────────────────문──────────────────┘ 남(+z) → 마을로
 */

/** 여관 안 (바깥벽 안쪽) */
export const INN = { name: '달빛 여관', x0: 91, x1: 109, z0: 26, z1: 38 } as const;
/** 방 칸막이 (복도 쪽 벽 z) */
export const INN_HALL_Z = 33.5;
/** 방 (안내 글자·조명 위치) */
export const INN_ROOMS = [
  { id: 'bath', name: '씻는 곳', x0: 91, x1: 96.5 },
  { id: 'dining', name: '먹는 곳', x0: 96.5, x1: 102.5 },
  { id: 'stairs', name: '객실 계단', x0: 102.5, x1: 109 },
] as const;
/** 복도에서 방으로 들어가는 문 (x 범위) */
export const INN_ROOM_DOORS: { room: (typeof INN_ROOMS)[number]['id']; x0: number; x1: number }[] = [
  { room: 'bath', x0: 93.2, x1: 94.8 },
  { room: 'dining', x0: 98.6, x1: 100.6 },
  { room: 'stairs', x0: 104.2, x1: 105.8 },
];

/** 여관 안 남쪽 문 (마을로 나가는 문) */
export const INN_EXIT = { x: 100, halfWidth: 0.6 } as const;
/** 들어오면 서는 자리 (남쪽 문 앞, 안쪽을 본다) */
export const INN_ENTRY = { x: 100, z: 37.1 } as const;
/** 마을에서 여관 문 (여관 건물 동쪽 벽 가운데) 과 나왔을 때 서는 자리 */
export const INN_DOOR_OUT = { x: -8.8, z: 30.6, halfWidth: 0.55 } as const;
export const INN_LEAVE = { x: -7.9, z: 30.6 } as const;

/** 막힌 곳 (벽·가구). x0~x1, z0~z1 사각형 */
export interface InnBlock {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

const WALL = 0.1;
export const INN_WALLS: InnBlock[] = (() => {
  const out: InnBlock[] = [];
  // 방 사이 칸막이 (복도까지)
  for (const x of [96.5, 102.5]) out.push({ x0: x - WALL, x1: x + WALL, z0: INN.z0, z1: INN_HALL_Z });
  // 복도 쪽 벽: 문 자리만 비운다
  let x: number = INN.x0;
  for (const d of INN_ROOM_DOORS) {
    out.push({ x0: x, x1: d.x0, z0: INN_HALL_Z - WALL, z1: INN_HALL_Z + WALL });
    x = d.x1;
  }
  out.push({ x0: x, x1: INN.x1, z0: INN_HALL_Z - WALL, z1: INN_HALL_Z + WALL });
  return out;
})();

/** 침대 하나 (머리 = 북쪽). 서울 집 침대와 같은 높이·눕는 자세 */
export interface InnBed {
  /** 가운데 x · 머리판 z */
  x: number;
  head: number;
}
export const BED_W = 1.1;
export const BED_L = 2.2;
/** 객실 계단 (1층 동쪽 방 북동쪽 구석, 북쪽으로 올라간다). 아래 칸 앞에서 F → 2층 객실 */
export const INN_STAIRS = { x0: 107.3, x1: 108.9, z0: 26, z1: 30.2 } as const;
export const STAIRS_STAND = { x: 108.1, z: 30.75 } as const;
/** 열쇠 걸이 · 벤치 (계단 방) */
export const STAIRS_BENCH = { x0: 103.0, x1: 103.5, z0: 27.6, z1: 29.8 } as const;

/** 침대 옆에 서는 자리 (서쪽, E 로 눕는다) */
export const bedStand = (b: InnBed) => ({ x: b.x - BED_W / 2 - 0.37, z: b.head + 1.1 });
/** 걸터앉는 골반 · 누운 자리 (렌더러 RestPose 기준, 서울 집 침대와 같은 비율) */
export const bedPose = (b: InnBed) => ({
  sit: { x: b.x - 0.5, z: b.head + 1.09, yaw: -Math.PI / 2 },
  // 누운 등이 매트리스 윗면(0.62)에 닿는 높이
  lie: { x: b.x, y: 0.75, z: b.head + 1.95, yaw: 0 },
  // 몸이 뚫지 않을 매트리스 윗면 (접힌 이불은 누우면 감춘다 · 베개는 머리가 파묻혀도 된다)
  bed: [{ x0: b.x - BED_W / 2 + 0.04, x1: b.x + BED_W / 2 - 0.04, z0: b.head + 0.1, z1: b.head + BED_L - 0.04, top: 0.62 }],
});

/** 샤워 칸 (북쪽 벽에 붙은 세 칸). 커튼이 남쪽 */
export const BOOTH_W = 1.25;
export const BOOTH_D = 1.3;
export const INN_BOOTHS = [0, 1, 2].map((i) => ({ x: 91.25 + BOOTH_W / 2 + i * 1.4, z: INN.z0 + BOOTH_D / 2 }));
/** 샤워 칸 앞 (E 로 들어간다) */
export const boothStand = (b: { x: number; z: number }) => ({ x: b.x, z: b.z + BOOTH_D / 2 + 0.45 });

/** 가구 (부딪힌다): 샤워 칸 · 세면대 · 나무 욕조 · 주방 카운터 · 식탁 · 침대 · 안내 데스크 · 벤치 */
export const INN_FURNITURE: InnBlock[] = [
  ...INN_BOOTHS.map((b) => ({ x0: b.x - BOOTH_W / 2 - 0.05, x1: b.x + BOOTH_W / 2 + 0.05, z0: INN.z0, z1: INN.z0 + BOOTH_D + 0.05 })),
  { x0: 91, x1: 91.62, z0: 29, z1: 31.4 }, // 세면대
  { x0: 94.55, x1: 95.95, z0: 30.75, z1: 32.15 }, // 나무 욕조
  { x0: 97.4, x1: 101.6, z0: 27.3, z1: 27.95 }, // 주방 카운터
  { x0: 97.35, x1: 99.05, z0: 29.25, z1: 30.95 }, // 식탁 1 (+ 의자)
  { x0: 100.05, x1: 101.75, z0: 29.25, z1: 30.95 }, // 식탁 2
  INN_STAIRS,
  STAIRS_BENCH,
  { x0: 95.4, x1: 97.7, z0: 35.9, z1: 36.55 }, // 안내 데스크
  { x0: 106.4, x1: 108.6, z0: 37.25, z1: 37.75 }, // 로비 벤치
];

/** 여관 안 E 로 쓰는 곳까지 거리 */
export const INN_SPOT_RANGE = 0.85;

/** 샤워 시간 (프레임) */
export const SHOWER_FRAMES = 6 * 60;
/** 눕기 · 일어나기 (프레임) · 누운 뒤 깨우지 않는 시간 */
export const SLEEP_LIE_FRAMES = 200;
export const SLEEP_WAKE_FRAMES = 150;
export const SLEEP_SETTLE_FRAMES = 60;
/** 이 피로도부터 잘 수 있다 */
export const INN_SLEEPY = 30;
/** 서울 집 침대와 같은 속도: 실제 2시간에 피로 100 회복 · 12시간에 배고픔 100 · 30분에 HP 가득 · 최대 12시간 */
export const SLEEP_MAX_MS = 12 * 3_600_000;
export const SLEEP_FATIGUE_PER_MS = 100 / (2 * 3_600_000);
export const SLEEP_HUNGER_PER_MS = 100 / (12 * 3_600_000);
export const SLEEP_HP_PER_MS = 1 / (30 * 60_000);

/** 식당 메뉴 (은화로만 판다) */
export interface InnMeal {
  id: string;
  name: string;
  icon: string;
  price: number;
  hunger: number;
  fatigue: number;
  /** HP 도 가득 */
  hp?: boolean;
  desc: string;
}
export const INN_MENU: InnMeal[] = [
  { id: 'tea', name: '허브차', icon: '🍵', price: 5, hunger: 3, fatigue: 6, desc: '따뜻한 차 한 잔. 피로가 조금 풀린다' },
  { id: 'soup', name: '빵과 수프', icon: '🥣', price: 10, hunger: 30, fatigue: 0, desc: '갓 구운 빵에 감자 수프' },
  { id: 'stew', name: '사냥꾼 스튜', icon: '🍲', price: 22, hunger: 55, fatigue: 5, desc: '고기를 듬뿍 넣고 오래 끓였다' },
  { id: 'set', name: '달빛 정식', icon: '🍱', price: 40, hunger: 85, fatigue: 10, hp: true, desc: '여관 대표 메뉴. 먹고 나면 기운이 가득' },
];

/** 차원 돈 이름 */
export const COIN_NAME = '은화';

/** 1층 여관 안에 있나 (객실 제외) */
export function inInnHall(x: number, z: number): boolean {
  return x > INN.x0 - 0.5 && x < INN.x1 + 0.5 && z > INN.z0 - 0.5 && z < INN.z1 + 0.5;
}

/** 여관 안 (1층 + 2층 객실): 안전하고, 자동사냥을 못 켠다 */
export function inInn(x: number, z: number): boolean {
  return inInnHall(x, z) || inRoom(x, z);
}

// ───────────────────────── 2층 개인 객실 ("내 방") ─────────────────────────
/**
 * 저편 사람마다 하나씩 있는 방. 모든 방이 같은 자리(ROOM)에 겹쳐 있고, 지금 누구 방에 있는지(주인 id)로 나뉜다:
 * 같은 방에 있는 사람끼리만 서로 보인다. 남의 방은 구경만 (침대 · 욕조 · 보관함은 주인만 쓴다).
 *
 *   북(-z)   창
 *   ┌──────────────────────┐
 *   │ 욕조   책상    협탁 침대│
 *   │                    │  │
 *   │ 세면대   깔개   보관함 │
 *   └─────────문───────────┘ 남(+z) → 객실 계단 (1층)
 */
export const ROOM = { x0: 121, x1: 127.5, z0: 26, z1: 32 } as const;
/** 방 문 (남쪽 벽 가운데). 걸어 나가면 1층 계단 앞 */
export const ROOM_EXIT = { x: 124.25, halfWidth: 0.6 } as const;
/** 들어오면 서는 자리 (문 앞, 안쪽을 본다) */
export const ROOM_ENTRY = { x: 124.25, z: 31.2 } as const;
/** 내 침대 (머리 = 북쪽, 동쪽 벽에 붙음) */
export const ROOM_BED: InnBed = { x: 126.75, head: 26.0 };
/** 나무 욕조 (북서쪽 구석) · 그 앞에 서면 F */
export const ROOM_TUB = { x: 122.2, z: 27.0, r: 0.62 } as const;
export const TUB_STAND = { x: 122.2, z: 28.2 } as const;
/** 보관함 (침대 발치) · 그 앞에 서면 F */
export const ROOM_CHEST = { x: 126.75, z: 28.6, w: 0.9, d: 0.5 } as const;
export const CHEST_STAND = { x: 126.75, z: 29.35 } as const;
/** 욕조는 샤워 칸 다음 번호로 친다 (씻는 중 · 같은 방 사람에게 보내는 번호) */
export const ROOM_WASH = INN_BOOTHS.length;
/** 보관함에 넣을 수 있는 장비 수 */
export const CHEST_SIZE = 24;

/** 방 가구 (부딪힌다): 욕조 · 세면대 · 책상 · 의자 · 협탁 · 침대 · 보관함 */
export const ROOM_FURNITURE: InnBlock[] = [
  { x0: ROOM_TUB.x - ROOM_TUB.r - 0.05, x1: ROOM_TUB.x + ROOM_TUB.r + 0.05, z0: ROOM.z0, z1: ROOM_TUB.z + ROOM_TUB.r + 0.05 },
  { x0: ROOM.x0, x1: ROOM.x0 + 0.55, z0: 29.1, z1: 30.3 }, // 세면대
  { x0: 123.5, x1: 125.0, z0: ROOM.z0, z1: 26.55 }, // 책상
  { x0: 124.05, x1: 124.45, z0: 26.75, z1: 27.15 }, // 의자
  { x0: 125.5, x1: 125.9, z0: ROOM.z0, z1: 26.45 }, // 협탁
  { x0: ROOM_BED.x - BED_W / 2, x1: ROOM_BED.x + BED_W / 2, z0: ROOM_BED.head, z1: ROOM_BED.head + BED_L },
  { x0: ROOM_CHEST.x - ROOM_CHEST.w / 2, x1: ROOM_CHEST.x + ROOM_CHEST.w / 2, z0: ROOM_CHEST.z - ROOM_CHEST.d / 2, z1: ROOM_CHEST.z + ROOM_CHEST.d / 2 },
];

/** 2층 객실 안에 있나 */
export function inRoom(x: number, z: number): boolean {
  return x > ROOM.x0 - 0.5 && x < ROOM.x1 + 0.5 && z > ROOM.z0 - 0.5 && z < ROOM.z1 + 0.5;
}

/** 지금 있는 방 (복도면 'hall') */
export function innRoomAt(x: number, z: number): (typeof INN_ROOMS)[number]['id'] | 'hall' {
  if (z > INN_HALL_Z) return 'hall';
  return INN_ROOMS.find((r) => x >= r.x0 && x < r.x1)?.id ?? 'hall';
}
