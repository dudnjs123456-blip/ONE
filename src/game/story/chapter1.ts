import type { ScriptLine } from '../data/prologueScript';
import type { PlayerProfile } from '../core/profile';
import { leanTotal } from '../core/lifeLog';
import { rootsOf } from '../data/characterRoots';

/**
 * 1장 「기운 수련」: 게임처럼 편하게 즐기던 주인공이, 수련 사이사이 터지는 사건들로 그 편한 마음을 하나씩 잃고
 * 마지막에 "이건 게임이 아니야"를 받아들인다. 주인공은 "게임이니까" 를 말로 되풀이하지 않는다 — 행동으로 보여 주고,
 * 현실이 세게 부딪히는 순간(멍 · 로그아웃 · 빈사)에만 짧게 흔들린다. 순수 로직 + 대사 (그리기·미니게임은 FieldView · TrainingGame).
 *
 * 순서 (step):
 *  start   바위의 몸 수련 ① 버티기 (미니게임) → 마지막 한 대는 세게 맞는다
 *  toSeoul 로그아웃하면 서울 내 방: 거울 속 팔에 같은 자리 멍 (사건 A — "햅틱이겠지" 무너짐)
 *  back    바위의 몸 수련 ② 숨 고르기 (미니게임) → 땅이 울리고 포탈이 꺼져 로그아웃이 안 된다 (사건 B — "로그아웃 되잖아")
 *  noa     노아의 근 감정: 서울에서 실제로 해 온 생활(플레이 기록)을 맞힌다 (사건 C — "NPC AI") → 내 근이 정해진다
 *  doha    벤치 옆 낯선 사람 도하: 지하철 마지막 칸으로 온 먼저 온 저편 사람 (사건 D — "다 설정 대사")
 *  order   바위가 직접 의뢰를 맡긴다 (0장 게시판의 「북문 밖 고블린 퇴치 · 보수 은화 세 닢」)
 *  quest   북문 밖 고블린 세 마리 (두 마리째부터 물린다) → 숲에서 떼로 몰려온다 → 빈사 → 근이 처음 깨어나지만
 *          아직 미숙해 다 밀어내지 못한다 → 도하가 흙벽(형 근)으로 구해 준다 → 여관에서 깨어나 기술 이름 짓기 · 바위의 보수 은화 세 닢
 *  badge   촌장 마루의 정식 길드 배지 → "…이건 게임이 아니야"
 *  done
 */

export type RootId = '형' | '력' | '생' | '심' | '공' | '시';
export type Ch1Step = 'start' | 'toSeoul' | 'back' | 'noa' | 'doha' | 'order' | 'quest' | 'badge' | 'done';

export interface Ch1State {
  step: Ch1Step;
  /** 노아가 읽어 낸 내 근 */
  root?: RootId;
  /** 첫 발현에 붙인 이름 */
  skillName?: string;
  /** 고블린 의뢰: 잡은 수 */
  questKills?: number;
  /** 미니게임 점수 (막은 수 · 맞춘 숨) — 지금은 기록만 */
  guard?: number;
  breath?: number;
}

export const QUEST_GOAL = 3;
/** 고블린 의뢰 보수 (은화) — 0장 게시판에 적힌 그대로 */
export const QUEST_REWARD = 3;

export type Ch1SceneId = 'intro' | 'guarded' | 'bruise' | 'breath' | 'quake' | 'read' | 'doha' | 'order' | 'swarm' | 'cornered' | 'tooWeak' | 'rescue' | 'wake' | 'named' | 'badge' | 'final';

export interface Ch1Scene {
  id: Ch1SceneId;
  lines: ScriptLine[];
}

/**
 * 장면이 끝난 뒤 할 일: 미니게임 · 서울로 나가기 · 이름 짓기, 그리고 고블린 떼 연출
 * swarm = 떼에 물려 체력이 바닥 근처로 · burst = 근이 처음 깨어나 둘레를 조금 밀어냄 (미숙) ·
 * rescue = 도하의 흙벽이 솟고 고블린이 물러남 · inn = 암전 뒤 여관 침대에서 깨어남
 */
