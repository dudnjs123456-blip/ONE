// 필드 자동사냥 헤드리스 검증: npx tsx scripts/field-sim.ts [분]
import { FieldWorld, inVillage } from '../src/game/core/field';
import { VILLAGE_NPCS } from '../src/game/data/village';
import { AutoHuntController } from '../src/game/core/fieldControllers';
import { NEUTRAL_INPUT } from '../src/game/core/input';
import { newProfile } from '../src/game/core/profile';
import { FIELD_SPAWNS } from '../src/game/data/monsters';
import { ALL_ZONES, HUNT_ZONES, OUTSKIRTS_Z, RADIUS_SLACK, RIVER_GATE, RIVER_LEVEL, RIVER_PORTAL, RIVER_ZONES, ROAD_HALF, inRiverArea, mapAt, onRoad, trailDist, zoneOf } from '../src/game/data/outskirts';

const minutes = Number(process.argv[2] ?? 5);
const w = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), newProfile());
w.auto = true;
let deaths = 0;
let wasDead = false;
for (let f = 0; f < minutes * 60 * 60; f++) {
  w.step();
  const dead = w.player.hp <= 0;
  if (dead && !wasDead) deaths++;
  wasDead = dead;
  if (f % (60 * 60) === 0 && f > 0) console.log(`${f / 3600}분: Lv.${w.level} kills=${w.profile.kills} gold=${w.profile.gold} hp=${w.player.hp}/${w.player.maxHp} deaths=${deaths}`);
}
console.log(`결과 ${minutes}분: Lv.${w.level} EXP ${w.profile.exp} kills=${w.profile.kills} gold=${w.profile.gold} deaths=${deaths}`);
console.log('최근 로그:', w.log.slice(-5).map((l) => l.text).join(' / '));
if (w.profile.kills === 0) process.exitCode = 1;
{
  // 이번 사냥 요약: 새 프로필이라 처치·골드가 그대로 같아야 한다
  const ss = w.hud().session;
  const ok = ss.kills === w.profile.kills && ss.coin === (w.profile.dimension?.coin ?? 0) && w.profile.gold === 0 && ss.exp > 0 && ss.seconds === Math.floor(w.frame / 60) && ss.deaths <= deaths;
  console.log(`${ok ? 'PASS' : 'FAIL'}  이번 사냥 요약 (처치 ${ss.kills}, +${ss.exp} EXP, +${ss.coin} 은화, ${ss.seconds}초, 사망 ${ss.deaths})`);
  if (!ok) process.exitCode = 1;
}

// 생활 수치: 사냥 중에도 피로·배고픔이 쌓이고, 지치면 느려진다
{
  const before = { f: w.profile.life.fatigue, h: w.profile.life.hunger };
  w.profile.life.fatigue = 90;
  for (let i = 0; i < 60; i++) w.step();
  const ok = w.profile.life.hunger > before.h && w.player.moveScale < 1 && w.hud().fatigue >= 90;
  console.log(`${ok ? 'PASS' : 'FAIL'}  field life stats tick (hunger ${before.h.toFixed(1)} → ${w.profile.life.hunger.toFixed(1)}, moveScale ${w.player.moveScale})`);
  if (!ok) process.exitCode = 1;
}

// 자동사냥 사냥감 고르기: 레벨이 높으면 흑기사(Lv.9)도 잡으러 가고, 죽지 않는다
{
  const prof = newProfile();
  prof.level = 9;
  const w2 = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), prof);
  w2.auto = true;
  const seen = new Set<number>();
  let knights = 0, goblins = 0, died = false;
  for (let f = 0; f < 8 * 3600; f++) {
    w2.step();
    for (const l of w2.log) if (!seen.has(l.id)) { seen.add(l.id); if (l.text.startsWith('흑기사 처치')) knights++; if (l.text.startsWith('고블린 처치')) goblins++; }
    if (w2.player.hp <= 0) died = true;
  }
  const ok = knights >= 3 && !died;
  console.log(`${ok ? 'PASS' : 'FAIL'}  auto-hunt picks level-appropriate prey (Lv.9 8분: 흑기사 ${knights}, 고블린 ${goblins}, 사망 ${died ? '있음' : '없음'})`);
  if (!ok) process.exitCode = 1;
}

