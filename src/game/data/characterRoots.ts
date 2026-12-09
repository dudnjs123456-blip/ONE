import type { RootId } from '../story/chapter1';

/**
 * 캐릭터(= 직업)마다 정해진 근. 서울 생활 기록으로 정하지 않는다 (2026-11-28 확정).
 * 주 근 = 캐릭터 본인이 직접 다루는 힘 (Q W E R), 부 근 = 곁의 정령이 다루는 힘 (A S D).
 * 본체와 정령이 협업해서 싸운다 — 정령 혼자 싸우는 소환수가 아니다.
 * 기술 설계: docs/roots/<캐릭터>.md
 */
export interface CharacterRoots {
  main: Exclude<RootId, '시'>;
  sub: Exclude<RootId, '시'>;
  spirit: { name: string; kind: string };
}

export const CHARACTER_ROOTS: Partial<Record<string, CharacterRoots>> = {
  // 거리를 접어 차는 소녀 + 홀리고 읽는 구미호 여우
  smallSilverGirl: { main: '공', sub: '심', spirit: { name: '서리', kind: '여우' } },
};

/** 이 몸(캐릭터)에 정해진 근. 아직 정하지 않은 캐릭터면 null (예전처럼 생활 기록으로 감정) */
export function rootsOf(body: string | undefined | null): CharacterRoots | null {
  return (body && CHARACTER_ROOTS[body]) || null;
}