export interface Ch1After {
  effect?: 'guard' | 'breath' | 'name' | 'exit' | 'swarm' | 'burst' | 'rescue' | 'inn';
  next?: Ch1SceneId;
  step?: Ch1Step;
  /** 받는 은화 (의뢰 보수) */
  coin?: number;
}

const AFTER: Record<Ch1SceneId, Ch1After> = {
  intro: { effect: 'guard', next: 'guarded' },
  guarded: { step: 'toSeoul' },
  bruise: { step: 'back', effect: 'exit' },
  breath: { effect: 'breath', next: 'quake' },
  quake: { step: 'noa' },
  read: { step: 'doha' },
  doha: { step: 'order' },
  order: { step: 'quest' },
  swarm: { effect: 'swarm', next: 'cornered' },
  cornered: { effect: 'burst', next: 'tooWeak' },
  tooWeak: { effect: 'rescue', next: 'rescue' },
  rescue: { effect: 'inn', next: 'wake' },
  wake: { effect: 'name', next: 'named' },
  named: { step: 'badge', coin: QUEST_REWARD },
  badge: { next: 'final' },
  final: { step: 'done' },
};

export function afterScene(id: Ch1SceneId): Ch1After {
  return AFTER[id];
}

/** 장면이 끝났다: 단계를 넘긴다 */
export function finishCh1(s: Ch1State, id: Ch1SceneId): Ch1After {
  const a = AFTER[id];
  if (a.step) s.step = a.step;
  if (a.step === 'quest') s.questKills = 0;
  return a;
}

/** 0장을 마친 사람은 1장을 시작한다 */
export function startCh1(): Ch1State {
  return { step: 'start' };
}

/** 지금 이 NPC 와 이야기하면 나오는 1장 장면 (없으면 평소 대사) */
export function ch1SceneForNpc(npcId: string, s: Ch1State | null, profile: PlayerProfile): Ch1Scene | null {
  if (!s) return null;
  const want: Partial<Record<Ch1Step, [string, Ch1SceneId]>> = {
    start: ['bawi', 'intro'],
    back: ['bawi', 'breath'],
    noa: ['noa', 'read'],
    doha: ['doha', 'doha'],
    order: ['bawi', 'order'],
    badge: ['maru', 'badge'],
  };
  const w = want[s.step];
  return w && w[0] === npcId ? ch1Scene(w[1], s, profile) : null;
}

/** 고블린을 잡았다: 의뢰 중이면 센다. 다 잡은 순간 true (고블린 떼 장면) */
export function countQuestKill(s: Ch1State | null, monsterId: string): boolean {
  if (!s || s.step !== 'quest' || monsterId !== 'goblin') return false;
  const before = s.questKills ?? 0;
  if (before >= QUEST_GOAL) return false;
  s.questKills = before + 1;
  return s.questKills === QUEST_GOAL;
}

/**
 * 다시 접속했을 때 이어서 틀어야 할 장면. 고블린 셋을 다 잡은 뒤 고블린 떼 ~ 이름 짓기 사이에 나갔으면
 * (단계는 아직 'quest' 에 3/3) 도하가 데려다 놓은 여관 침대에서 깨어나는 장면부터 — 그러지 않으면 더 셀 고블린이 없어 1장이 멈춘다
 */
export function resumeCh1Scene(s: Ch1State | null): Ch1SceneId | null {
  return s?.step === 'quest' && (s.questKills ?? 0) >= QUEST_GOAL ? 'wake' : null;
}

/** 로그아웃 버튼을 눌렀을 때: 서울에 다녀오는 차례면 서울 내 방 장면부터 */
export function sceneOnLogout(s: Ch1State | null): Ch1SceneId | null {
  return s?.step === 'toSeoul' ? 'bruise' : null;
}