// 같은 차원 두 사람: 먼저 들어온 A 가 몬스터를 계산하고, B 는 받은 장면을 따른다.
// B 의 타격은 A 에게, 몬스터가 B 를 때린 건 B 에게, 같이 잡은 몬스터는 둘 다 보상을 받는다. A 가 나가면 B 가 이어서 계산한다.
{
  const mk = (id: string, at: number) => {
    const w = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), newProfile(), at, true);
    w.auto = true;
    w.netId = id;
    w.joinedAt = at;
    return w;
  };
  const A = mk('a', 100);
  const B = mk('b', 200);
  A.upsertHunter('b', 'B', 200);
  B.upsertHunter('a', 'A', 100);
  A.netReady = B.netReady = true;
  let strikes = 0, hits = 0, kills = 0, bKillMsgs = 0;
  for (let f = 0; f < 4 * 3600; f++) {
    A.step();
    B.step();
    A.applyHunterState('b', B.netState());
    B.applyHunterState('a', A.netState());
    if (f % 6 === 0) B.applyMonsters(A.netMonsters());
    for (const h of A.strikeOut.splice(0)) if (h.to === 'b') { strikes++; B.receiveStrike(h); }
    for (const h of B.hitOut.splice(0)) if (h.to === 'a') { hits++; A.receiveHunterHit('b', h); }
    for (const k of A.killOut.splice(0)) { kills++; if (k.who.includes('b')) bKillMsgs++; B.receiveKill(k); }
    B.killOut.length = 0;
    A.hitOut.length = 0;
  }
  // 둘이 같이 자동사냥하면 공격 보정 덕에 몬스터가 먼저 쓰러져 B 를 거의 못 때린다 →
  // A 는 쉬고 B 혼자 싸우는 동안 몬스터가 B 를 때린 타격이 B 에게 전달되는지 본다
  A.auto = false;
  for (let f = 0; f < 3 * 3600 && strikes === 0; f++) {
    A.step();
    B.step();
    A.applyHunterState('b', B.netState());
    B.applyHunterState('a', A.netState());
    if (f % 6 === 0) B.applyMonsters(A.netMonsters());
    for (const h of A.strikeOut.splice(0)) if (h.to === 'b') { strikes++; B.receiveStrike(h); }
    for (const h of B.hitOut.splice(0)) if (h.to === 'a') { hits++; A.receiveHunterHit('b', h); }
    for (const k of A.killOut.splice(0)) { kills++; if (k.who.includes('b')) bKillMsgs++; B.receiveKill(k); }
    B.killOut.length = 0;
    A.hitOut.length = 0;
  }
  B.applyMonsters(A.netMonsters());
  const sameIds = A.monsters.map((m) => m.id).sort().join(',') === B.monsters.map((m) => m.id).sort().join(',');
  const ok = A.isHost && !B.isHost && sameIds && hits > 0 && strikes > 0 && B.profile.kills > 0 && A.profile.kills > 0 && bKillMsgs > 0;
  console.log(`${ok ? 'PASS' : 'FAIL'}  shared dimension (A 처치 ${A.profile.kills}, B 처치 ${B.profile.kills}, B→A 타격 ${hits}, 몬스터→B ${strikes}, 처치 알림 ${kills}, 같은 몬스터 ${sameIds})`);
  if (!ok) process.exitCode = 1;

  // A 가 나갔다: B 가 받은 장면에서 이어서 몬스터를 계산한다
  B.removeHunter('a');
  const before = B.profile.kills;
  for (let f = 0; f < 3 * 3600; f++) B.step();
  const ok2 = B.isHost && B.profile.kills > before && B.monsters.length > 0;
  console.log(`${ok2 ? 'PASS' : 'FAIL'}  host hand-over (B 가 이어서 계산, 처치 ${before} → ${B.profile.kills}, 몬스터 ${B.monsters.length})`);
  if (!ok2) process.exitCode = 1;
}

