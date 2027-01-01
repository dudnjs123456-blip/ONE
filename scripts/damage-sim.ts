// 사냥 피해 계산 (방어력 · 확률 치명 · 관통) 검증: npx tsx scripts/damage-sim.ts
import { FieldWorld, critDice } from '../src/game/core/field';
import { Fighter } from '../src/game/core/fighter';
import { applyHit } from '../src/game/core/combat';
import { AutoHuntController } from '../src/game/core/fieldControllers';
import { NEUTRAL_INPUT } from '../src/game/core/input';
import { newProfile } from '../src/game/core/profile';
import { MOVES } from '../src/game/data/moves';
import { MONSTERS } from '../src/game/data/monsters';
import { EQUIPS, dimensionStats, equipEffect, ensureGear } from '../src/game/data/equipment';
import { BASE_CRIT_DAMAGE, BASE_CRIT_RATE, MAX_CRIT_RATE, MONSTER_CRIT_RATE, defenseFactor, monsterDefense } from '../src/game/data/huntStats';

let fails = 0;
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${detail}`);
  if (!ok) fails++;
};
const world = (prof = newProfile()) => new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), prof);
/** att 가 def 를 mv 로 한 번 때린 피해 (맞은 채로 굳지 않게 매번 새 몸) */
const hitOnce = (att: Fighter, defOf: () => Fighter, crit = false, mv = MOVES.straight) => {
  const def = defOf();
  const hp = def.hp;
  att.frame = mv.startup;
  att.moveHits.length = 0;
  applyHit({ att, def, mv, blocked: false, counter: false, crit });
  return hp - def.hp;
};

// 1. 방어 감소 식
check('방어 0 이면 그대로, 100 이면 절반, 관통 50% 면 방어 50 처럼', defenseFactor(0) === 1 && defenseFactor(100) === 0.5 && Math.abs(defenseFactor(100, 0.5) - 100 / 150) < 1e-9);
check('방어가 아무리 높아도 0 이 되지 않는다', defenseFactor(100000) > 0 && defenseFactor(-50) === 1);

// 2. 대련(VS · 아케이드): 방어 0 · 치명 없음 → 예전 식 그대로
{
  const a = new Fighter(0, 'A', { power: 1.3 });
  const d = hitOnce(a, () => new Fighter(1, 'B'));
  check('대련은 예전과 같은 피해', d === Math.round(MOVES.straight.damage * 1.3), `(${d})`);
}

// 3. 방어 · 치명 · 관통이 곱해진다
{
  const a = new Fighter(0, 'A', { power: 2 });
  const tough = () => Object.assign(new Fighter(1, 'M', { maxHp: 9999, canBlock: false }), { defense: 100 });
  const plain = hitOnce(a, tough);
  const crit = hitOnce(a, tough, true);
  a.pierce = 0.5;
  const pierced = hitOnce(a, tough);
  const base = MOVES.straight.damage * 2;
  check('방어 100 인 적에겐 절반', plain === Math.round(base * 0.5), `(${plain})`);
  check('치명타는 ×1.5', crit === Math.round(base * 0.5 * BASE_CRIT_DAMAGE), `(${crit})`);
  check('관통 50% 면 방어를 절반만 본다', pierced === Math.round(base * (100 / 150)), `(${pierced})`);
}

// 4. 내 능력치: 레벨 기본값 + 장비 (치명 확률은 상한에서 자른다)
{
  const pr = newProfile();
  pr.level = 5;
  const st = dimensionStats(pr);
  check('Lv.5 기본: 치명 5% · ×1.5 · 방어 8 · 관통 0', st.critRate === BASE_CRIT_RATE && st.critDamage === BASE_CRIT_DAMAGE && st.defense === 8 && st.pierce === 0, JSON.stringify(st));
  // 시험용 장비 (나중에 템으로 올릴 수 있는지)
  EQUIPS.__testRing = { id: '__testRing', name: '시험 반지', icon: '💍', slot: 'ring', rarity: 'epic', crit: 0.9, critDmg: 0.25, def: 20, pierce: 0.1, desc: '' };
  ensureGear(pr).equipped.ring = '__testRing';
  const g = dimensionStats(pr);
  check('장비로 치명 · 치명 피해 · 방어 · 관통이 오른다', g.critRate === MAX_CRIT_RATE && g.critDamage === 1.75 && g.defense === 28 && Math.abs(g.pierce - 0.1) < 1e-9, JSON.stringify(g));
  check('장비 설명에 새 능력치가 보인다', equipEffect(EQUIPS.__testRing) === '치명 +90% · 치명 피해 +25% · 방어 +20 · 관통 +10%', equipEffect(EQUIPS.__testRing));
  delete EQUIPS.__testRing;

  const w = world(pr);
  check('필드 캐릭터에 능력치가 실린다', w.player.defense === 8 && w.player.critRate === BASE_CRIT_RATE);
}

// 5. 몬스터: 레벨 × 2 방어, 치명 3%
{
  const w = world();
  for (let i = 0; i < 10; i++) w.step();
  const m = w.monsters[0];
  check('몬스터 방어 = 레벨 × 2', !!m && m.fighter.defense === monsterDefense(m.type.level) && m.fighter.critRate === MONSTER_CRIT_RATE, m ? `(${m.type.name} Lv.${m.type.level} 방어 ${m.fighter.defense})` : '(몬스터 없음)');
  check('강 이무기(Lv.16)는 방어 32 → 내 공격이 76% 들어간다', monsterDefense(MONSTERS.riverSerpent.level) === 32 && Math.round(defenseFactor(32) * 100) === 76);
  w.target = m;
  const t = w.hud().target;
  check('HUD 대상 칸에 방어와 들어가는 비율', !!t && t.defense === m.fighter.defense && Math.abs(t.dealt - defenseFactor(m.fighter.defense)) < 1e-9, t ? `(방어 ${t.defense}, ${Math.round(t.dealt * 100)}%)` : '');
}

// 6. 모든 공격에 확률 치명: 주사위가 늘 0 이면 모든 타격이 치명, 늘 1 이면 하나도 없다
for (const [roll, want] of [[0, true], [1, false]] as const) {
  critDice.roll = () => roll;
  const w = world();
  w.auto = true;
  let mine = 0, crits = 0, taken = 0, takenCrit = 0;
  for (let f = 0; f < 2 * 3600; f++) {
    w.step();
    for (const e of w.drainCombatEvents()) {
      if (e.kind === 'block' || e.damage <= 0) continue;
      if (e.victim === 0) { taken++; if (e.crit) takenCrit++; }
      else { mine++; if (e.crit) crits++; }
    }
  }
  const ok = want ? mine > 0 && crits === mine && takenCrit === taken : mine > 0 && crits === 0 && takenCrit === 0;
  check(`주사위 ${roll}: 치명 ${want ? '전부' : '없음'} (내 공격 · 몬스터 공격 모두)`, ok, `(내 타격 ${mine} 중 치명 ${crits}, 맞은 ${taken} 중 치명 ${takenCrit})`);
}
critDice.roll = () => Math.random();

// 7. 같은 차원: 친구가 굴린 치명 · 치명 피해 · 관통이 계산 담당에게 그대로 간다
{
  const mk = (id: string, at: number) => {
    const w = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), newProfile(), at, true);
    w.netId = id;
    w.joinedAt = at;
    return w;
  };
  const A = mk('a', 100);
  A.upsertHunter('b', 'B', 200);
  A.netReady = true;
  for (let i = 0; i < 30 && A.monsters.length === 0; i++) A.step();
  const m = A.monsters[0];
  const send = (crit: boolean, cd: number, pn: number) => {
    m.fighter.hp = m.fighter.maxHp = 5000;
    m.fighter.state = 'idle';
    m.fighter.combo = 0;
    const hp = m.fighter.hp;
    A.receiveHunterHit('b', { to: 'a', mid: m.id, m: 'straight', counter: false, crit, cd, pn, remaining: 10, power: 2, x: m.fighter.x - 1, z: m.fighter.z, fx: 1, fz: 0 });
    return hp - m.fighter.hp;
  };
  const n = m ? send(false, 1.5, 0) : 0;
  const c = m ? send(true, 2, 0) : 0;
  const p = m ? send(false, 1.5, 0.8) : 0;
  const def = m?.fighter.defense ?? 0;
  const base = MOVES.straight.damage * 2;
  check('친구 타격: 방어를 빼고 들어간다', !!m && n === Math.round(base * defenseFactor(def)), `(${n})`);
  check('친구 치명: 친구의 치명 피해(×2)로', c === Math.round(base * 2 * defenseFactor(def)), `(${c})`);
  check('친구 관통: 친구의 관통으로', p === Math.round(base * defenseFactor(def, 0.8)), `(${p})`);
}

console.log(fails ? `\n${fails}개 실패` : '\n모두 통과');
if (fails) process.exitCode = 1;