/** 다음 할 일 (수첩 · 자동진행) */
export function ch1Objective(s: Ch1State | null): { kind: 'npc'; npc: string; label: string } | { kind: 'logout' | 'hunt'; label: string } | null {
  if (!s) return null;
  switch (s.step) {
    case 'start':
      return { kind: 'npc', npc: 'bawi', label: '북문의 바위에게 몸 수련 받기' };
    case 'toSeoul':
      return { kind: 'logout', label: '로그아웃해서 서울 집에 다녀오기' };
    case 'back':
      return { kind: 'npc', npc: 'bawi', label: '바위에게 두 번째 수련 받기' };
    case 'noa':
      return { kind: 'npc', npc: 'noa', label: '노아에게 근 감정 받기' };
    case 'doha':
      return { kind: 'npc', npc: 'doha', label: '벤치 옆 낯선 사람에게 말 걸기' };
    case 'order':
      return { kind: 'npc', npc: 'bawi', label: '북문의 바위에게 의뢰 받기' };
    case 'quest':
      return { kind: 'hunt', label: `북문 밖 고블린 잡기 (${Math.min(s.questKills ?? 0, QUEST_GOAL)}/${QUEST_GOAL})` };
    case 'badge':
      return { kind: 'npc', npc: 'maru', label: '촌장 마루에게 돌아가기' };
    default:
      return null;
  }
}

// ───────────────────────── 근 감정: 서울 생활 기록 → 근

export interface RootReading {
  root: RootId;
  /** 캐릭터에 정해진 부 근 (곁의 정령이 다루는 힘). 생활 기록으로 감정한 사람은 없음 */
  sub?: RootId;
  spirit?: { name: string; kind: string };
  /** 주인공이 놀라는 실제 기록 한마디 */
  fact: string;
  noa: string;
}

/**
 * 서울에서 실제로 해 온 생활(플레이 기록)으로 근을 정한다. 가장 많이 해 온 쪽.
 * 시(時)는 아주 드문 근이라 생활로는 정해지지 않는다 (이야기에서만).
 */
export function readRoot(p: PlayerProfile): RootReading {
  // 캐릭터(직업)마다 근이 정해져 있으면 그 근 (2026-11-28~). 노아는 몸과 곁의 정령을 같이 읽는다
  const fixed = rootsOf(p.body);
  if (fixed) {
    return {
      root: fixed.main,
      sub: fixed.sub,
      spirit: fixed.spirit,
      noa: FIXED_READ[fixed.main],
      fact: FIXED_FACT[fixed.main],
    };
  }
  const fish = Object.values(p.fishing?.dex ?? {}).reduce((a, d) => a + (d?.n ?? 0), 0);
  const shifts = Object.values(p.jobs ?? {}).reduce((a, j) => a + (j?.shifts ?? 0), 0);
  const pets = p.pets?.list?.length ?? 0;
  const friends = Object.values(p.npcs ?? {}).filter((b) => (b as { affinity?: number })?.affinity && (b as { affinity: number }).affinity > 0).length;
  const wins = Object.values(p.cpu?.record ?? {}).reduce((a, r) => a + (r?.w ?? 0), 0);
  const fights = (p.kills ?? 0) + wins * 3;
  // 숫자(누적 기록) + 생활 기록 정리(하루하루 AI 가 매긴 근 기울기 합). 오래 그렇게 살아온 쪽이 이긴다
  const lean = leanTotal(p);
  const LEAN_W = 6;
  const score: [RootId, number][] = [
    ['력', fights + lean.력 * LEAN_W],
    ['공', fish * 3 + lean.공 * LEAN_W],
    ['형', shifts * 4 + lean.형 * LEAN_W],
    ['생', pets * 25 + lean.생 * LEAN_W],
    ['심', friends * 10 + lean.심 * LEAN_W],
  ];
  score.sort((a, b) => b[1] - a[1]);
  const root = score[0][1] > 0 ? score[0][0] : '력';
  switch (root) {
    // 노아는 몸에 밴 흔적을 세어 말하고(숫자까지), 주인공은 그 숫자가 실제 서울 기록과 똑같아서 놀란다
    case '공':
      return { root, fact: `${fish}마리… 한강에서 잡은 거랑 딱 맞아. 그걸 어떻게 알아?`, noa: `손에서 강바람 냄새가 나요. 물가에 앉아 오래 기다렸죠? …물고기 ${fish}마리의 숨이 아직 손끝에 남아 있어요.` };
    case '형':
      return { root, fact: `알바 ${shifts}번… 숫자까지 정확해. 아무한테도 말한 적 없는데.`, noa: `손끝에 일한 흔적이 배어 있어요. 무언가를 나르고, 다듬고… ${shifts}번, 땀이 마를 새 없이 일했네요.` };
    case '생':
      return { root, fact: `우리 집 펫이 ${pets}마리인 것까지… 어떻게 알아?`, noa: `작은 숨결 냄새가 나요. 하나, 둘… 당신이 먹이고 씻겨 온 작은 숨이 ${pets}개 느껴져요.` };
    case '심':
      return { root, fact: `${friends}명… 서울에서 정붙인 사람 수랑 똑같아.`, noa: `당신 안에 다른 사람 목소리가 남아 있어요. ${friends}명… 당신을 기억하는 목소리예요.` };
    default:
      return fights > 0
        ? {
            root: '력',
            fact: `몬스터 ${p.kills ?? 0}마리, 대전 ${wins}번… 그 숫자 그대로야.`,
            noa: `주먹에 오래 겨뤄 온 냄새가 배어 있어요. 쓰러뜨린 게 ${p.kills ?? 0}, 이긴 승부가 ${wins}… 수없이 맞붙어 봤죠?`,
          }
        : {
            root: '력',
            fact: '격투 게임 랭크 올리느라 밤새운 것까지…?',
            noa: '주먹에 오래 겨뤄 온 사람 냄새가 배어 있어요. 화면 너머로 밤새 누군가와 맞붙었죠?',
          };
  }
}