// 접속했는데 아직 누가 있는지 모르면 몬스터를 만들지 않는다 (먼저 온 사람 장면을 받아야 하므로)
{
  const w = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), newProfile(), 5, true);
  w.netId = 'z';
  for (let f = 0; f < 120; f++) w.step();
  const waited = w.monsters.length === 0;
  w.netReady = true;
  for (let f = 0; f < 5; f++) w.step();
  const ok = waited && w.monsters.length > 0;
  console.log(`${ok ? 'PASS' : 'FAIL'}  wait for presence before spawning (기다리는 동안 ${waited ? '0' : '있음'}, 확인 후 ${w.monsters.length})`);
  if (!ok) process.exitCode = 1;
}

// 경계 마을: 포탈 앞에서 시작하고, 몬스터는 마을에 들어오지 못하며 마을 안 사람은 쫓지 않는다.
// NPC 에게 말을 걸면 처음엔 첫 인사, 대화를 마치면 만난 사람으로 남고, 여관 주인은 HP 를 채워 준다.
{
  const prof = newProfile();
  const w = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), prof);
  const startIn = inVillage(w.player.x, w.player.z) && !w.auto;
  let intrude = false;
  let hurt = false;
  for (let f = 0; f < 3 * 3600; f++) {
    w.step();
    if (w.monsters.some((m) => inVillage(m.fighter.x, m.fighter.z))) intrude = true;
    if (w.player.hp < w.player.maxHp) hurt = true;
  }
  const noa = VILLAGE_NPCS.find((n) => n.id === 'noa')!;
  w.player.x = noa.x;
  w.player.z = noa.z + 1.2;
  w.step();
  const near = w.hud().npc?.id === 'noa' && w.hud().npc?.met === false;
  const t1 = w.talk();
  w.endTalk();
  const t2 = w.talk();
  w.endTalk();
  const dallae = VILLAGE_NPCS.find((n) => n.id === 'dallae')!;
  w.player.x = dallae.x + 1.2;
  w.player.z = dallae.z;
  w.player.hp = 10;
  w.step();
  w.talk();
  w.endTalk();
  const ok =
    startIn && !intrude && !hurt && near &&
    t1?.first === true && t1.lines.length === noa.first.length &&
    t2?.first === false && t2.lines.length === 1 &&
    w.player.hp === w.player.maxHp && prof.dimension?.met?.includes('noa') === true && prof.dimension?.met?.includes('dallae') === true;
  console.log(`${ok ? 'PASS' : 'FAIL'}  village (시작 ${startIn}, 몬스터 침입 ${intrude}, 마을에서 다침 ${hurt}, 노아 근처 ${near}, 첫 인사 ${t1?.lines.length}줄, 다시 ${t2?.lines.length}줄, 여관 HP ${w.player.hp}/${w.player.maxHp}, 만남 ${prof.dimension?.met})`);
  if (!ok) process.exitCode = 1;
}

// 쓰러지면 마을 포탈 앞에서 깨어난다
{
  const w = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), newProfile());
  w.player.x = 0;
  w.player.z = 0;
  w.player.hp = 0;
  w.player.state = 'ko';
  for (let f = 0; f < 400 && !(w.player.hp > 0); f++) w.step();
  const ok = w.player.hp > 0 && inVillage(w.player.x, w.player.z);
  console.log(`${ok ? 'PASS' : 'FAIL'}  respawn in village (${w.player.x.toFixed(1)}, ${w.player.z.toFixed(1)})`);
  if (!ok) process.exitCode = 1;
}

// 마을 안: 방향키만 = 걷기, Shift(run) = 달리기 (서울과 같이). 사냥터: 늘 달린다
{
  const dist = (run: boolean, inField: boolean) => {
    const w = new FieldWorld({ read: () => ({ move: { x: 1, z: 0 }, run, input: NEUTRAL_INPUT }) }, new AutoHuntController(), newProfile());
    if (inField) {
      w.player.x = -18;
      w.player.z = -2;
    } else w.player.x = -4;
    for (let i = 0; i < 20; i++) w.step();
    const x0 = w.player.x;
    for (let i = 0; i < 30; i++) w.step();
    return w.player.x - x0;
  };
  const walk = dist(false, false);
  const run = dist(true, false);
  const field = dist(false, true);
  const fieldRun = dist(true, true);
  // 서울과 같이 마을·사냥터 모두 방향키 = 걷기, Shift = 달리기
  const ok = walk > 0.5 && run > walk * 1.8 && Math.abs(field - walk) < 0.05 && Math.abs(fieldRun - run) < 0.05;
  console.log(`${ok ? 'PASS' : 'FAIL'}  walk/run like Seoul (30프레임: 마을 걷기 ${walk.toFixed(2)}m · 달리기 ${run.toFixed(2)}m, 사냥터 걷기 ${field.toFixed(2)}m · 달리기 ${fieldRun.toFixed(2)}m)`);
  if (!ok) process.exitCode = 1;
}

