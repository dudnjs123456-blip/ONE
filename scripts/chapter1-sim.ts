import { MOVES } from '../src/game/data/moves';
// 1장 「기운 수련」: 단계 순서 · 사건 · 근 감정(실제 생활 기록) · 고블린 의뢰 · 도하 등장 조건 · 초상화 규칙 (npm run test:chapter1)
import { DECOY_FRAMES, FieldWorld, clampWalk, HOP_RANGE, SCARE_FRAMES, SELF_DECOY, SKY_KICKS, SKY_PULL_FRAMES, SKY_RING, SKY_TOTAL, WARD_FRAMES } from '../src/game/core/field';
import { AutoHuntController } from '../src/game/core/fieldControllers';
import { NEUTRAL_INPUT } from '../src/game/core/input';
import { newProfile } from '../src/game/core/profile';
import { VILLAGE_HOUSES, VILLAGE_NPCS } from '../src/game/data/village';
import { startCh0 } from '../src/game/story/chapter0';
import {
  QUEST_GOAL,
  ROOT_INFO,
  afterScene,
  ch1Objective,
  ch1Scene,
  ch1SceneForNpc,
  cleanSkillName,
  countQuestKill,
  finishCh1,
  readRoot,
  resumeCh1Scene,
  sceneOnLogout,
  startCh1,
  type Ch1SceneId,
} from '../src/game/story/chapter1';