/** 정해진 주 근을 읽을 때 노아의 첫마디와 주인공의 놀람 (지금 정해진 캐릭터는 공뿐, 나머지는 캐릭터가 늘 때 다듬는다) */
const FIXED_READ: Record<Exclude<RootId, '시'>, string> = {
  공: '발끝에 접힌 자국이 있어요. 거리가… 당신이 찰 때마다 한 뼘씩 줄어들어요. 멀고 가까움이 당신 말을 듣는 거예요.',
  력: '주먹에 오래 겨뤄 온 냄새가 배어 있어요. 밀고 치는 힘이 당신 말을 들어요.',
  형: '손끝에 무언가를 빚어 온 흔적이 있어요. 단단한 것들이 당신 말을 들어요.',
  생: '작은 숨결을 돌봐 온 냄새가 나요. 살아 있는 것들이 당신 말을 들어요.',
  심: '당신 안에 다른 사람 목소리가 남아 있어요. 마음들이 당신 말을 들어요.',
};
const FIXED_FACT: Record<Exclude<RootId, '시'>, string> = {
  공: '…발차기할 때마다 거리가 이상하게 짧게 느껴졌던 거, 기분 탓이 아니었어?',
  력: '…주먹이 생각보다 세게 나갔던 거, 기분 탓이 아니었어?',
  형: '…손에 쥔 게 단단하게 느껴졌던 거, 기분 탓이 아니었어?',
  생: '…상처가 빨리 아물던 거, 기분 탓이 아니었어?',
  심: '…사람들 마음이 들리는 것 같던 거, 기분 탓이 아니었어?',
};

export const ROOT_INFO: Record<RootId, { hanja: string; desc: string; color: string; suggest: string }> = {
  형: { hanja: '形', desc: '물질의 뿌리. 만지고 빚고 굳히는 힘.', color: '#e0b25a', suggest: '굳은 손' },
  력: { hanja: '力', desc: '힘과 움직임의 뿌리. 밀고 치고 내달리는 힘.', color: '#ff6a4a', suggest: '첫 주먹' },
  생: { hanja: '生', desc: '생명과 몸의 뿌리. 살리고 북돋는 힘.', color: '#6ad68a', suggest: '돌보는 숨' },
  심: { hanja: '心', desc: '마음과 감각의 뿌리. 느끼고 잇는 힘.', color: '#c08aff', suggest: '마음 울림' },
  공: { hanja: '空', desc: '공간과 거리의 뿌리. 멀고 가까움을 다루는 힘.', color: '#6ac8ff', suggest: '한 걸음 너머' },
  시: { hanja: '時', desc: '시간의 뿌리. 아주 드물다.', color: '#f2f2f2', suggest: '멈춘 순간' },
};

/** 기술 이름: 앞뒤 공백 빼고 1~12자 */
export function cleanSkillName(raw: string): string | null {
  const t = raw.replace(/\s+/g, ' ').trim();
  return t.length >= 1 && t.length <= 12 ? t : null;
}