// 서울과 같은 전용 기술 키 (R·X·Y): 작은은발소녀만 쓸 수 있다
{
  const pa = newProfile();
  pa.body = 'smallSilverGirl';
  const wa = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), pa);
  for (let i = 0; i < 5; i++) wa.step();
  const used = wa.useSkill('flyingKick');
  wa.step();
  const attacking = wa.player.state === 'attack';
  const wb = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), newProfile());
  const denied = !wb.useSkill('flyingKick') && wb.log.some((l) => l.text.includes('전용 스킬'));
  const ok = used && attacking && denied;
  console.log(`${ok ? 'PASS' : 'FAIL'}  skill keys like Seoul (작은은발소녀 ${used}/${wa.player.state}, 다른 캐릭터 막힘 ${denied})`);
  if (!ok) process.exitCode = 1;
}

// 외곽 길: 북문을 나서도 길 끝(갈림목)까지는 몬스터가 없고, 길 양옆 숲엔 못 들어가며, 길 위 사람은 쫓지 않는다
{
  const spawnsClear = FIELD_SPAWNS.every((sp) => sp.z < OUTSKIRTS_Z - 3);
  // 북문에서 북쪽으로 걸어 길 끝까지 (옆으로 밀어도 숲에 안 들어간다)
  let side = 0;
  const w = new FieldWorld({ read: () => ({ move: { x: side, z: -1 }, run: true, input: NEUTRAL_INPUT }) }, new AutoHuntController(), newProfile());
  w.player.x = 0;
  w.player.z = 21;
  let maxX = 0;
  let reached = false;
  let closest = Infinity;
  for (let f = 0; f < 600 && !reached; f++) {
    side = f % 120 < 60 ? 3 : -3;
    w.step();
    maxX = Math.max(maxX, Math.abs(w.player.x));
    if (onRoad(w.player.x, w.player.z)) for (const m of w.monsters) closest = Math.min(closest, Math.hypot(m.fighter.x - w.player.x, m.fighter.z - w.player.z));
    if (w.player.z < OUTSKIRTS_Z - 0.5) reached = true;
  }
  const roadHud = (() => {
    const w2 = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), newProfile());
    w2.player.x = 0;
    w2.player.z = 12;
    w2.step();
    const a = w2.hud();
    w2.player.z = -4;
    w2.step();
    const b = w2.hud();
    return a.onRoad && !a.inVillage && !b.onRoad && b.zone?.name === '고블린 들판';
  })();
  // 산적을 화나게 한 뒤 길로 도망치면 쫓다가 돌아간다 (길 안으로는 못 들어온다)
  const w3 = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), newProfile());
  w3.step();
  const bandit = w3.monsters.find((m) => m.type.id === 'bandit')!;
  bandit.aggro = true;
  w3.player.x = 0;
  w3.player.z = 9;
  for (let f = 0; f < 240; f++) w3.step();
  const gaveUp = !bandit.aggro && bandit.fighter.z < OUTSKIRTS_Z;
  const ok = spawnsClear && reached && maxX <= ROAD_HALF && closest > 4 && roadHud && gaveUp;
  console.log(`${ok ? 'PASS' : 'FAIL'}  outskirts road (스폰 길 밖 ${spawnsClear}, 길 끝 도착 ${reached}, 최대 |x| ${maxX.toFixed(2)}, 길 위 최근접 몬스터 ${closest.toFixed(1)}m, HUD ${roadHud}, 산적 포기 ${gaveUp})`);
  if (!ok) process.exitCode = 1;
}