function check(name: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${detail}`);
  if (!ok) process.exitCode = 1;
}

const p = newProfile();
const s = startCh1();
check('chapter 1 starts with bawi training', s.step === 'start' && ch1SceneForNpc('bawi', s, p)?.id === 'intro');
check('nobody else has a chapter-1 scene yet', ['noa', 'maru', 'doha', 'kong', 'dallae'].every((n) => ch1SceneForNpc(n, s, p) === null));
check('training 1 is the guard minigame, then the "hurt" scene', afterScene('intro').effect === 'guard' && afterScene('intro').next === 'guarded');
finishCh1(s, 'intro');
finishCh1(s, 'guarded');
check('then you must go back to Seoul (logout)', s.step === 'toSeoul' && ch1Objective(s)?.kind === 'logout');
check('logging out plays the bruise scene first', sceneOnLogout(s) === 'bruise');
check('bruise scene: same spot as the wooden sword', ch1Scene('bruise', s, p).lines.some((l) => l.text.includes('멍')));
const a = finishCh1(s, 'bruise');
check('after the bruise scene, actually log out', a.effect === 'exit' && s.step === 'back' && sceneOnLogout(s) === null);
check('training 2 is the breath minigame, then the portal quake', ch1SceneForNpc('bawi', s, p)?.id === 'breath' && afterScene('breath').effect === 'breath' && afterScene('breath').next === 'quake');
check('quake scene: logout does not work', ch1Scene('quake', s, p).lines.some((l) => l.text.includes('로그아웃')));
finishCh1(s, 'breath');
finishCh1(s, 'quake');
check('then noa reads your root', s.step === 'noa' && ch1SceneForNpc('noa', s, p)?.id === 'read');

// 근 감정: 실제 생활 기록 중 가장 많이 한 쪽
check('no records → 력 (fighting games)', readRoot(newProfile()).root === '력');
const fisher = newProfile();
fisher.fishing = { rods: [], rod: null, bait: {}, use: null, basket: [], dex: { carp: { n: 9, best: 40, first: 1 }, bass: { n: 4, best: 30, first: 2 } } } as never;
const fr = readRoot(fisher);
check('a fisher gets 공, and noa names the real catch count', fr.root === '공' && fr.fact.includes('13'), fr.fact);
const worker = newProfile();
worker.jobs = { cafe: { shifts: 12, earned: 100 } };
check('a part-timer gets 형', readRoot(worker).root === '형');
const keeper = newProfile();
keeper.pets = { list: [{}, {}] as never, walking: null };
check('a pet keeper gets 생', readRoot(keeper).root === '생');
check('시 never comes from daily life', [newProfile(), fisher, worker, keeper].every((x) => readRoot(x).root !== '시'));
const rs = ch1Scene('read', s, fisher);
check('reading sets the root and says it', s.root === '공' && rs.lines.some((l) => l.text.includes('「공(空)」')));

// 캐릭터에 정해진 근: 작은은빛소녀 = 주 근 공 (소녀) + 부 근 심 (여우 서리). 생활 기록과 상관없다
const girl = newProfile();
girl.body = 'smallSilverGirl';
girl.kills = 999;
const gr = readRoot(girl);
check('small silver girl is always 공, with 서리 on 심', gr.root === '공' && gr.sub === '심' && gr.spirit?.name === '서리', JSON.stringify(gr));
const gs = { ...s };
const gsc = ch1Scene('read', gs, girl);
check('reading names the fox and its root too', gs.root === '공' && gsc.lines.some((l) => l.text.includes('「심(心)」')) && gsc.lines.some((l) => l.text.includes('서리')));
finishCh1(s, 'read');
check('then meet doha', s.step === 'doha' && ch1SceneForNpc('doha', s, p)?.id === 'doha');
check('doha came by a different passage (last subway car)', ch1Scene('doha', s, p).lines.some((l) => l.text.includes('지하철')));
finishCh1(s, 'doha');

// 바위가 직접 의뢰를 맡긴다
check('then bawi hands you the goblin quest', s.step === 'order' && ch1SceneForNpc('bawi', s, p)?.id === 'order' && ch1Objective(s)?.kind === 'npc');
check('the quest names the reward from the board (3 silver)', ch1Scene('order', s, p).lines.some((l) => l.text.includes('은화 세 닢')));
finishCh1(s, 'order');

// 고블린 의뢰
check('goblin quest starts at 0/3', s.step === 'quest' && s.questKills === 0 && !!ch1Objective(s)?.label.includes(`0/${QUEST_GOAL}`));
check('other monsters do not count', countQuestKill(s, 'bandit') === false && s.questKills === 0);
check('goblins count, third one triggers', !countQuestKill(s, 'goblin') && !countQuestKill(s, 'goblin') && countQuestKill(s, 'goblin') && s.questKills === 3);
check('no more counting after 3', !countQuestKill(s, 'goblin') && s.questKills === 3);
check('leaving right after the 3rd kill wakes you at the inn on return', resumeCh1Scene(s) === 'wake');
check('swarm → near death → a weak first awakening → doha rescues → inn → name it',
  afterScene('swarm').effect === 'swarm' && afterScene('swarm').next === 'cornered' &&
  afterScene('cornered').effect === 'burst' && afterScene('cornered').next === 'tooWeak' &&
  afterScene('tooWeak').effect === 'rescue' && afterScene('tooWeak').next === 'rescue' &&
  afterScene('rescue').effect === 'inn' && afterScene('rescue').next === 'wake' &&
  afterScene('wake').effect === 'name' && afterScene('wake').next === 'named');
check('kong is no longer hurt in chapter 1', !(['swarm', 'cornered', 'tooWeak', 'rescue', 'wake'] as Ch1SceneId[]).some((id) => ch1Scene(id, s, p).lines.some((l) => l.who === 'kong')));
check('doha saves you with an earth wall (형)', ch1Scene('rescue', s, p).lines.some((l) => l.who === 'doha') && ch1Scene('wake', s, p).lines.some((l) => l.text.includes('형(形)')));
check('skill names are 1–12 chars', cleanSkillName('  한 걸음   너머 ') === '한 걸음 너머' && cleanSkillName('') === null && cleanSkillName('가'.repeat(13)) === null);
s.skillName = '한 걸음 너머';
check('noa repeats the name you chose', ch1Scene('named', s, p).lines[0].text.includes('「한 걸음 너머」'));
for (const id of ['swarm', 'cornered', 'tooWeak', 'rescue', 'wake'] as Ch1SceneId[]) finishCh1(s, id);
check('bawi pays the 3 silver at the inn', afterScene('named').coin === 3 && ch1Scene('named', s, p).lines.some((l) => l.who === 'bawi' && l.text.includes('은화 세 닢')));
finishCh1(s, 'named');
check('then the badge from maru', s.step === 'badge' && ch1SceneForNpc('maru', s, p)?.id === 'badge' && afterScene('badge').next === 'final');
check('nothing to replay once past the quest', resumeCh1Scene(s) === null);
finishCh1(s, 'badge');
finishCh1(s, 'final');
check('chapter 1 done: "this is not a game"', s.step === 'done' && ch1Objective(s) === null && ch1Scene('final', s, p).lines.some((l) => l.text.includes('게임이 아니야')));
check('every root has a suggested name', Object.values(ROOT_INFO).every((r) => r.suggest.length > 0));

// 대사: 말하는 사람은 모두 나 아니면 마을 사람 (초상화를 찍을 수 있는 사람만)
const ids: Ch1SceneId[] = ['intro', 'guarded', 'bruise', 'breath', 'quake', 'read', 'doha', 'order', 'swarm', 'cornered', 'tooWeak', 'rescue', 'wake', 'named', 'badge', 'final'];
const sp = new Set(ids.flatMap((id) => ch1Scene(id, s, p).lines.map((l) => l.who)));
check('every speaker is me or a villager (portrait rule)', [...sp].every((w) => w === 'me' || VILLAGE_NPCS.some((n) => n.id === w)), [...sp].join(','));
const all = ids.flatMap((id) => ch1Scene(id, s, p).lines.map((l) => l.text)).join(' ');
check('undecided world name is not written anywhere', !/(^|[^가-힣])(리엔|에델|아르세)/.test(all));

// 도하는 0장을 마친 사람에게만 보인다
const p0 = newProfile();
p0.dimension = { visits: 1, prologue: true, ch0: startCh0(1, true) };
const w0 = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), p0);
check('doha hidden during chapter 0', !w0.npcs.some((n) => n.def.id === 'doha'));
p0.dimension.ch0!.done = true;
const w1 = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), p0);
check('doha appears after chapter 0', w1.npcs.some((n) => n.def.id === 'doha'));
// 자동진행으로 도하 앞까지 걸어간다
w1.player.reset(-6.7, 31.3, 0, -1);
w1.walkToNpc('doha');
let fr2 = 0;
while (!w1.questArrived && fr2 < 60 * 20) {
  w1.step();
  fr2++;
}
check('auto walk reaches doha', w1.questArrived === 'doha' && w1.nearbyNpc()?.def.id === 'doha', `(${(fr2 / 60).toFixed(1)}s)`);
// 몬스터를 잡으면 onKill 이 불린다 · 근 폭발은 둘레 몬스터를 밀어낸다
const seen: string[] = [];
w1.onKill = (id) => seen.push(id);
(w1 as unknown as { grantKill: (t: { id: string; name: string; exp: number; gold: number }, x: number, z: number) => void }).grantKill({ id: 'goblin', name: '고블린', exp: 1, gold: 1 }, 0, 0);
check('kill hook reports the monster id', seen[0] === 'goblin');
const m = w1.monsters[0];
if (m) {
  w1.player.reset(m.fighter.x + 1, m.fighter.z, -1, 0);
  const d0 = Math.hypot(m.fighter.x - w1.player.x, m.fighter.z - w1.player.z);
  w1.rootBurst('력(力) 발현!');
  const d1 = Math.hypot(m.fighter.x - w1.player.x, m.fighter.z - w1.player.z);
  check('root burst pushes nearby monsters away', d1 > d0 + 2, `(${d0.toFixed(1)} → ${d1.toFixed(1)}m)`);
}

// 공 Q 「한 걸음 너머」: 4m 앞 적에게 거리를 접어 닿고, 맞으면 서리의 홀림 표식이 붙는다
const fm = w1.monsters.find((x) => x.fighter.hp > 0);
if (fm) {
  const f = fm.fighter;
  w1.player.reset(f.x + 4, f.z, -1, 0);
  const used = w1.foldKick('「한 걸음 너머」');
  const dNow = Math.hypot(f.x - w1.player.x, f.z - w1.player.z);
  check('fold kick folds the distance (4m → right in front)', used && dNow < 1.3 && !!w1.foldFx && w1.foldFx.mid === fm.id, `(${dNow.toFixed(2)}m)`);
  const hp0 = f.hp;
  for (let i = 0; i < 40 && fm.charmUntil <= w1.frame; i++) w1.step();
  check('the kick lands and 서리 charms the monster', f.hp < hp0 && fm.charmUntil > w1.frame, `(hp ${hp0} → ${f.hp})`);
  // 적을 등지고(노리던 적 없이) 쓰면 3m 앞으로 접힌다 (짧은 회피)
  for (let i = 0; i < 60; i++) w1.step();
  w1.player.reset(f.x + 2, f.z, 1, 0);
  (w1 as unknown as { target: unknown }).target = null;
  const x0 = w1.player.x;
  w1.foldKick('「한 걸음 너머」');
  check('with no one in front, it folds 3m forward', Math.abs(w1.player.x - x0 - 3) < 0.6 && w1.foldFx?.mid === null, `(${(w1.player.x - x0).toFixed(2)}m)`);
}

// 공 W 「접힌 틈」: 앞에서 오는 공격은 흘리고(피해 0 · 비켜섬 · 환영), 뒤에서 오는 공격은 맞고, 창이 닫히면 맞는다
{
  const strike = (dx: number, opts: { ward: boolean; wait?: number }) => {
    const pw = newProfile();
    pw.body = 'smallSilverGirl';
    pw.dimension = { visits: 1, prologue: true, ch0: { ...startCh0(1, true), done: true } };
    const w = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), pw);
    for (let i = 0; i < 5; i++) w.step();
    const mon = w.monsters[0];
    w.player.reset(mon.fighter.x - dx, mon.fighter.z, 1, 0);
    let wards = 0;
    w.onWard = () => wards++;
    const hp = w.player.hp;
    const used = opts.ward && w.foldWard('「접힌 틈」');
    for (let i = 0; i < (opts.wait ?? 0); i++) w.step();
    const x0 = w.player.x;
    const z0 = w.player.z;
    w.receiveStrike({ to: 'me', mid: mon.id, m: 'sweep', counter: false, remaining: 20, power: 1, x: x0 + dx, z: z0, fx: -Math.sign(dx), fz: 0 });
    return { w, mon, used, wards, lost: hp - w.player.hp, moved: Math.hypot(w.player.x - x0, w.player.z - z0), x0, z0 };
  };
  const bare = strike(1, { ward: false });
  check('without W the strike hurts', bare.lost > 0 && bare.w.decoys.size === 0, `(-${bare.lost})`);
  const front = strike(1, { ward: true });
  const dc = front.w.decoys.get(SELF_DECOY);
  check('W wards a front strike: no damage, one Q bonus', front.used && front.lost === 0 && front.wards === 1);
  check('she slips aside and an illusion stays where she was', front.moved > 1 && !!dc && Math.hypot(dc.fighter.x - front.x0, dc.fighter.z - front.z0) < 0.01, `(${front.moved.toFixed(2)}m)`);
  check('monsters near the illusion go for it, not for her', front.w.nearestHunter(front.x0 + 1, front.z0) === dc?.fighter);
  check('friends see the ward and the illusion', front.w.netState().g === 1 && front.w.netState().i?.[4] === DECOY_FRAMES);
  // 받는 쪽(몬스터 계산 담당): 친구의 막과 환영이 서고, 그 몬스터도 환영에 속는다. 끝나면 사라진다
  const host = strike(1, { ward: false }).w;
  host.upsertHunter('friend', '친구', 1, [], 'smallSilverGirl');
  host.applyHunterState('friend', front.w.netState());
  const fd = host.decoys.get('friend');
  check('the host sees a friend ward, and its monsters fall for the illusion', host.hunters.get('friend')!.warding && !!fd && Math.abs(fd.fighter.x - front.x0) < 0.02 && host.nearestHunter(front.x0 + 0.1, front.z0) === fd.fighter);
  for (let i = 0; i < DECOY_FRAMES + 10; i++) front.w.step();
  check('the illusion fades after 3s', front.w.decoys.size === 0 && front.w.netState().i === undefined);
  host.applyHunterState('friend', front.w.netState());
  check('and it disappears for the host too', !host.hunters.get('friend')!.warding && host.decoys.size === 0);
  check('W does not ward from behind', strike(-1, { ward: true }).lost > 0);
  check('W closes after 0.6s', strike(1, { ward: true, wait: WARD_FRAMES + 2 }).lost > 0);

  // 실제로 몬스터가 때리러 오는 것을 흘린다 → 환영을 헛친다
  const pl = newProfile();
  pl.body = 'smallSilverGirl';
  pl.dimension = { visits: 1, prologue: true, ch0: { ...startCh0(1, true), done: true } };
  const wl = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), pl);
  for (let i = 0; i < 5; i++) wl.step();
  const foe = wl.monsters.find((x) => x.type.id === 'goblin') ?? wl.monsters[0];
  wl.monsters = [foe];
  foe.aggro = true;
  wl.player.reset(foe.fighter.x - 1.2, foe.fighter.z, 1, 0);
  // 선 채로 저절로 막는 것을 끈다 (흘리기만 믿는다)
  wl.player.canBlock = false;
  let warded = 0;
  let fooled = 0;
  let hurt = 0;
  wl.onWard = () => warded++;
  for (let i = 0; i < 60 * 40; i++) {
    const att = foe.fighter;
    if (att.state === 'attack' && att.frame < 3 && !wl.isWarding && !wl.decoys.size) wl.foldWard('「접힌 틈」');
    const before = wl.player.hp;
    const guarding = wl.isWarding;
    wl.step();
    if (guarding && wl.player.hp < before) hurt++;
    if (wl.decoys.get(SELF_DECOY)?.hitFrame === wl.frame) fooled++;
  }
  check('a live monster is warded again and again, never hurting her mid-ward', warded >= 5 && hurt === 0, `(흘림 ${warded}번)`);
  check('and it swings at the illusion', fooled >= 1, `(환영을 친 횟수 ${fooled})`);
}

// 공 E 「건너뛰기」: 누른 방향으로 6m, 건물은 못 넘고, 도착한 둘레 몬스터는 움찔한다
{
  const make = (move: { x: number; z: number } | null = null) => {
    const pe = newProfile();
    pe.body = 'smallSilverGirl';
    pe.dimension = { visits: 1, prologue: true, ch0: { ...startCh0(1, true), done: true } };
    const w = new FieldWorld({ read: () => ({ move, input: NEUTRAL_INPUT }) }, new AutoHuntController(), pe);
    for (let i = 0; i < 5; i++) w.step();
    return w;
  };
  const open = { x: 5.9, z: -2.7 };
  const we = make({ x: 1, z: 0 });
  we.player.reset(open.x, open.z, 0, 1);
  we.step();
  const from = { x: we.player.x, z: we.player.z };
  check('E hops 6m the way you are pressing (not where you look)', we.foldHop('「건너뛰기」') && Math.abs(we.player.x - from.x - HOP_RANGE) < 0.01 && Math.abs(we.player.z - from.z) < 0.01, `(${(we.player.x - from.x).toFixed(2)}m)`);
  const wf = make();
  wf.player.reset(open.x, open.z, 0, -1);
  wf.foldHop('「건너뛰기」');
  check('with no key held, it hops where she faces', Math.abs(wf.player.z - (open.z - HOP_RANGE)) < 0.01);

  // 집: 사방에서 집 쪽으로 건너뛰어도 안이나 건너편으로 못 간다
  let crossed = 0;
  let tried = 0;
  for (const h of VILLAGE_HOUSES)
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const wh = make();
      const s = { x: h.x + Math.cos(a) * 4.6, z: h.z + Math.sin(a) * 4.6 };
      const c = { ...s };
      clampWalk(c);
      if (Math.hypot(c.x - s.x, c.z - s.z) > 0.01) continue; // 설 수 없는 자리
      wh.player.reset(s.x, s.z, -Math.cos(a), -Math.sin(a));
      tried++;
      wh.foldHop('「건너뛰기」');
      // 건너편: 집 중심을 지나쳤고, 가던 길에서 벗어나지 않았다 (= 뚫었다)
      const along = (wh.player.x - h.x) * -Math.cos(a) + (wh.player.z - h.z) * -Math.sin(a);
      const side = Math.abs((wh.player.x - h.x) * Math.sin(a) - (wh.player.z - h.z) * Math.cos(a));
      if (along > 0 && side < 0.8) crossed++;
    }
  check('houses cannot be hopped through', tried > 10 && crossed === 0, `(${tried}번 시도)`);

  // 겁주기: 공격하던 몬스터가 끊긴다 · 먼 몬스터는 그대로
  const ws = make();
  const [near, far] = ws.monsters;
  near.fighter.reset(open.x + HOP_RANGE + 1.5, open.z, -1, 0);
  far.fighter.reset(open.x + HOP_RANGE, open.z + 5, -1, 0);
  ws.player.reset(open.x, open.z, 1, 0);
  near.fighter.queueMove(MOVES.straight);
  ws.foldHop('「건너뛰기」');
  check('monsters near the landing flinch, the far one does not', near.fighter.state === 'hitstun' && near.fighter.stun === SCARE_FRAMES && far.fighter.state !== 'hitstun');
  const hp = near.fighter.hp;
  let n = 0;
  while (near.fighter.state === 'hitstun' && n < 99) {
    ws.step();
    n++;
  }
  check('the flinch lasts half a second and does no damage', n >= SCARE_FRAMES - 1 && n <= SCARE_FRAMES + 2 && near.fighter.hp === hp, `(${n}f)`);

  // 같은 차원: 계산 담당의 몬스터가 친구의 건너뛰기에 한 번만 움찔한다
  const host = make();
  host.upsertHunter('friend', '친구', 1, [], 'smallSilverGirl');
  const mate = make();
  mate.player.reset(open.x, open.z, 1, 0);
  host.monsters[0].fighter.reset(open.x + HOP_RANGE + 1.5, open.z, -1, 0);
  mate.foldHop('「건너뛰기」');
  host.applyHunterState('friend', mate.netState());
  const hf = host.monsters[0].fighter;
  const once = hf.state === 'hitstun' && host.hunters.get('friend')?.fold?.scare === true;
  for (let i = 0; i < SCARE_FRAMES + 3; i++) host.step();
  host.applyHunterState('friend', { ...mate.netState() });
  check('a friend hop scares the host monsters exactly once', once && hf.state !== 'hitstun');
  for (let i = 0; i < 40; i++) mate.step();
  check('the hop news stops being sent after half a second', mate.netState().e === undefined);
}

// 공 R 「접힌 하늘」: 둘레 7m 적을 앞 한 점으로 끌어모은 뒤 다섯 번 차고, 쓰는 동안 소녀는 맞지 않는다
{
  const make = () => {
    const pr = newProfile();
    pr.body = 'smallSilverGirl';
    pr.dimension = { visits: 1, prologue: true, ch0: { ...startCh0(1, true), done: true } };
    const w = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), pr);
    for (let i = 0; i < 5; i++) w.step();
    return w;
  };
  const open = { x: 5.9, z: -2.7 };
  const wr = make();
  check('with nobody around, R is not wasted', (() => {
    wr.player.reset(open.x + 40, open.z + 40, 1, 0);
    clampWalk(wr.player);
    const far = wr.monsters.every((m) => Math.hypot(m.fighter.x - wr.player.x, m.fighter.z - wr.player.z) > 7);
    return !far || !wr.foldSky('「접힌 하늘」');
  })());
  const ws = make();
  const ms = ws.monsters.slice(0, 3);
  const spots = [{ x: 4, z: 3 }, { x: -3.5, z: 2 }, { x: 1, z: -5 }];
  ms.forEach((m, i) => {
    m.fighter.reset(open.x + spots[i].x, open.z + spots[i].z, -1, 0);
    m.fighter.maxHp = m.fighter.hp = 900;
  });
  const out = ws.monsters[3];
  if (out) out.fighter.reset(open.x + 9, open.z + 4, -1, 0);
  const outAt = out ? { x: out.fighter.x, z: out.fighter.z } : null;
  ws.player.reset(open.x, open.z, 1, 0);
  const hp0 = ws.player.hp;
  check('R starts when monsters are near', ws.foldSky('「접힌 하늘」') && ws.isSkying);
  const sk = ws.skyFx!;
  for (let i = 0; i < SKY_PULL_FRAMES; i++) ws.step();
  const gathered = ms.map((m) => Math.hypot(m.fighter.x - sk.cx, m.fighter.z - sk.cz));
  check('all three are pulled into one spot in front of her', gathered.every((d) => d < SKY_RING + 0.45), `(${gathered.map((d) => d.toFixed(2)).join(' · ')}m)`);
  check('a monster 9m away is not pulled', !out || !outAt || Math.hypot(out.fighter.x - outAt.x, out.fighter.z - outAt.z) < 0.5);
  // 모은 동안 몬스터가 때려도 맞지 않게: 일부러 공격을 시킨다
  for (const m of ms) m.fighter.queueMove(MOVES.straight);
  const hits = new Map(ms.map((m) => [m.id, 0]));
  const last = new Map(ms.map((m) => [m.id, m.fighter.hp]));
  let hpEnd = -1;
  for (let i = 0; i < SKY_TOTAL * 2 && ws.isSkying; i++) {
    ws.step();
    if (!ws.isSkying) hpEnd = ws.player.hp;
    for (const m of ms) {
      if (m.fighter.hp < last.get(m.id)!) hits.set(m.id, hits.get(m.id)! + 1);
      last.set(m.id, m.fighter.hp);
    }
  }
  const counts = ms.map((m) => hits.get(m.id)!);
  check(`every gathered monster is kicked ${SKY_KICKS} times`, counts.every((n) => n === SKY_KICKS), `(${counts.join(' · ')})`);
  check('and 서리 charms them all', ms.every((m) => m.charmUntil > ws.frame));
  check('she takes no damage while it lasts', hpEnd === hp0, `(hp ${hp0} → ${hpEnd})`);
  check('then R is over', !ws.isSkying && ws.skyFx === null);

  // 같은 차원: 친구가 R 을 쓰면 계산 담당 화면의 몬스터가 끌려온다
  const host = make();
  host.upsertHunter('friend', '친구', 1, [], 'smallSilverGirl');
  const mate = make();
  mate.player.reset(open.x, open.z, 1, 0);
  const hm = host.monsters[0];
  hm.fighter.reset(open.x + 4, open.z + 3, -1, 0);
  mate.monsters[0].fighter.reset(open.x + 4, open.z + 3, -1, 0);
  mate.foldSky('「접힌 하늘」');
  const msk = mate.skyFx!;
  host.applyHunterState('friend', mate.netState());
  for (let i = 0; i < SKY_PULL_FRAMES + 2; i++) {
    host.step();
    host.applyHunterState('friend', mate.netState());
  }
  const hd = Math.hypot(hm.fighter.x - msk.cx, hm.fighter.z - msk.cz);
  check("a friend's R pulls the host's monster too", hd < SKY_RING + 0.45 && !!host.hunters.get('friend')?.sky, `(${hd.toFixed(2)}m)`);
}

// 공격 보정 + 너그러운 판정: 1~3m · 정면에서 0~75° 비껴 있는 몬스터에게 기본기를 써도 대부분 맞는다 (새 세계에서)
{
  const pa = newProfile();
  pa.body = 'smallSilverGirl';
  pa.dimension = { visits: 1, prologue: true, ch0: { ...startCh0(1, true), done: true } };
  const wa = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), pa);
  const basics = Object.values(MOVES).filter((mv) => mv.input && ['midKickL', 'jabL', 'straightR', 'highKickR'].includes(mv.anim));
  let hit = 0;
  let n = 0;
  for (const mv of basics)
    for (const d of [1, 1.5, 2, 2.5, 3])
      for (const deg of [0, 30, 60, 75]) {
        const m = wa.monsters.find((x) => x.fighter.hp > 0)!;
        const f = m.fighter;
        f.hp = f.maxHp;
        m.charmUntil = wa.frame + 9999; // 덤비지 않게
        for (let i = 0; i < 50; i++) wa.step();
        const a = (deg * Math.PI) / 180;
        wa.player.reset(f.x + Math.cos(a) * d, f.z + Math.sin(a) * d, -1, 0);
        (wa as unknown as { target: unknown }).target = null;
        const hp0 = f.hp;
        wa.player.queueMove(mv);
        for (let i = 0; i < 70 && f.hp === hp0; i++) wa.step();
        n++;
        if (f.hp < hp0) hit++;
      }
  check('aim assist: basic attacks land on nearby monsters (≥ 90%)', hit / n >= 0.9, `(${hit}/${n})`);
}