// ───────────────────────── 대사

export function ch1Scene(id: Ch1SceneId, s: Ch1State, profile: PlayerProfile): Ch1Scene {
  if (id === 'read') {
    const r = readRoot(profile);
    s.root = r.root;
    const info = ROOT_INFO[r.root];
    return {
      id,
      lines: [
        { who: 'noa', text: '몸이 근을 버틸 만큼 단단해졌네요. 자, 손 줘 봐요. 눈 감고.' },
        { who: 'noa', text: '……(노아의 손끝에서 희미한 빛이 번져, 주인공의 손목을 타고 올라온다)' },
        { who: 'noa', text: r.noa },
        { who: 'me', mood: '놀람', face: 'shocked', text: r.fact },
        { who: 'me', mood: '고민', face: 'doubt', text: '…손만 잡았는데. 이걸 어떻게 아는 거지.' },
        { who: 'noa', text: `당신의 근은 「${r.root}(${info.hanja})」. ${info.desc}` },
        ...(r.sub && r.spirit
          ? ([
              { who: 'noa', text: `…그리고 하나 더. 당신 곁에 늘 붙어 다니는 그 ${r.spirit.kind}. 그 아이도 근을 가졌어요. 「${r.sub}(${ROOT_INFO[r.sub].hanja})」. ${ROOT_INFO[r.sub].desc}` },
              { who: 'me', mood: '놀람', face: 'startled', text: `${r.spirit.name}가…? 그냥 따라다니는 줄만 알았는데.` },
              { who: 'noa', text: '둘이 하나예요. 당신이 거리를 접으면, 그 아이가 마음을 흔들어요. 따로 싸우면 반쪽이고, 같이 싸워야 온전해져요.' },
            ] as ScriptLine[])
          : ([{ who: 'noa', text: '근은 그 사람이 살아온 모양대로 피어나요. 그래서 같은 근이라도 사람마다 다 달라요. 오직 당신만의 힘이에요.' }] as ScriptLine[])),
        { who: 'noa', text: '아직은 잠들어 있어요. 정말 필요해지는 순간, 처음으로 깨어날 거예요. 그다음부터는 길들이기 나름이고요.' },
        { who: 'noa', text: '…아, 그리고 여관 쪽 벤치에 있는 사람. 한번 만나 봐요. 당신이랑 같은 데서 왔어요.' },
      ],
    };
  }
  if (id === 'named') {
    const name = s.skillName ?? ROOT_INFO[s.root ?? '력'].suggest;
    return {
      id,
      lines: [
        { who: 'noa', text: `「${name}」… 좋아요. 이제 부르면 대답할 거예요. 아직은 작게지만.` },
        { who: 'noa', text: '오늘 본 것처럼, 깨어났다고 바로 강해지는 건 아니에요. 길들이는 데 시간이 걸려요.' },
        { who: 'bawi', text: '셋은 잡았더군. 의뢰는 의뢰다. 은화 세 닢.' },
        { who: 'bawi', text: '…다음엔 "금방"이란 말은 빼고 나가라.' },
        { who: 'me', mood: '고민', face: 'tired', text: '…네.' },
        { who: 'doha', text: '촌장님이 찾으셔. 몸 좀 추스르고 가 봐.' },
      ],
    };
  }
  return { id, lines: SCRIPTS[id] };
}