// 싸움 자세는 싸울 때만: 외곽 길 · 몬스터 없는 사냥터는 편한 자세, 몬스터 곁이거나 막 싸웠으면 싸움 자세
{
  const w = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), newProfile());
  w.step();
  const at = (x: number, z: number) => {
    w.player.x = x;
    w.player.z = z;
    return w.isCalm(w.player);
  };
  const road = at(0, 12);
  const g = w.monsters.find((m) => m.type.id === 'goblin')!.fighter;
  const nearGob = at(g.x + 2, g.z);
  const empty = at(-20, 4);
  (w as unknown as { lastFightFrame: number }).lastFightFrame = w.frame;
  const afterFight = at(-20, 4);
  for (let i = 0; i < 200; i++) w.step();
  const later = (() => { w.player.x = -20; w.player.z = 4; return w.isCalm(w.player); })();
  const ok = road && !nearGob && empty && !afterFight && later;
  console.log(`${ok ? 'PASS' : 'FAIL'}  fight stance only when fighting (길 ${road}, 고블린 곁 ${!nearGob}, 빈 사냥터 ${empty}, 막 싸움 ${!afterFight}, 3초 뒤 ${later})`);
  if (!ok) process.exitCode = 1;
}

// 몬스터는 자기 사냥 구역 안에 있다: 스폰도 구역 안, 오래 돌아다녀도 구역 안, 쫓다가도 구역을 벗어나면 돌아간다
{
  const inside = (x: number, z: number, id: string, pad: number) => {
    const zn = zoneOf(id as 'goblin');
    return Math.hypot(zn.x - x, zn.z - z) <= zn.r + pad;
  };
  const spawnsIn = FIELD_SPAWNS.every((sp) => inside(sp.x, sp.z, sp.zone, -0.5));
  const trailsClear = FIELD_SPAWNS.every((sp) => trailDist(sp.x, sp.z) > 1.2);
  const zonesApart = HUNT_ZONES.every((a) => HUNT_ZONES.every((b) => a === b || Math.hypot(a.x - b.x, a.z - b.z) > a.r + b.r + 3));
  // 사람이 없는 동안(마을 안) 2분 돌아다녀도 구역 안
  const w = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), newProfile());
  let worst = 0;
  for (let f = 0; f < 60 * 120; f++) {
    w.step();
    for (const m of w.monsters) worst = Math.max(worst, Math.hypot(m.zone.x - m.fighter.x, m.zone.z - m.fighter.z) - m.zone.r);
  }
  // 산적을 화나게 하고 구역 밖 멀리 서 있으면 구역 경계 근처에서 포기한다
  const w2 = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), newProfile());
  w2.step();
  const bandit = w2.monsters.find((m) => m.type.id === 'bandit')!;
  bandit.aggro = true;
  let far = 0;
  for (let f = 0; f < 600; f++) {
    w2.player.x = -3;
    w2.player.z = -26;
    w2.player.hp = w2.player.maxHp;
    w2.step();
    far = Math.max(far, Math.hypot(bandit.zone.x - bandit.fighter.x, bandit.zone.z - bandit.fighter.z) - bandit.zone.r);
  }
  const gaveUp = !bandit.aggro && far < RADIUS_SLACK + 1;
  // HUD: 구역 안이면 그 이름, 오솔길이면 구역 밖
  const w3 = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), newProfile());
  w3.step();
  w3.player.x = -12;
  w3.player.z = -15;
  const hIn = w3.hud().zone?.name;
  w3.player.x = 8.5;
  w3.player.z = -3;
  const hOut = w3.hud().zone;
  const ok = spawnsIn && trailsClear && zonesApart && worst < 0.6 && gaveUp && hIn === '산적 고개' && hOut === null;
  console.log(`${ok ? 'PASS' : 'FAIL'}  monsters stay in zones (스폰 구역 안 ${spawnsIn}, 스폰 길 밖 ${trailsClear}, 구역 떨어짐 ${zonesApart}, 2분 최대 이탈 ${worst.toFixed(2)}m, 산적 포기 ${gaveUp} 최대 ${far.toFixed(1)}m, HUD ${hIn}/${hOut})`);
  if (!ok) process.exitCode = 1;
}

