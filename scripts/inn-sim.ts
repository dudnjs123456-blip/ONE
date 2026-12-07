// 달빛 여관(게스트하우스) · 은화 검증: npx tsx scripts/inn-sim.ts
import { FieldWorld, SELF_ROOM, clampWalk, type FieldCommand } from '../src/game/core/field';
import { AutoHuntController } from '../src/game/core/fieldControllers';
import { NEUTRAL_INPUT } from '../src/game/core/input';
import { newProfile } from '../src/game/core/profile';
import { MONSTERS } from '../src/game/data/monsters';
import { VILLAGE_NPCS } from '../src/game/data/village';
import {
  CHEST_STAND, INN, INN_BOOTHS, INN_DOOR_OUT, INN_ENTRY, INN_FURNITURE, INN_HALL_Z, INN_MENU, INN_ROOM_DOORS, ROOM, ROOM_BED, ROOM_ENTRY, ROOM_WASH, SHOWER_FRAMES, SLEEP_LIE_FRAMES, SLEEP_WAKE_FRAMES,
  STAIRS_STAND, TUB_STAND, bedStand, boothStand, inInn, inRoom, innRoomAt,
} from '../src/game/data/inn';

let failed = 0;
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${detail}`);
  if (!ok) failed++;
};

/** 방향키를 흉내 내는 컨트롤러 (move 를 바꿔 가며 쓴다) */
function makeWorld() {
  const ctl = { move: null as FieldCommand['move'], buttons: false };
  const w = new FieldWorld({ read: () => ({ move: ctl.move, input: ctl.buttons ? { dir: 5, buttons: [true, false, false, false] } : NEUTRAL_INPUT }) }, new AutoHuntController(), newProfile());
  let now = 1_000_000;
  w.nowMs = () => now;
  return { w, ctl, advance: (ms: number) => (now += ms) };
}
const steps = (w: FieldWorld, n: number) => {
  for (let i = 0; i < n; i++) w.step();
};

// 1) 몬스터를 잡으면 은화를 받는다 (서울 돈 G 는 그대로)
{
  const { w } = makeWorld();
  const gold0 = w.profile.gold;
  (w as unknown as { grantKill: (t: unknown, x: number, z: number) => void }).grantKill(MONSTERS.goblin, 0, 0);
  check('kill pays dimension coin, not Seoul gold', w.coin === MONSTERS.goblin.gold && w.profile.gold === gold0 && w.hud().coin === w.coin && w.hud().session.coin === w.coin, `(은화 ${w.coin}, G ${w.profile.gold})`);
}

// 2) 여관 문으로 걸어 들어가고, 남문으로 걸어 나온다
{
  const { w, ctl } = makeWorld();
  w.player.reset(INN_DOOR_OUT.x + 1.2, INN_DOOR_OUT.z, -1, 0);
  ctl.move = { x: -1, z: 0 };
  let inside = false;
  for (let i = 0; i < 200 && !inside; i++) {
    w.step();
    inside = inInn(w.player.x, w.player.z);
  }
  const warp1 = w.warpSerial;
  const atEntry = Math.hypot(w.player.x - INN_ENTRY.x, w.player.z - INN_ENTRY.z) < 0.5;
  const safe = w.hud().inVillage && w.hud().inInn;
  ctl.move = { x: 0, z: 1 };
  let out = false;
  for (let i = 0; i < 200 && !out; i++) {
    w.step();
    out = !inInn(w.player.x, w.player.z);
  }
  check('walk through inn door in and out', inside && atEntry && safe && out && w.warpSerial === warp1 + 1 && w.player.x > INN_DOOR_OUT.x, `(들어감 ${inside}, 문 앞 ${atEntry}, 안전 ${safe}, 나옴 ${out}, 바깥 x ${w.player.x.toFixed(2)})`);
}

// 3) 방은 벽으로 나뉜다: 욕실에서 식당으로 벽을 뚫고 갈 수 없고, 복도 문으로만 드나든다 · 쓰는 자리 앞은 비어 있다
{
  const f = { x: 96.5, z: 30 }; // 욕실·식당 칸막이 한가운데
  clampWalk(f);
  const wall = Math.abs(f.x - 96.5) > 0.3;
  const g = { x: 99.6, z: INN_HALL_Z }; // 식당 문 (열려 있다)
  clampWalk(g);
  const door = Math.abs(g.x - 99.6) < 0.01 && Math.abs(g.z - INN_HALL_Z) < 0.01;
  const h = { x: 95.8, z: INN_HALL_Z }; // 문 아닌 복도 벽
  clampWalk(h);
  const hallWall = Math.abs(h.z - INN_HALL_Z) > 0.3;
  const rooms = innRoomAt(93, 30) === 'bath' && innRoomAt(99.5, 30) === 'dining' && innRoomAt(105, 30) === 'stairs' && innRoomAt(100, 36) === 'hall';
  const free = (s: { x: number; z: number }) => {
    const p = { ...s };
    clampWalk(p);
    return Math.hypot(p.x - s.x, p.z - s.z) < 0.01;
  };
  const standsFree = INN_BOOTHS.every((b) => free(boothStand(b))) && free(STAIRS_STAND) && free(bedStand(ROOM_BED)) && free(TUB_STAND) && free(CHEST_STAND) && free(ROOM_ENTRY);
  check('rooms are separated by walls (doors only)', wall && door && hallWall && rooms && standsFree && INN_ROOM_DOORS.length === 3, `(칸막이 ${wall}, 문 ${door}, 복도벽 ${hallWall}, 방 ${rooms}, 계단·침대·욕조·보관함 앞 빈자리 ${standsFree}, 가구 ${INN_FURNITURE.length})`);
  check('room is its own walkable place, safe', inRoom(ROOM_ENTRY.x, ROOM_ENTRY.z) && inInn(ROOM_ENTRY.x, ROOM_ENTRY.z) && ROOM.x0 > INN.x1 + 5, '');
}

/** 내 방 열쇠를 받고 방 안 그 자리에 선다 */
function inMyRoom(w: FieldWorld, at: { x: number; z: number } = ROOM_ENTRY) {
  w.claimRoom();
  w.player.reset(STAIRS_STAND.x, STAIRS_STAND.z, 0, 1);
  w.enterRoom(SELF_ROOM);
  w.player.reset(at.x, at.z, 1, 0);
}

// 4) 처음 여관에 들어오면 열쇠 → 계단으로 내 방 → 문으로 나오면 1층 계단 앞
{
  const { w, ctl } = makeWorld();
  w.player.reset(INN_DOOR_OUT.x + 0.6, INN_DOOR_OUT.z, -1, 0);
  w.enterInn();
  const pending = w.keyPending && !w.hasRoom && w.hud().keyPending;
  w.keyPending = false;
  w.player.reset(STAIRS_STAND.x, STAIRS_STAND.z, 0, -1);
  w.step();
  const stairs = w.hud().stairs && w.nearStairs();
  const noKey = !w.enterRoom(SELF_ROOM) && w.keyPending;
  w.claimRoom();
  const got = w.hasRoom && !w.keyPending && Array.isArray(w.profile.dimension?.room?.chest);
  const entered = w.enterRoom(SELF_ROOM) && inRoom(w.player.x, w.player.z) && w.inOwnRoom;
  w.step();
  const hud = w.hud();
  const net = w.netState();
  ctl.move = { x: 0, z: 1 };
  let down = false;
  for (let i = 0; i < 200 && !down; i++) {
    w.step();
    down = !inRoom(w.player.x, w.player.z);
  }
  ctl.move = null;
  const atStairs = Math.hypot(w.player.x - STAIRS_STAND.x, w.player.z - STAIRS_STAND.z) < 0.5 && w.roomOwner === null && w.netState().o === undefined;
  check('first inn visit gives a key; stairs lead to my own room', pending && stairs && noKey && got && entered && hud.room?.mine === true && net.o === w.myId && down && atStairs,
    `(열쇠 장면 ${pending}, 계단 ${stairs}, 열쇠 전 막힘 ${noKey}, 받음 ${got}, 내 방 ${entered}, 보내는 방 ${net.o}, 내려옴 ${down}/${atStairs})`);
}

// 5) 내 방 침대에서 자기 (공짜): 실제 시간만큼 피로 회복 → 아무 키로 일어남 · 방 밖에선 못 잔다
{
  const { w, ctl, advance } = makeWorld();
  const life = w.profile.life;
  life.fatigue = 90;
  life.hunger = 20;
  w.player.reset(INN_ENTRY.x, INN_ENTRY.z, 0, -1);
  const outside = !w.lieDown(0);
  inMyRoom(w, bedStand(ROOM_BED));
  w.step();
  const spot = w.hud().innSpot;
  const lay = w.useInnSpot();
  steps(w, SLEEP_LIE_FRAMES + 5);
  const asleep = w.sleep?.phase === 'sleep' && w.profile.dimension?.sleep?.bed === 0 && w.restAmount === 1;
  const net = w.netState();
  advance(60 * 60_000); // 실제 1시간
  steps(w, 70);
  const rested = life.fatigue < 45 && life.fatigue > 35 && life.hunger > 27;
  ctl.buttons = true;
  w.step();
  ctl.buttons = false;
  const waking = w.sleep?.phase === 'wake' && !w.profile.dimension?.sleep;
  steps(w, SLEEP_WAKE_FRAMES + 2);
  const up = w.sleep === null;
  check('sleep free in my own bed, in real time, wake on key', outside && spot?.kind === 'bed' && lay && asleep && net.b === 0 && net.r === 1 && net.o === w.myId && rested && waking && up && w.coin === 0,
    `(밖에선 막힘 ${outside}, 눕기 ${lay}, 잠듦 ${asleep}, 피로 90→${life.fatigue.toFixed(1)}, 배고픔 20→${life.hunger.toFixed(1)}, 깸 ${waking}/${up}, 은화 ${w.coin})`);
}

// 6) 창을 닫았다 다시 켜도 내 방 침대에서 계속 잔다 · 예전 공용 침대에서 자던 사람도 내 방에서 이어 잔다
{
  const { w, advance } = makeWorld();
  w.profile.life.fatigue = 95;
  inMyRoom(w, bedStand(ROOM_BED));
  w.lieDown(0);
  steps(w, SLEEP_LIE_FRAMES + 2);
  const saved = JSON.parse(JSON.stringify(w.profile));
  const w2 = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), saved);
  let now = 1_000_000 + 2 * 3_600_000;
  w2.nowMs = () => now;
  const resumed = w2.resumeSleep();
  const back = w2.sleep?.bed === 0 && w2.inOwnRoom && w2.profile.life.fatigue < 5;
  now += 1000;
  w2.leaveBed();
  const left = !w2.sleep && !w2.profile.dimension?.sleep;
  advance(0);
  const old = newProfile();
  old.dimension = { visits: 3, innFree: true, sleep: { bed: 4, at: 1_000_000 } };
  const w3 = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), old);
  w3.nowMs = () => 1_000_000 + 3_600_000;
  const migrated = w3.resumeSleep() && w3.hasRoom && w3.inOwnRoom && w3.sleep?.bed === 0;
  check('sleep continues after closing the window (old saves move to my room)', resumed && back && left && migrated, `(이어 자기 ${resumed}, 2시간 뒤 피로 ${w2.profile.life.fatigue.toFixed(1)}, 로그아웃 ${left}, 예전 저장 ${migrated})`);
}

// 6-2) 친구 방 구경: 같은 방에 있는 사람끼리만 보이고, 남의 방 침대 · 욕조 · 보관함은 못 쓴다 · 1층 샤워 칸은 같이 쓴다
{
  const { w } = makeWorld();
  w.netId = 'me';
  w.claimRoom();
  w.upsertHunter('friend', '친구', 0);
  w.applyHunterState('friend', { ...w.netState(), x: ROOM_ENTRY.x, z: ROOM_ENTRY.z - 1, o: 'friend' });
  const friend = w.hunters.get('friend')!;
  w.player.reset(STAIRS_STAND.x, STAIRS_STAND.z, 0, -1);
  const hiddenFromHall = !w.seesHunter(friend);
  const choices = w.roomChoices();
  const listed = choices.length === 2 && choices[0].mine && choices[1].owner === 'friend' && choices[1].name === '친구의 방';
  const visit = w.enterRoom('friend');
  const seen = w.seesHunter(friend) && w.netState().o === 'friend' && w.hud().room?.name === '친구의 방' && w.hud().room?.mine === false;
  w.profile.life.fatigue = 90;
  w.player.reset(bedStand(ROOM_BED).x, bedStand(ROOM_BED).z, 1, 0);
  w.step();
  const noUse = w.hud().innSpot === null && !w.lieDown(0) && !w.startShower(ROOM_WASH) && !w.storeGear('oakClub').ok;
  w.leaveRoom();
  w.enterRoom(SELF_ROOM);
  const notInMine = !w.seesHunter(friend);
  w.leaveRoom();
  w.applyHunterState('friend', { ...w.netState(), x: 93, z: 31, w: 0 });
  w.player.reset(boothStand(INN_BOOTHS[0]).x, boothStand(INN_BOOTHS[0]).z, 0, -1);
  const showerBusy = w.seesHunter(friend) && !w.startShower(0);
  check('visit friends\' rooms (view only); each room sees only its own guests', hiddenFromHall && listed && visit && seen && noUse && notInMine && showerBusy,
    `(1층에서 안 보임 ${hiddenFromHall}, 목록 ${listed}, 놀러 감 ${visit}/${seen}, 남의 것 못 씀 ${noUse}, 내 방에선 안 보임 ${notInMine}, 샤워 칸 공유 ${showerBusy})`);
}

// 6-3) 보관함: 가방 장비를 맡기고 꺼낸다 · 욕조에서 씻는다
{
  const { w } = makeWorld();
  inMyRoom(w, CHEST_STAND);
  w.profile.dimension!.gear = { owned: ['oakClub', 'leatherHood'], equipped: {} };
  w.step();
  const spot = w.hud().innSpot?.kind === 'chest';
  const put = w.storeGear('oakClub');
  const stored = put.ok && w.chest.join() === 'oakClub' && w.profile.dimension!.gear!.owned.join() === 'leatherHood';
  const take = w.takeGear('oakClub');
  const back = take.ok && w.chest.length === 0 && w.profile.dimension!.gear!.owned.includes('oakClub');
  w.player.reset(TUB_STAND.x, TUB_STAND.z, 0, -1);
  w.profile.life.dirt = 60;
  w.profile.life.fatigue = 50;
  w.step();
  const tubSpot = w.hud().innSpot?.kind === 'tub';
  const bath = w.useInnSpot() && w.netState().w === ROOM_WASH;
  steps(w, SHOWER_FRAMES + 2);
  const clean = (w.profile.life.dirt ?? 0) < 0.01 && w.profile.life.fatigue < 45;
  check('room chest stores gear; tub washes', spot && stored && back && tubSpot && bath && clean, `(보관함 ${spot}, 맡김 ${stored}, 꺼냄 ${back}, 욕조 ${tubSpot}/${bath}, 깨끗 ${clean} 피로 ${w.profile.life.fatigue.toFixed(1)})`);
}

// 7) 씻기: 더러움 0 · 사냥하면 더러워진다
{
  const { w } = makeWorld();
  const st = boothStand(INN_BOOTHS[1]);
  w.player.reset(st.x, st.z, 0, -1);
  w.profile.life.dirt = 70;
  w.step();
  const spot = w.hud().innSpot;
  const ok1 = w.useInnSpot();
  const hidden = w.netState().w === 1 && w.hud().shower !== null;
  steps(w, SHOWER_FRAMES + 2);
  const clean = (w.profile.life.dirt ?? 0) < 0.01 && w.shower === null;
  w.player.reset(0, 0, 0, -1);
  steps(w, 600);
  const dirty = (w.profile.life.dirt ?? 0) > 0;
  check('shower washes off dirt (dirt builds while out)', spot?.kind === 'shower' && ok1 && hidden && clean && dirty, `(샤워 ${ok1}, 커튼 ${hidden}, 깨끗 ${clean}, 다시 더러워짐 ${dirty})`);
}

// 8) 식당: 보리와 이야기하면 메뉴 → 은화로 사 먹는다 (G 로는 못 산다)
{
  const { w } = makeWorld();
  const bori = VILLAGE_NPCS.find((n) => n.id === 'bori')!;
  w.player.reset(bori.x, bori.z + 1.6, 0, -1);
  clampWalk(w.player);
  w.step();
  const talk = w.talk();
  const service = w.endTalk();
  w.profile.gold = 99999;
  w.profile.life.hunger = 80;
  const noCoin = !w.buyMeal('stew').ok && w.profile.life.hunger === 80 && w.profile.gold === 99999;
  w.profile.dimension!.coin = 50;
  const stew = INN_MENU.find((m) => m.id === 'stew')!;
  const r = w.buyMeal('stew');
  const ate = r.ok && w.coin === 50 - stew.price && w.profile.life.hunger === 80 - stew.hunger;
  check('dining: cook opens menu, meals cost coin only', !!talk && inInn(bori.x, bori.z) && service === 'meal' && noCoin && ate, `(대화 ${!!talk}, 메뉴 ${service}, G 로 못 삼 ${noCoin}, 스튜 ${r.message} · 남은 은화 ${w.coin})`);
}

// 9) 여관 안에선 자동사냥을 못 켜고, 몬스터는 여관 안 사람을 쫓지 않는다
{
  const { w } = makeWorld();
  w.player.reset(INN_ENTRY.x, INN_ENTRY.z, 0, -1);
  w.toggleAuto();
  const noAuto = !w.auto;
  const target = w.nearestHunter(0, 0, true);
  check('inn is safe (no auto, monsters ignore)', noAuto && target === null && INN.x0 > 60, `(자동사냥 ${w.auto}, 쫓을 사람 ${target ? '있음' : '없음'})`);
}

process.exitCode = failed ? 1 : 0;