const SCRIPTS: Record<Exclude<Ch1SceneId, 'read' | 'named'>, ScriptLine[]> = {
  intro: [
    { who: 'bawi', text: '왔냐. 약속대로 몸부터 만든다.' },
    { who: 'bawi', text: '내가 이 목검을 휘두르면, 막아. 다섯 번이다. 눈 감지 말고, 끝까지 봐.' },
    { who: 'me', mood: '웃음', face: 'confident', text: '막기만 하면 되죠? 이런 거 자신 있어요.' },
  ],
  guarded: [
    { who: 'me', mood: '울음', face: 'hurt', text: '아야야…! 마지막 건 진짜 세게 치셨잖아요. 팔 저려…' },
    { who: 'bawi', text: '일부러 그랬다. 맞아 봐야 아는 것도 있지.' },
    { who: 'bawi', text: '오늘은 여기까지. 서울 집에도 한번 들렀다 와. 몸은 쉬어야 큰다.' },
  ],
  bruise: [
    { who: 'me', mood: '고민', text: '(서울, 내 방. 의자에서 일어나자 팔이 욱신거린다)' },
    { who: 'me', mood: '놀람', face: 'shocked', text: '…멍이 들었어. 목검에 맞은 자리랑 똑같은 데에.' },
    { who: 'me', mood: '울음', face: 'scared', text: '책상에 부딪힌 적도 없는데. …진동 같은 걸로 멍이 들 리가 없잖아.' },
    { who: 'me', mood: '고민', face: 'tired', text: '몸도 무거워. 진짜로 운동한 것처럼.' },
  ],
  breath: [
    { who: 'bawi', text: '멍은 좀 어떠냐.' },
    { who: 'me', mood: '고민', face: 'think2', text: '…서울에서도 그대로였어요. 같은 자리에.' },
    { who: 'bawi', text: '그렇겠지. 오늘은 숨이다.' },
    { who: 'bawi', text: '들이쉴 땐 땅 기운을 발끝부터 끌어올리고, 내쉴 땐 몸 끝까지 보내. 원이 커질 때 들이쉬고, 작아질 때 내쉬어.' },
  ],
  quake: [
    { who: 'me', mood: '놀람', face: 'startled', text: '…어? 땅이 울려.' },
    { who: 'bawi', text: '숙여! 북쪽 틈이 운다!' },
    { who: 'noa', text: '포탈이…! 포탈 빛이 꺼지고 있어요!' },
    { who: 'me', mood: '울음', face: 'panic', text: '로그아웃이… 안 눌려. 왜 안 돼.' },
    { who: 'me', mood: '울음', face: 'sob', text: '나… 못 돌아가는 거야?' },
    { who: 'noa', text: '괜찮아요, 제가 붙잡고 있어요…! 조금만 버텨요…!' },
    { who: 'noa', text: '……휴. 다시 열렸어요. 가끔 이래요. 북쪽 틈이 크게 숨을 쉴 때면.' },
    { who: 'me', mood: '고민', face: 'scared', text: '(손이 떨려. …나가고 싶어도 못 나갈 수가 있구나.)' },
    { who: 'bawi', text: '오늘 수련은 여기까지. 노아, 이 녀석 근 좀 봐 줘라. 이제 몸은 버틸 거다.' },
  ],
  doha: [
    { who: 'doha', text: '…너도 저편에서 왔구나. 처음 왔을 때 표정이네. 아직 반쯤은 놀이 같지?' },
    { who: 'me', mood: '놀람', face: 'curious', text: '…저편? 그쪽도요?' },
    { who: 'doha', text: '나 도하. 서울 사는 대학생이야.' },
    { who: 'doha', text: '난 컴퓨터로 안 왔어. 막차 지하철 마지막 칸에서 졸다가 눈 떴더니 여기였어. 석 달 전에.' },
    { who: 'me', mood: '놀람', face: 'shocked', text: '지하철…? 아무것도 안 켰는데 왔다고요?' },
    { who: 'doha', text: '길은 사람마다 다르게 열린대. 노아가 그러더라. 너는 컴퓨터, 나는 지하철 마지막 칸.' },
    { who: 'doha', text: '나도 처음엔 꿈인 줄 알았어. 그다음엔 몰래카메라. …다 아니더라.' },
    { who: 'doha', text: '여기서 다치면 서울에서도 아파. 여기서 보낸 시간은 서울에서도 똑같이 흘러.' },
    { who: 'doha', text: '쓰러지면 포탈 앞에서 깨어나긴 해. 근데 그게 언제까지 될지는… 아무도 몰라.' },
    { who: 'me', mood: '고민', text: '……' },
    { who: 'doha', text: '아, 바위 아저씨가 너 찾더라. 북문 밖 고블린 의뢰를 맡긴대. 조심해. 걔네도 진짜로 물어.' },
  ],
  order: [
    { who: 'bawi', text: '왔냐. 게시판 봤지? 북문 밖 고블린 셋. 보수는 은화 세 닢.' },
    { who: 'bawi', text: '이번엔 허수아비가 아니다. 진짜로 물고, 진짜로 피가 난다. 몸은 그만큼 만들었으니 해 봐.' },
    { who: 'me', mood: '웃음', face: 'cheer', text: '셋이요? 금방 다녀올게요.' },
    { who: 'bawi', text: '…그 "금방"이란 말, 돌아와서도 하나 보자. 겁나면 그냥 돌아와. 그것도 실력이다.' },
  ],
  swarm: [
    { who: 'me', mood: '고민', face: 'tired', text: '…셋. 끝났다. 두 번째부터 계속 물렸네. 팔이 화끈거려.' },
    { who: 'me', mood: '놀람', face: 'startled', text: '(숲 쪽 덤불이 흔들린다. 하나, 둘… 더 나온다)' },
    { who: 'me', mood: '놀람', face: 'scared', text: '…셋이라고 했잖아.' },
  ],
  cornered: [
    { who: 'me', mood: '울음', face: 'hurt', text: '(다리를 물려 넘어졌다. 사방에서 이빨 소리)' },
    { who: 'me', mood: '울음', face: 'scared', text: '…일어나야 하는데. 다리가 안 움직여.' },
    { who: 'me', mood: '고민', face: 'determined', text: '(…밀어내. 저리 가.)' },
  ],
  tooWeak: [
    { who: 'me', mood: '놀람', face: 'shocked', text: '(몸 안에서 뭔가 터져 나왔다. 둘레 고블린이 밀려났다)' },
    { who: 'me', mood: '울음', face: 'tired', text: '…근데, 또 와. 숨이 안 돼.' },
  ],
  rescue: [
    { who: 'doha', text: '엎드려 있어!' },
    { who: 'me', mood: '놀람', face: 'startled', text: '(땅이 솟아올라 흙벽이 앞을 막는다. 벽 너머에서 고블린 비명)' },
    { who: 'doha', text: '…괜찮아? 혼자 나가면 어떡해. 여기 고블린은 떼로 다녀.' },
    { who: 'me', mood: '울음', face: 'sob', text: '…도하.' },
    { who: 'doha', text: '말하지 마. 업힐 수 있지? 마을까지 가자.' },
  ],
  wake: [
    { who: 'me', mood: '고민', face: 'tired', text: '(여관 침대. 처음 깨어났던 그 자리다. 팔과 다리에 붕대가 감겨 있다)' },
    { who: 'doha', text: '깼네. 달래 씨가 약 발라 줬어. 며칠은 쑤실 거야.' },
    { who: 'me', mood: '고민', face: 'think2', text: '…아까 그 벽. 너야?' },
    { who: 'doha', text: '내 근이야. 형(形). 이 정도 하는 데 석 달 걸렸어. 처음엔 나도 맞기만 했어.' },
    { who: 'noa', text: '당신 것도 봤어요. 근이 깨어났어요. 작았지만, 분명히.' },
    { who: 'noa', text: '처음 피어난 힘엔 이름을 붙여 줘요. 이름이 있어야 다시 부를 수 있거든요.' },
  ],
  badge: [
    { who: 'maru', text: '왔는가. 몸은 좀 어떤가.' },
    { who: 'maru', text: '살아 돌아왔으니 됐네. 이건 정식 길드 배지일세. 이제 자네는 손님이 아니야.' },
    { who: 'me', mood: '고민', text: '…감사합니다.' },
    { who: 'maru', text: '허허. 처음 왔을 때랑은 눈빛이 다르구먼.' },
  ],
  final: [
    { who: 'me', mood: '고민', face: 'tired', text: '(맞으면 아팠고, 그 멍은 서울까지 따라왔다)' },
    { who: 'me', mood: '고민', text: '(나가고 싶어도 못 나갈 때가 있었고, 모르는 사람이 내 삶을 알고 있었다)' },
    { who: 'me', mood: '고민', face: 'scared', text: '(오늘은, 진짜로 쓰러질 뻔했다)' },
    { who: 'me', mood: '놀람', face: 'doubt', text: '(…멀리 안개 숲 쪽에서, 누군가 지켜보는 시선이 느껴진다)' },
    { who: 'me', mood: '고민', face: 'determined', text: '…이건 게임이 아니야.' },
  ],
};