// 강변 갈대밭 (통로 너머 다음 지역): 구역 · 몬스터는 강변 땅 안, Lv.10 전엔 통로가 밀어내고, 넘으면 강변 · 돌아오면 외곽.
// 자동사냥은 지금 있는 맵 몬스터만 노리고, 강변 몬스터도 자기 구역을 벗어나지 않는다
{
  const zonesIn = RIVER_ZONES.every((zn) => inRiverArea(zn.x - zn.r, zn.z - zn.r) && inRiverArea(zn.x + zn.r, zn.z + zn.r));
  const apart = ALL_ZONES.every((a) => ALL_ZONES.every((b) => a === b || Math.hypot(a.x - b.x, a.z - b.z) > a.r + b.r + 3));
  const riverSpawns = FIELD_SPAWNS.filter((sp) => zoneOf(sp.zone).map === 'river');
  const spawnsOk = riverSpawns.length >= 12 && riverSpawns.every((sp) => inRiverArea(sp.x, sp.z) && mapAt(sp.x, sp.z) === 'river');
  // Lv.5: 통로가 밀어낸다
  const low = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), newProfile());
  low.step();
  low.player.x = RIVER_GATE.x;
  low.player.z = RIVER_GATE.z + 0.3;
  low.step();
  const blocked = low.mapId === 'outskirts' && Math.hypot(low.player.x - RIVER_GATE.x, low.player.z - RIVER_GATE.z) > 0.85;
  // Lv.12: 지나가면 강변 통로 앞, 강변 통로로 돌아오면 외곽 통로 앞
  const prof = newProfile();
  prof.level = 12;
  const hi = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), prof);
  hi.step();
  const warp0 = hi.warpSerial;
  hi.player.x = RIVER_GATE.x;
  hi.player.z = RIVER_GATE.z + 0.3;
  hi.step();
  const crossed = hi.mapId === 'river' && hi.warpSerial === warp0 + 1 && hi.hud().map === '강변 갈대밭';
  for (let i = 0; i < 40; i++) hi.step();
  hi.player.x = RIVER_PORTAL.x;
  hi.player.z = RIVER_PORTAL.z - 0.3;
  hi.step();
  const back = hi.mapId === 'outskirts' && Math.hypot(hi.player.x - RIVER_GATE.stand.x, hi.player.z - RIVER_GATE.stand.z) < 1;
  // 강변에서 자동사냥: 강변 몬스터만 잡고, 몬스터는 구역 둘레에 머문다 (돌아가는 몬스터를 쫓아가 띄우면 맞은 만큼 밀려나므로 여유를 둔다)
  const p2 = newProfile();
  p2.level = 13;
  const hunt = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), p2);
  hunt.step();
  hunt.crossPortal('river');
  hunt.auto = true;
  let wrongMap = 0, worst = 0, kills = 0;
  const seen = new Set<number>();
  for (let f = 0; f < 4 * 3600; f++) {
    hunt.step();
    if (hunt.target && hunt.target.zone.map !== 'river') wrongMap++;
    for (const m of hunt.monsters) if (m.zone.map === 'river') worst = Math.max(worst, Math.hypot(m.zone.x - m.fighter.x, m.zone.z - m.fighter.z) - m.zone.r);
    for (const l of hunt.log) if (!seen.has(l.id)) { seen.add(l.id); if (/^(갈대 가재|늪 두꺼비|물안개 귀신|강 이무기) 처치/.test(l.text)) kills++; }
    if (hunt.player.hp <= 0) break;
  }
  const ok = zonesIn && apart && spawnsOk && blocked && crossed && back && wrongMap === 0 && kills >= 3 && worst < RADIUS_SLACK + 4 && RIVER_LEVEL === 10;
  console.log(`${ok ? 'PASS' : 'FAIL'}  river map (구역 땅 안 ${zonesIn}, 떨어짐 ${apart}, 스폰 ${riverSpawns.length} ${spawnsOk}, Lv.5 막힘 ${blocked}, 건너감 ${crossed}, 돌아옴 ${back}, 다른 맵 노림 ${wrongMap}, 강변 처치 ${kills}, 최대 이탈 ${worst.toFixed(2)}m)`);
  if (!ok) process.exitCode = 1;
}
