import type { PlayerMood } from './npcs';

/**
 * 플레이어 초상화 묶음 (캐릭터 몸별). 같은 몸이라도 옷·계절마다 표정 한 벌씩 있고, 메뉴에서 고른다 (계정에 저장).
 * 파일: public/portraits/<몸>/<묶음 id>/<표정>.<확장자>. 새 묶음은 PORTRAIT_SETS 에 한 줄 추가하면 된다.
 */
export interface PortraitSet {
  id: string;
  /** 메뉴에 보이는 이름 */
  label: string;
  /** 기분 그림(전신)의 확장자 */
  ext: 'png' | 'webp';
  /** 안 골랐을 때 쓰는 묶음 (없으면 첫 번째) */
  def?: true;
}

export const PORTRAIT_SETS: Record<string, PortraitSet[]> = {
  smallSilverGirl: [
    { id: 'basic1', label: '기본1', ext: 'png' },
    // 2026-12-14 은빛 구미호 산타 원피스 (art/library/concept/silver-gumiho-santa-heels)
    // 2026-12-17 사용자 지정: 처음 값은 산타1
    { id: 'santa1', label: '산타1', ext: 'webp', def: true },
  ],
};

/** 이 몸이 지금 쓰는 묶음 (안 골랐거나 없는 묶음이면 처음 값 묶음) */
export function portraitSet(body: string | undefined, setId?: string): PortraitSet | null {
  const sets = body ? PORTRAIT_SETS[body] : undefined;
  return sets ? (sets.find((s) => s.id === setId) ?? sets.find((s) => s.def) ?? sets[0]) : null;
}

/** 기분 → 파일 이름 (대화창에 띄우는 전신 일러스트) */
const MOOD_FILES: Record<PlayerMood, string> = {
  기본: 'default',
  웃음: 'smile',
  울음: 'cry',
  화남: 'angry',
  놀람: 'surprised',
  부끄러움: 'shy',
  윙크: 'wink',
  졸림: 'sleepy',
  고민: 'think',
};

/**
 * 이야기 장면에만 쓰는 특별한 표정 → 파일 이름.
 * 대사마다 다른 표정이 나오도록 (같은 기분이라도 장면에 맞는 몸짓으로). bust-* = 대사창 정사각에 맞춰 얼굴을 가운데 둔 상반신
 */
const STORY_FILES: Record<string, string> = {
  hurt: 'hurt.webp', // 하늘에서 떨어져 처박힌 직후 (헝클어진 머리·흙먼지·글썽한 눈)
  startled: 'bust-startled.webp', // 깜짝 놀라 뒤로 물러남
  shocked: 'bust-shocked.webp', // 얼어붙은 충격 · 입을 가림
  scared: 'bust-scared.webp', // 겁에 질려 자기 몸을 끌어안음
  panic: 'bust-panic.webp', // 머리를 감싸 쥐고 비명
  sob: 'bust-sob.webp', // 눈물을 훔치며 흐느낌
  think2: 'bust-think2.webp', // 팔짱 끼고 고개 갸웃
  doubt: 'bust-doubt.webp', // 곁눈질 · 미심쩍음
  curious: 'bust-curious.webp', // 몸을 숙여 들여다봄
  awe: 'bust-awe.webp', // 반짝이는 눈으로 감탄
  laugh: 'bust-laugh.webp', // 활짝 웃음
  relief: 'bust-relief.webp', // 가슴에 손 얹고 안도
  cheer: 'bust-cheer.webp', // 주먹 쥐고 신나서 깡충
  confident: 'bust-confident.webp', // 엄지 척 · 자신만만
  determined: 'bust-determined.webp', // 주먹 쥐고 결심
  pout: 'bust-pout.webp', // 볼 부풀리고 뾰로통
  rage: 'bust-rage.webp', // 주먹을 내지르며 외침
  gentle: 'bust-gentle.webp', // 몸을 숙여 다정하게 달램
  tired: 'bust-tired.webp', // 팔을 문지르며 지침
};

/** 이 몸·묶음의 기분 그림 전부 (미리 받아 두기용, 그림이 없는 몸은 null) */
export function moodPortraits(body: string | undefined, setId?: string): Record<PlayerMood, string> | null {
  const s = portraitSet(body, setId);
  if (!s) return null;
  return Object.fromEntries(Object.entries(MOOD_FILES).map(([m, f]) => [m, `/portraits/${body}/${s.id}/${f}.${s.ext}`])) as Record<PlayerMood, string>;
}

/** 이 몸·묶음의 이야기 표정 전부 */
export function storyFaces(body: string | undefined, setId?: string): Record<string, string> | null {
  const s = portraitSet(body, setId);
  return s ? Object.fromEntries(Object.entries(STORY_FILES).map(([k, f]) => [k, `/portraits/${body}/${s.id}/${f}`])) : null;
}

/** 이야기 대사의 내 초상화: 특별 표정 → 기분 그림 → null (그림이 없는 몸은 3D 모델 얼굴) */
export function storyPortrait(body: string | undefined, face: string | undefined, mood?: PlayerMood, setId?: string): string | null {
  if (face === 'wink') return playerPortrait(body, '윙크', setId);
  return (face ? storyFaces(body, setId)?.[face] : undefined) ?? playerPortrait(body, mood, setId);
}

/** 이 몸의 상반신 그림 (없으면 null). 대본 대화(놀이기구 직원 등)·숫자 키 대사도 이 그림을 쓴다 */
export function playerPortrait(body: string | undefined, mood: PlayerMood = '기본', setId?: string): string | null {
  const p = moodPortraits(body, setId);
  return p ? (p[mood] ?? p['기본']) : null;
}
