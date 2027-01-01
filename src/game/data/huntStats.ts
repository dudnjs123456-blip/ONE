/**
 * 사냥(차원 필드) 피해 계산의 기본 능력치 — docs/damage.md
 *
 *   피해 = 기본 피해 × 공격력 × 카운터(1.2) × 치명(확률, 치명 피해) × 방어 감소 × 콤보 감쇠
 *   방어 감소 = 100 / (100 + 방어 × (1 − 방어 관통))   → 방어 100 이면 절반, 아무리 쌓아도 0 은 안 된다
 *
 * 지금은 레벨로 정해지는 기본값만 있다. 장비(EquipDef 의 crit · critDmg · def · pierce)로 나중에 올린다.
 * 대련(VS·아케이드)은 방어 0 · 치명 없음이라 예전과 같다.
 */

/** 방어 감소 식의 기준값 (방어가 이만큼이면 피해 절반) */
export const DEF_K = 100;
/** 모든 공격의 기본 치명 확률 */
export const BASE_CRIT_RATE = 0.05;
/** 기본 치명 피해 배율 */
export const BASE_CRIT_DAMAGE = 1.5;
/** 몬스터의 치명 확률 */
export const MONSTER_CRIT_RATE = 0.03;
export const MAX_CRIT_RATE = 0.75;
export const MAX_PIERCE = 0.8;

export interface HuntStats {
  /** 치명 확률 (0.05 = 5%) */
  critRate: number;
  /** 치명 피해 배율 (1.5 = ×1.5) */
  critDamage: number;
  /** 방어력 */
  defense: number;
  /** 방어 관통 (0.2 = 상대 방어 20% 무시) */
  pierce: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 방어로 남는 피해 비율 (0~1) */
export function defenseFactor(defense: number, pierce = 0): number {
  const d = Math.max(0, defense) * (1 - clamp(pierce, 0, MAX_PIERCE));
  return DEF_K / (DEF_K + d);
}

/** 레벨만으로 정해지는 내 기본 사냥 능력치 */
export function baseHuntStats(level: number): HuntStats {
  return { critRate: BASE_CRIT_RATE, critDamage: BASE_CRIT_DAMAGE, defense: (level - 1) * 2, pierce: 0 };
}

/** 장비 보너스를 더한 값 (치명 확률 · 관통은 상한으로 자른다) */
export function withBonus(base: HuntStats, b: Partial<HuntStats>): HuntStats {
  return {
    critRate: clamp(base.critRate + (b.critRate ?? 0), 0, MAX_CRIT_RATE),
    critDamage: base.critDamage + (b.critDamage ?? 0),
    defense: base.defense + (b.defense ?? 0),
    pierce: clamp(base.pierce + (b.pierce ?? 0), 0, MAX_PIERCE),
  };
}

/** 몬스터 기본 방어력 (MonsterType.defense 가 없을 때): 레벨 × 2 */
export function monsterDefense(level: number): number {
  return level * 2;
}
