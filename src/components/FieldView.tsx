'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { FRAME_MS } from '@/game/core/constants';
import { makeClock } from '@/game/render/clock';
import { FieldWorld, type FieldHudState } from '@/game/core/field';
import { AutoHuntController, DimensionKeyboardController } from '@/game/core/fieldControllers';
import { DIM_ATTACK_KEYS, Keyboard, P1_KEYS, watchPad, watchPadButtons, type KeyMap } from '@/game/core/input';
import { saveProfile, type PlayerProfile } from '@/game/core/profile';
import { FieldRenderer } from '@/game/render/fieldRenderer';
import FieldHud, { GlassBar } from './FieldHud';
import TouchControls, { useIsTouch } from './TouchControls';
import RotateHint, { usePortrait } from './RotateHint';
import SoundToggle from './SoundToggle';
import VibrationToggle from './VibrationToggle';
import PortraitSetPicker from './PortraitSetPicker';
import MusicToggle from './MusicToggle';
import { startBgm, stopBgm } from '@/game/render/bgm';
import { unlockAudioOnInput } from '@/game/render/sfx';
import InventoryPanel from './InventoryPanel';
import { attachZoomControls } from './zoomControls';
import { DimensionLink } from '@/game/net/dimension';
import type { Account } from '@/game/net/auth';
import VillageTalk, { type TalkState } from './VillageTalk';
import DimensionPrologue from './DimensionPrologue';
import StoryDialog, { type DialogLine } from './StoryDialog';
import QuestNotebook from './QuestNotebook';
import Chapter1Panel, { SkillNameModal } from './Chapter1Panel';
import TrainingGame from './TrainingGame';
import GearPanel from './GearPanel';
import { rootsOf } from '@/game/data/characterRoots';
import { ROOT_INFO, ch1Objective, ch1Scene, ch1SceneForNpc, countQuestKill, finishCh1, resumeCh1Scene, sceneOnLogout, startCh1, type Ch1SceneId, type Ch1State } from '@/game/story/chapter1';
import { RESCUE_SCRIPT, type ScriptLine } from '@/game/data/prologueScript';
import { VILLAGE_DUMMY, VILLAGE_NPCS } from '@/game/data/village';
import { MOVES } from '@/game/data/moves';
import { playHit, playWhoosh } from '@/game/render/sfx';
import { sharedGameTime } from '@/game/city/worldClock';
import { finishScene, nextObjective, nextScene, NOTES, scene, sceneForNpc, sceneForSpot, sceneOnArrive, startCh0, wakeScene, type Ch0State, type NoteId, type Scene, type SceneId } from '@/game/story/chapter0';
import { storyPortrait } from '@/game/data/portraits';
import { loadDimensionPlace, saveDimensionPlace } from '@/game/core/lastScreen';
import InnMenuPanel from './InnMenuPanel';
import InnRoomPanel from './InnRoomPanel';
import RoomChestPanel from './RoomChestPanel';
import { isMaster } from '@/game/story/master';

/** 접속 연출 시간 (ms) */
const WARP_MS = 1600;

/** 여관 앞 깨어나는 자리 (프롤로그 구조 · 1장 고블린 떼 뒤) */
const INN_WAKE = { x: -6.7, z: 31.3, fx: -1, fz: -0.25 };
/** 처음 여관에 들어오면: 달래가 2층 내 방 열쇠를 준다 */
const INN_KEY_SCRIPT: ScriptLine[] = [
  { who: 'dallae', text: '아, 왔구나! 잠깐, 이것부터 받아.' },
  { who: 'dallae', text: '2층 객실 열쇠야. 여기 오는 저편 사람들은 다들 방을 하나씩 갖고 있거든. 이제 너도야.' },
  { who: 'me', text: '제 방이요…? 방값은요?' },
  { who: 'dallae', text: '됐어. 북문 밖 몬스터를 막아 주는 걸로 충분해. 침대에서 푹 자고, 욕조에서 씻고, 짐은 보관함에 넣어 둬.' },
  { who: 'dallae', text: '오른쪽 방 계단으로 올라가면 돼. 친구들 방도 구경 갈 수 있으니까 놀러 다녀.' },
];
/** 차원 상호작용 키 (서울의 E 자리를 근 기술이 쓴다) */
const INTERACT_CODE = 'KeyF';
/** 근 기술 칸: Q W E R = 주 근 (R = 궁극기), A S D = 부 근 (주 근을 다 배운 뒤 깨어난다) */
type SkillSlot = 'q' | 'w' | 'e' | 'r' | 'a' | 's' | 'd';
/** 오른쪽 위 둥근 버튼 아이콘 (가는 선 그림) */
function HudIcon({ name }: { name: 'bag' | 'gear' | 'menu' }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden>
      {name === 'bag' && (
        <>
          <path {...p} d="M5 8h14l-1 12H6L5 8z" />
          <path {...p} d="M9 8V6a3 3 0 0 1 6 0v2" />
        </>
      )}
      {name === 'gear' && (
        <>
          <path {...p} d="M14.5 4.5l5 5L9 20H4v-5L14.5 4.5z" />
          <path {...p} d="M12 7l5 5" />
        </>
      )}
      {name === 'menu' && <path {...p} d="M5 7h14M5 12h14M5 17h14" />}
    </svg>
  );
}

const SKILL_SLOTS: { id: SkillSlot; key: string; sub: boolean; locked: string }[] = [
  { id: 'q', key: 'Q', sub: false, locked: '주 근 첫 기술은 1장에서 근이 처음 깨어날 때 생겨요' },
  { id: 'w', key: 'W', sub: false, locked: '주 근 방어기 — 첫 기술에 이름을 지은 뒤, 주 근이 정해진 캐릭터만 써요' },
  { id: 'e', key: 'E', sub: false, locked: '주 근 이동기 — 첫 기술에 이름을 지은 뒤, 주 근이 정해진 캐릭터만 써요' },
  { id: 'r', key: 'R', sub: false, locked: '주 근 궁극기 — 첫 기술에 이름을 지은 뒤, 주 근이 정해진 캐릭터만 써요' },
  { id: 'a', key: 'A', sub: true, locked: '부 근 — 주 근 기술을 다 배운 뒤에 깨어나요' },
  { id: 's', key: 'S', sub: true, locked: '부 근 — 주 근 기술을 다 배운 뒤에 깨어나요' },
  { id: 'd', key: 'D', sub: true, locked: '부 근 — 주 근 기술을 다 배운 뒤에 깨어나요' },
];
const SKILL_CODES = ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyA', 'KeyS', 'KeyD'] as const;
/** 첫 발현 기술 재사용 대기 */
const SKILL_COOLDOWN_MS = 10_000;
/** 공 Q 「한 걸음 너머」(작은은빛소녀): 주공격기라 자주 쓴다 */
const FOLD_COOLDOWN_MS = 4_000;
/** 공 W 「접힌 틈」: 흘리면 Q 대기가 절반. 이름은 2장 바위 수련에서 직접 짓기 전까지 임시 (docs/roots/smallSilverGirl.md) */
const WARD_COOLDOWN_MS = 8_000;
const WARD_NAME = '접힌 틈';
/** 공 E 「건너뛰기」 (이름은 임시) */
const HOP_COOLDOWN_MS = 6_000;
const HOP_NAME = '건너뛰기';
/** 공 R 「접힌 하늘」(작은은빛소녀 궁극기): 둘레 적을 끌어모아 다섯 번 찬다 */
const SKY_COOLDOWN_MS = 60_000;
const SKY_NAME = '접힌 하늘';
/** 심 A S D (작은은빛소녀의 서리): 홀림 · 환영 · 읽기 (docs/roots/smallSilverGirl.md). 지금은 Q 이름을 지으면 함께 열린다 */
const HOLD_COOLDOWN_MS = 12_000;
const HOLD_NAME = '홀림';
const MIRAGE_COOLDOWN_MS = 15_000;
const MIRAGE_NAME = '환영';
const READ_COOLDOWN_MS = 20_000;
const READ_NAME = '읽기';
/** 기술 칸 설명 (작은은빛소녀) */
const FOLDER_TIPS: Record<SkillSlot, string> = {
  q: '거리를 접어 앞의 적을 차고, 서리가 홀린다 · 연계: A 여우 사냥 · S 그림자 발 · D 끊어 차기',
  w: '앞에서 오는 공격을 옆으로 흘리고 환영을 남긴다 · 흘리면 Q 대기 절반 · 연계: A 눈 맞춤 · S 되비침 · D 되받기',
  e: '누른 방향으로 6m 순간이동하고, 도착한 둘레의 적이 서리 꼬리에 움찔한다 · 연계: A 꼬리 잡기 · S 자리 바꾸기 · D 비켜 읽기',
  r: '둘레 7m 적을 앞으로 끌어모아 별 모양으로 다섯 번 찬다 · 쓰는 동안 맞지 않는다',
  a: '서리가 앞의 적 하나를 2초 동안 멈춰 세운다 → Q 여우 사냥 · W 눈 맞춤 · E 꼬리 잡기 · S 여우 울타리 · D 속마음 읽기',
  s: '서리가 둘레에 환영 셋을 흩뿌려 적의 공격을 나눈다 (4초) → Q 그림자 발 · W 되비침 · E 자리 바꾸기 · A 환영 눈길 · D 여러 눈',
  d: '서리가 둘레 적의 공격 준비를 미리 보이고 약점을 짚는다 (6초 · 공격 25%↑) → Q 끊어 차기 · W 되받기 · E 비켜 읽기 · A 앞질러 홀림 · S 미끼 놓기',
};
/** 거리를 접는 캐릭터인가 (주 근 공이 정해져 있고, 노아가 공이라고 읽어 줬다) */
function isFolder(c1: Ch1State | null | undefined, body: string | undefined): boolean {
  return c1?.root === '공' && rootsOf(body)?.main === '공';
}
/** 이 칸에 배운 기술 이름 (아직이면 null) */
function skillNameOf(slot: SkillSlot, c1: Ch1State | null | undefined, body: string | undefined): string | null {
  if (!c1?.skillName) return null;
  if (slot === 'q') return c1.skillName;
  if (slot === 'w' && isFolder(c1, body)) return WARD_NAME;
  if (slot === 'e' && isFolder(c1, body)) return HOP_NAME;
  if (slot === 'r' && isFolder(c1, body)) return SKY_NAME;
  if (slot === 'a' && isFolder(c1, body)) return HOLD_NAME;
  if (slot === 's' && isFolder(c1, body)) return MIRAGE_NAME;
  if (slot === 'd' && isFolder(c1, body)) return READ_NAME;
  return null;
}
/** 터치: 방향 패드 + 공격 한 버튼(Ctrl) + 점프 */
const DIM_TOUCH_KEYS: KeyMap = { ...P1_KEYS, buttons: [DIM_ATTACK_KEYS[0], DIM_ATTACK_KEYS[0], DIM_ATTACK_KEYS[0], DIM_ATTACK_KEYS[0]] };

/**
 * 다른 차원: 서울 집 컴퓨터로 접속하는 사냥터. 로그인했으면 같은 차원에 들어온 사람들과 같은 몬스터를 본다.
 * 로그아웃하면 서울 집 컴퓨터 앞으로 돌아간다.
 */
/**
 * 차원 들어가기: 처음이면 프롤로그(게임이라 믿고 안개 숲에 접속 → 그림자에게 쫓기며 게임 화면이 꺼짐 → 벼랑에서 뛰어내림)를 먼저 보고,
 * 벼랑 밑에서 구해진 채 경계 마을에서 깨어난다. 그다음부턴 바로 마을 포탈 앞.
 */
export default function FieldView(props: { profile: PlayerProfile; account?: Account | null; onExit: () => void }) {
  const { profile } = props;
  const [prologue, setPrologue] = useState(() => !profile.dimension?.prologue);
  // 마스터 계정이 0장 처음을 골랐으면 프롤로그 직후처럼 구조 장면부터 (story/master)
  const [intro, setIntro] = useState(() => !!profile.dimension?.replayRescue);
  if (prologue)
    return (
      <DimensionPrologue
        profile={profile}
        playerName={props.account?.username}
        onExit={props.onExit}
        onDone={() => {
          profile.dimension = { visits: profile.dimension?.visits ?? 0, ...profile.dimension, prologue: true };
          saveProfile(profile);
          setIntro(true);
          setPrologue(false);
        }}
      />
    );
  return <DimensionField {...props} intro={intro} />;
}

function DimensionField({ profile, account = null, onExit, intro = false }: { profile: PlayerProfile; account?: Account | null; onExit: () => void; intro?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const worldRef = useRef<FieldWorld | null>(null);
  const [hud, setHud] = useState<FieldHudState | null>(null);
  const [paused, setPaused] = useState(false);
  const [inventory, setInventory] = useState(false);
  /** 차원 장비창 (T) · 무구 노점 앞에서 E 면 노점 탭으로 */
  const [gearUi, setGearUi] = useState<{ shop: boolean } | null>(null);
  const gearUiRef = useRef(gearUi);
  gearUiRef.current = gearUi;
  /** 달빛 여관: 객실 고르기(계단) · 내 방 보관함 */
  const [lodgeUi, setLodgeUi] = useState<'rooms' | 'chest' | null>(null);
  const lodgeUiRef = useRef(lodgeUi);
  lodgeUiRef.current = lodgeUi;
  const [warp, setWarp] = useState(true);
  /** 경계 마을 NPC 와 대화 중 */
  const [talk, setTalk] = useState<TalkState | null>(null);
  const talkRef = useRef(talk);
  talkRef.current = talk;
  // 키보드와 화면 터치 버튼이 같은 입력을 쓴다
  const [kb] = useState(() => new Keyboard());
  const touch = useIsTouch();
  const portrait = usePortrait();
  const talkApi = useRef<{
    start: () => void;
    next: () => void;
    close: () => void;
    story: () => void;
    pick: (v: string) => void;
    quest: () => void;
    exit: () => void;
    trained: (score: number) => void;
    named: (name: string) => void;
    skill: (slot: SkillSlot) => void;
  } | null>(null);
  /** 근 기술 칸 (Q W E R = 주 근 · A S D = 부 근)마다 다시 쓸 수 있는 시각 (재사용 대기) */
  const [skillReady, setSkillReady] = useState<Partial<Record<SkillSlot, number>>>({});
  const skillReadyRef = useRef<Partial<Record<SkillSlot, number>>>({});
  /** 재사용 대기 시작 · 끝 (칸 그늘이 시계 방향으로 걷히게) */
  const skillSpanRef = useRef<Partial<Record<SkillSlot, { from: number; to: number }>>>({});
  /** W 로 흘려서 다음 Q 대기가 절반 */
  const quickQRef = useRef(false);
  const [, tickSkill] = useState(0);
  // 재사용 대기 중이면 남은 초를 화면에 다시 그린다
  useEffect(() => {
    const end = Math.max(0, ...Object.values(skillReady));
    if (!end) return;
    const id = window.setInterval(() => {
      tickSkill((n) => n + 1);
      if (performance.now() >= end) window.clearInterval(id);
    }, 100);
    return () => window.clearInterval(id);
  }, [skillReady]);
  /** 이야기 장면 대사 (여러 사람이 번갈아 말한다). scene 이 없으면 구조 장면(RESCUE), 있으면 0장 장면 */
  const [story, setStory] = useState<{ lines: ScriptLine[]; idx: number; scene?: SceneId | `c1:${Ch1SceneId}` | 'innKey'; npc?: string; choices?: { label: string; value: string }[] } | null>(null);
  /** 0장 의문 수첩 (화면 표시용 사본) · 방금 채운 줄 (반짝) · 알림 */
  const [ch0, setCh0] = useState<Ch0State | null>(() => profile.dimension?.ch0 ?? null);
  const [flash, setFlash] = useState<NoteId | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  /** 퀘스트 자동진행 (G): 다음 할 일을 하는 사람에게 알아서 걸어가 말을 걸고, 대사도 저절로 넘긴다 */
  const [questAuto, setQuestAuto] = useState(false);
  const questAutoRef = useRef(questAuto);
  questAutoRef.current = questAuto;
  /** 1장 진행 (화면 표시용 사본) · 수련 미니게임 · 기술 이름 짓기 · 포탈이 꺼진 사건 · 서울 내 방 장면 · 근 폭발 빛 */
  const [ch1, setCh1] = useState<Ch1State | null>(() => profile.dimension?.ch1 ?? null);
  const [training, setTraining] = useState<{ mode: 'guard' | 'breath'; next?: Ch1SceneId; npc?: string } | null>(null);
  const [naming, setNaming] = useState<{ next?: Ch1SceneId } | null>(null);
  const [portalDown, setPortalDown] = useState(false);
  const [seoulCut, setSeoulCut] = useState(false);
  const [burst, setBurst] = useState<{ color: string; key: number } | null>(null);
  const [shaking, setShaking] = useState(false);
  /** 미니게임 · 이름 짓기 창이 떠 있으면 게임 키를 받지 않는다 */
  const overlayRef = useRef(false);
  overlayRef.current = !!training || !!naming;
  const trainingRef = useRef(training);
  trainingRef.current = training;
  const namingRef = useRef(naming);
  namingRef.current = naming;
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;
  const portalDownRef = useRef(portalDown);
  portalDownRef.current = portalDown;
  const storyRef = useRef(story);
  storyRef.current = story;
  /** 찍어 둔 얼굴 ('me' · NPC id → 그림) */
  const [faces, setFaces] = useState<Record<string, string>>({});
  const facesRef = useRef(faces);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  /** 달빛 여관 식당 메뉴 (요리사와 이야기한 뒤) */
  const [menu, setMenu] = useState(false);
  const menuRef = useRef(menu);
  menuRef.current = menu;
  /** 여관 문을 지날 때 잠깐 어두워진다 */
  const [doorFade, setDoorFade] = useState(0);

  useEffect(() => {
    const canvas = canvasRef.current!;
    kb.attach(window);
    const unlock = unlockAudioOnInput();
    startBgm('field');

    const world = new FieldWorld(new DimensionKeyboardController(kb, 0), new AutoHuntController(), profile, Date.now() & 0xffff, !!account);
    worldRef.current = world;
    // 마스터 계정은 피로도 · 배고픔 · 더러움이 없다
    world.setNoNeeds(isMaster(account?.username));
    // 개발 중 화면 점검용 (배포판에는 없다)
    if (process.env.NODE_ENV === 'development') (window as unknown as { __field?: FieldWorld }).__field = world;
    // 로그인했으면 같은 차원에 접속 (서울 동네 접속은 서울 화면을 나오면서 끊겨, 서울에선 내가 사라진다)
    const link = account ? new DimensionLink(world, account) : null;
    link?.start();
    // 접속 횟수만 늘린다 (만난 NPC · 프롤로그 기록은 그대로)
    profile.dimension = { ...profile.dimension, visits: (profile.dimension?.visits ?? 0) + 1 };
    saveProfile(profile);
    const warpTimer = window.setTimeout(() => setWarp(false), intro ? 0 : WARP_MS);
    let storyTimer = 0;
    if (intro) {
      if (profile.dimension?.replayRescue) {
        delete profile.dimension.replayRescue;
        saveProfile(profile);
      }
      // 프롤로그에서 벼랑 아래로 떨어진 뒤: 여관 앞에서 달래가 지켜보는 가운데 깨어난다
      const dallae = world.npcs.find((n) => n.def.id === 'dallae');
      world.player.reset(-6.7, 31.3, -1, -0.25);
      if (dallae) {
        world.talking = dallae;
        dallae.fighter.faceToward(world.player);
      }
      storyTimer = window.setTimeout(() => setStory({ lines: RESCUE_SCRIPT, idx: 0 }), 1500);
    } else {
      // 예전부터 하던 사람도 0장 수첩은 받는다 (북문은 막지 않는다). 서울에 다녀왔으면 마중 장면
      const dim = profile.dimension;
      if (!dim.ch0 && dim.prologue) {
        dim.ch0 = startCh0(dim.visits, false);
        saveProfile(profile);
        setCh0({ ...dim.ch0 });
      }
      // 새로고침 전에 차원 안에 있던 자리 · 체력 그대로 (차원을 나왔다 다시 들어오면 기억이 지워져 포탈 앞)
      const at = loadDimensionPlace(account?.userId ?? null);
      if (at && at.hp > 0) {
        world.player.reset(at.x, at.z, at.fx, at.fz);
        world.player.hp = Math.min(at.hp, world.player.maxHp);
        // 객실 안이었으면 내 방으로 친다
        world.restoreRoomPlace();
        // 내 방 침대에서 자다가 창을 닫았으면 그 침대에서 계속 잔다 (그동안 흐른 실제 시간만큼 쉬었다)
        world.resumeSleep();
      } else if (world.resumeSleep()) {
        // 자는 채로 서울에 갔다 온 게 아니라 자리 기억만 지워진 경우: 그대로 이어 잔다
      } else {
        // 새로고침이 아니라 서울에서 다시 접속했을 때만 (기억해 둔 자리가 없다)
        const arrive = sceneOnArrive(dim.ch0 ?? null, dim.visits);
        if (arrive) storyTimer = window.setTimeout(() => playScene(arrive), WARP_MS + 600);
      }
    }
    {
      const dim = profile.dimension;
      if (dim?.ch0?.done && !dim.ch1) {
        dim.ch1 = startCh1();
        saveProfile(profile);
        setCh1({ ...dim.ch1 });
      }
      // 고블린 떼 ~ 이름 짓기 사이에 나갔으면: 들어오자마자 여관 침대에서 깨어나는 장면부터 (도하가 데려다 놓았다)
      const resume = resumeCh1Scene(dim?.ch1 ?? null);
      if (resume) {
        world.player.reset(INN_WAKE.x, INN_WAKE.z, INN_WAKE.fx, INN_WAKE.fz);
        storyTimer = window.setTimeout(() => playCh1(resume), WARP_MS + 600);
      }
    }
    world.onKill = (monsterId) => {
      const c1 = profile.dimension?.ch1 ?? null;
      if (!c1 || c1.step !== 'quest') return;
      const done = countQuestKill(c1, monsterId);
      saveProfile(profile);
      setCh1({ ...c1 });
      // 세 마리째: 자동사냥을 끄고, 숲에서 고블린 떼가 몰려온다
      if (done) {
        if (world.auto) world.toggleAuto();
        questAutoRef.current = false;
        setQuestAuto(false);
        world.storyShield = true;
        storyTimer = window.setTimeout(() => playCh1('swarm'), 900);
      }
    };
    const savePlace = () => {
      const p = world.player;
      // 쓰러져 있을 땐 저장하지 않는다 (다시 들어오면 마을에서 일어난 것과 같게)
      if (p.hp <= 0) return;
      saveDimensionPlace(account?.userId ?? null, { x: p.x, z: p.z, fx: p.fx, fz: p.fz, hp: p.hp });
    };
    const placeTimer = window.setInterval(savePlace, 2000);
    window.addEventListener('pagehide', savePlace);

    const renderer = new FieldRenderer(canvas);
    if (process.env.NODE_ENV === 'development') (window as unknown as { __fr?: FieldRenderer }).__fr = renderer;
    const detachZoom = attachZoomControls(renderer, 0.2, 2.2);
    const resize = () => renderer.resize(canvas.clientWidth, canvas.clientHeight);
    resize();
    window.addEventListener('resize', resize);

    // Ctrl(기본 공격)을 누른 채 기술 키를 눌러도 브라우저 단축키(Ctrl+R 새로고침 · Ctrl+S 저장 · Ctrl+D 즐겨찾기 등)가 안 뜨게.
    // Ctrl+W(탭 닫기)는 브라우저가 막지 못하게 해 두어서, 차원 안에선 나가기 전에 한 번 묻는다
    const onCtrlCombo = (e: KeyboardEvent) => {
      if (e.ctrlKey && ((SKILL_CODES as readonly string[]).includes(e.code) || e.code === INTERACT_CODE)) e.preventDefault();
      // Tab = 태그 교대 (브라우저가 버튼 사이로 포커스를 옮기지 않게)
      if (e.code === 'Tab') e.preventDefault();
    };
    window.addEventListener('keydown', onCtrlCombo, true);
    const askBeforeLeave = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', askBeforeLeave);

    const onKey = (e: KeyboardEvent) => {
      // 식당 메뉴는 메뉴 창이 키를 받는다 (1장 미니게임 · 이름 짓기 창도)
      if (menuRef.current || overlayRef.current) return;
      // 객실 고르기 · 보관함 창이 떠 있으면 그 창이 키를 받는다 (Esc 로 닫기)
      if (lodgeUiRef.current) return;
      // 장비창: T · Esc 로 닫고, 떠 있는 동안 게임 키는 받지 않는다
      if (gearUiRef.current) {
        if (e.code === 'Escape' || (e.code === 'KeyT' && !e.repeat)) setGearUi(null);
        return;
      }
      // 여관 침대에서 자는 중: 아무 키나 누르면 일어난다 (씻는 중엔 기다린다)
      if (world.sleep) {
        if (!e.repeat) world.wakeUp();
        return;
      }
      if (world.shower) return;
      // 대화 중: F · Enter · Space 다음 줄, Esc 닫기 (게임 키는 대화창이 먹는다)
      const t = talkRef.current;
      // 차원의 상호작용은 F (E 는 주 근 기술). 서울은 키 설정 그대로
      const interact = e.code === INTERACT_CODE;
      const st = storyRef.current;
      if (st) {
        if (e.repeat) return;
        if (st.choices && st.idx + 1 >= st.lines.length) {
          const k = ['Digit1', 'Digit2', 'Digit3'].indexOf(e.code);
          if (k >= 0 && st.choices[k]) pickChoice(st.choices[k].value);
          return;
        }
        if (interact || e.code === 'Enter' || e.code === 'Space') nextStory();
        return;
      }
      if (t) {
        if (e.repeat) return;
        if (e.code === 'Escape') closeTalk();
        else if (interact || e.code === 'Enter' || e.code === 'Space') nextLine();
        return;
      }
      if (e.code === 'KeyG' && !e.repeat) toggleQuestAuto();
      // 태그: Tab 으로 싸우는 캐릭터를 바꾼다 (동료가 있을 때)
      if (e.code === 'Tab' && !e.repeat) world.tag();
      // 차원 키: F = 말 걸기 · 살펴보기, Q W E R = 주 근 기술, A S D = 부 근 기술 (캐릭터 전용 무술 기술은 서울에서만)
      if (interact && !e.repeat) startTalk();
      const slot = SKILL_CODES.indexOf(e.code as (typeof SKILL_CODES)[number]);
      if (slot >= 0 && !e.repeat) {
        e.preventDefault();
        castSkill(SKILL_SLOTS[slot].id);
      }
      if (e.code === 'Escape') setPaused((p) => !p);
      if (e.code === 'KeyZ' && !e.repeat) world.toggleAuto();
      if (e.code === 'KeyI' && !e.repeat) setInventory((v) => !v);
      if (e.code === 'KeyT' && !e.repeat && !talkRef.current && !storyRef.current) setGearUi({ shop: world.nearbyShop() });
    };
    window.addEventListener('keydown', onKey);
    // 패드: Start = 일시정지, Back = 자동사냥
    const unwatchPad = watchPadButtons({ start: () => setPaused((p) => !p), select: () => world.toggleAuto() });

    function startTalk() {
      // 0장: 이 사람과 나눌 이야기가 있으면 그 장면, 살펴볼 곳 앞이면 혼잣말
      const ch = profile.dimension?.ch0 ?? null;
      const near = world.nearbyNpc();
      if (near) {
        const c1 = profile.dimension?.ch1 ?? null;
        const s1 = ch1SceneForNpc(near.def.id, c1, profile);
        if (s1) return playCh1(s1.id, near.def.id);
        const sc = sceneForNpc(near.def.id, ch);
        if (sc) return playScene(sc, near.def.id);
      } else {
        // 여관 2층으로: 객실 계단 앞이면 방 고르기
        if (world.nearStairs()) return setLodgeUi('rooms');
        // 내 방 보관함
        if (world.nearbyInnSpot()?.kind === 'chest') return setLodgeUi('chest');
        // 여관 안: 침대에 눕기 · 샤워하기 · 욕조
        if (world.useInnSpot()) return;
        // 무구 노점: 장비를 은화로 산다
        if (world.nearbyShop()) return setGearUi({ shop: true });
        const sp = world.nearbySpot();
        if (sp && ch) return playScene(sceneForSpot(sp.id));
      }
      const r = world.talk();
      if (r) setTalk({ npc: r.npc, lines: r.lines, idx: 0, first: r.first, portrait: face(r.npc.id) });
    }
    /** 대사창 초상화: 나 · 마을 사람 얼굴을 장면에서 찍어 둔다 (한 번 찍으면 다시 쓴다) */
    function face(who: string): string | null {
      const got = facesRef.current[who];
      if (got) return got;
      const f = who === 'me' ? world.player : world.npcs.find((n) => n.def.id === who)?.fighter;
      const shot = f ? renderer.portraitOf(f) : null;
      if (shot) {
        facesRef.current = { ...facesRef.current, [who]: shot };
        setFaces(facesRef.current);
      }
      return shot;
    }
    /** 지금 자동진행이 따라갈 일: 0장 필수 순서, 그다음 1장 */
    function currentGoal(): { kind: 'npc'; npc: string } | { kind: 'logout' | 'hunt' } | null {
      const o0 = nextObjective(profile.dimension?.ch0 ?? null);
      if (o0) return { kind: 'npc', npc: o0.npc };
      const o1 = ch1Objective(profile.dimension?.ch1 ?? null);
      return o1 ? (o1.kind === 'npc' ? { kind: 'npc', npc: o1.npc } : { kind: o1.kind }) : null;
    }
    function toggleQuestAuto() {
      const g = currentGoal();
      if (!questAutoRef.current && g?.kind === 'logout') {
        world.addLog('지금은 로그아웃해서 서울 집에 다녀올 차례예요');
        return;
      }
      const on = !questAutoRef.current && !!g;
      questAutoRef.current = on;
      setQuestAuto(on);
      if (!on) world.stopQuestWalk();
      world.addLog(on ? '퀘스트 자동 진행 ON (방향키를 누르면 멈춰요)' : '퀘스트 자동 진행 OFF');
    }
    /** 자동진행: 할 일이 없으면 다음 사람에게 걸어가고, 도착하면 말을 건다 */
    function stepQuestAuto() {
      if (world.questCancelled) {
        world.questCancelled = false;
        questAutoRef.current = false;
        setQuestAuto(false);
        return;
      }
      if (!questAutoRef.current || storyRef.current || talkRef.current || pausedRef.current) return;
      if (world.questArrived) {
        world.questArrived = null;
        startTalk();
        return;
      }
      if (world.questPath) return;
      const g = currentGoal();
      if (!g || g.kind === 'logout') {
        questAutoRef.current = false;
        setQuestAuto(false);
        return;
      }
      // 고블린 의뢰: 자동사냥을 켜 둔다
      if (g.kind !== 'npc') {
        if (!world.auto && !world.gateLocked) world.toggleAuto();
        return;
      }
      world.walkToNpc(g.npc);
    }
    function playCh1(id: Ch1SceneId, npc?: string) {
      const c1 = profile.dimension?.ch1;
      if (!c1) return;
      if (npc) world.holdNpc(npc);
      // 이야기 장면은 주인공 몫 (동료가 나와 있으면 주인공으로)
      world.forceMe();
      const sc = ch1Scene(id, c1, profile);
      if (id === 'quake') {
        // 땅이 울리고 포탈 빛이 꺼진다: 장면이 끝날 때까지 로그아웃이 안 된다
        setPortalDown(true);
        setShaking(true);
        renderer.setPortalDown(true);
        window.setTimeout(() => setShaking(false), 2600);
      }
      setStory({ lines: sc.lines, idx: 0, scene: `c1:${id}`, npc });
    }
    function endCh1(id: Ch1SceneId, npc?: string) {
      const c1 = profile.dimension?.ch1;
      if (!c1) return world.endTalk();
      const a = finishCh1(c1, id);
      if (a.coin) world.giveCoin(a.coin, '고블린 의뢰 보수');
      if (id === 'quake') {
        setPortalDown(false);
        renderer.setPortalDown(false);
      }
      saveProfile(profile);
      setCh1({ ...c1 });
      if (a.effect === 'guard' || a.effect === 'breath') return setTraining({ mode: a.effect, next: a.next, npc });
      if (a.effect === 'name') return setNaming({ next: a.next });
      if (a.effect === 'swarm') {
        // 고블린 떼에 물린다: 체력이 바닥 근처로 (이야기 동안은 쓰러지지 않는다)
        const p = world.player;
        world.storyShield = true;
        p.hp = Math.max(1, Math.round(p.maxHp * 0.15));
        [0, 260, 520].forEach((t) => window.setTimeout(() => playHit('hit', true, 0.9), t));
        setBurst({ color: '#b3202a', key: Date.now() });
        setShaking(true);
        window.setTimeout(() => setShaking(false), 900);
        storyTimer = window.setTimeout(() => a.next && playCh1(a.next), 1300);
        return;
      }
      if (a.effect === 'burst') {
        // 근이 처음 깨어난다. 아직 미숙해서 바로 둘레만 조금 밀어낸다
        const info = ROOT_INFO[c1.root ?? '력'];
        world.rootBurst(`${c1.root ?? '력'}(${info.hanja})`, 2.6);
        playHit('counter', true, 0.7);
        setBurst({ color: info.color, key: Date.now() });
        setShaking(true);
        window.setTimeout(() => setShaking(false), 600);
        storyTimer = window.setTimeout(() => a.next && playCh1(a.next), 1400);
        return;
      }
      if (a.effect === 'rescue') {
        // 도하의 흙벽(형 근): 땅이 솟고 고블린이 멀리 물러난다
        world.rootBurst('흙벽', 14);
        playHit('block', true, 1);
        setBurst({ color: ROOT_INFO['형'].color, key: Date.now() });
        setShaking(true);
        window.setTimeout(() => setShaking(false), 700);
        storyTimer = window.setTimeout(() => a.next && playCh1(a.next), 1200);
        return;
      }
      if (a.effect === 'inn') {
        // 암전 → 도하가 업어 데려간 여관 침대에서 깨어난다
        setDoorFade((v) => v + 1);
        window.setTimeout(() => {
          const p = world.player;
          p.reset(INN_WAKE.x, INN_WAKE.z, INN_WAKE.fx, INN_WAKE.fz);
          p.hp = Math.round(p.maxHp * 0.5);
          world.storyShield = false;
        }, 350);
        storyTimer = window.setTimeout(() => a.next && playCh1(a.next), 1500);
        return;
      }
      if (a.effect === 'exit') {
        // 서울 내 방: 몸이 진짜로 운동한 것처럼 피곤하다
        world.endTalk();
        profile.life.fatigue = Math.min(100, profile.life.fatigue + 15);
        saveProfile(profile);
        onExitRef.current();
        return;
      }
      if (a.next) return playCh1(a.next, npc);
      world.endTalk();
    }
    /** 로그아웃: 포탈이 꺼져 있으면 안 되고, 1장에서 서울에 다녀올 차례면 서울 내 방 장면부터 */
    function tryExit() {
      if (portalDownRef.current) {
        world.addLog('⚠ 연결이 끊겼어요… 로그아웃이 안 돼요');
        return;
      }
      const cut = sceneOnLogout(profile.dimension?.ch1 ?? null);
      if (cut && !storyRef.current) {
        setPaused(false);
        setSeoulCut(true);
        playCh1(cut);
        return;
      }
      onExitRef.current();
    }
    function trained(score: number) {
      const t = trainingRef.current;
      setTraining(null);
      const c1 = profile.dimension?.ch1;
      if (c1 && t) {
        if (t.mode === 'guard') c1.guard = score;
        else c1.breath = score;
        saveProfile(profile);
      }
      if (t?.next) playCh1(t.next, t.npc);
      else world.endTalk();
    }
    function named(name: string) {
      const n = namingRef.current;
      setNaming(null);
      const c1 = profile.dimension?.ch1;
      if (c1) {
        c1.skillName = name;
        saveProfile(profile);
        setCh1({ ...c1 });
        world.addLog(`첫 발현 「${name}」`);
      }
      if (n?.next) playCh1(n.next, 'noa');
    }
    function playScene(sc: Scene, npc?: string) {
      if (npc) world.holdNpc(npc);
      world.forceMe();
      setStory({ lines: sc.lines, idx: 0, scene: sc.id, npc, choices: sc.choices });
    }
    function nextStory() {
      const s = storyRef.current;
      if (!s) return;
      if (s.idx + 1 < s.lines.length) return setStory({ ...s, idx: s.idx + 1 });
      // 마지막 줄에 선택지가 있으면 고를 때까지 기다린다
      if (s.choices) return;
      endStory();
    }
    function pickChoice(value: string) {
      const s = storyRef.current;
      if (!s || s.idx + 1 < s.lines.length) return;
      endStory(value);
    }
    function endStory(choice?: string) {
      const s = storyRef.current;
      if (!s) return;
      storyRef.current = null;
      setStory(null);
      // 달래가 준 2층 내 방 열쇠
      if (s.scene === 'innKey') {
        world.claimRoom();
        saveProfile(profile);
        return;
      }
      if (s.scene?.startsWith('c1:')) return endCh1(s.scene.slice(3) as Ch1SceneId, s.npc);
      if (!s.scene) {
        // 구조 장면 끝: 구해 준 사람과 인사한 것으로 친다 (여관 주인이면 차 한 잔으로 기운도 차린다) → 0장 시작
        world.endTalk();
        const dim = (profile.dimension ??= { visits: 1 });
        dim.ch0 ??= startCh0(dim.visits, true);
        saveProfile(profile);
        setCh0({ ...dim.ch0 });
        const t = sharedGameTime().minutes;
        const hhmm = `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
        storyTimer = window.setTimeout(() => playScene(wakeScene(hhmm)), 500);
        return;
      }
      const ch = profile.dimension?.ch0;
      if (!ch) return world.endTalk();
      const got = finishScene(ch, s.scene as SceneId, choice);
      // 0장을 막 마쳤다: 1장 시작 (도하는 다음 접속부터 마을에 보인다)
      if (ch.done && !profile.dimension!.ch1) {
        profile.dimension!.ch1 = startCh1();
        setCh1({ ...profile.dimension!.ch1 });
      }
      saveProfile(profile);
      setCh0({ ...ch, notes: { ...ch.notes }, clues: [...(ch.clues ?? [])] });
      if (got.length) {
        setFlash(got[0]);
        setToast(`📔 수첩에 적었다: ${got.map((g) => NOTES.find((n) => n.id === g)!.q).join(' · ')}`);
        window.setTimeout(() => setFlash(null), 2400);
        window.setTimeout(() => setToast(null), 3200);
      }
      const nx = nextScene(ch, s.scene as SceneId);
      if (nx === 'bawiHit') {
        // 허수아비 앞에서 한 번 쳐 본다: 주먹은 들어가지만 거의 흔들리지 않는다
        const p = world.player;
        p.x = VILLAGE_DUMMY.x - 0.95;
        p.z = VILLAGE_DUMMY.z + 0.35;
        const dx = VILLAGE_DUMMY.x - p.x;
        const dz = VILLAGE_DUMMY.z - p.z;
        const d = Math.hypot(dx, dz);
        p.fx = dx / d;
        p.fz = dz / d;
        p.queueMove(MOVES.oneTwo);
        for (const [ms, txt] of [[260, '톡'], [560, '반만 닿음…']] as const)
          window.setTimeout(() => {
            playHit('block', false, 0.6);
            world.floatText(VILLAGE_DUMMY.x, 2.1, VILLAGE_DUMMY.z, txt);
          }, ms);
        storyTimer = window.setTimeout(() => playScene(scene('bawiHit'), s.npc), 1500);
        return;
      }
      if (nx) return playScene(scene(nx, ch), s.npc);
      world.endTalk();
    }
    function closeTalk() {
      const service = world.endTalk();
      saveProfile(profile);
      setTalk(null);
      // 요리사와 이야기를 마치면 식당 메뉴
      if (service === 'meal') setMenu(true);
    }
    function nextLine() {
      const t = talkRef.current;
      if (!t) return;
      if (t.idx + 1 < t.lines.length) setTalk({ ...t, idx: t.idx + 1 });
      else closeTalk();
    }
    /**
     * 근 기술 (Q W E R · A S D). 1장에서 첫 발현 기술(Q)에 이름을 지은 뒤부터 쓸 수 있다:
     * 작은은빛소녀(주 근 공)는 Q 거리를 접어 닿는 발차기 「한 걸음 너머」 + 서리의 홀림 (4초), W 「접힌 틈」 흘리기 + 서리의 환영 (8초), E 「건너뛰기」 순간이동 + 서리의 꼬리 (6초), R 「접힌 하늘」 끌어모아 다섯 번 차기 + 서리의 여우불 (60초), 서리의 A 「홀림」 적 하나 멈춰 세우기 (12초) · S 「환영」 환영 셋 (15초) · D 「읽기」 공격 미리 보기 + 약점 (20초),
     * 연계 (서리 기술이 걸려 있는 동안 Q W E — 가장 최근 서리 기술과 이어진다): A → Q 여우 사냥 · W 눈 맞춤 · E 꼬리 잡기, S → Q 그림자 발 · W 되비침 · E 자리 바꾸기, D → Q 끊어 차기 · W 되받기 · E 비켜 읽기,
     * 근이 정해지지 않은 캐릭터는 둘레 몬스터를 밀쳐 내는 근의 빛 (10초). 나머지 칸은 이야기가 나아가면 열린다 (docs/world-rules.md 근 시스템)
     */
    function castSkill(slot: SkillSlot) {
      if (talkRef.current || storyRef.current || world.player.hp <= 0) return;
      // 태그 동료의 근 기술은 마을을 추가할 때 정한다 (지금은 주인공 기술만)
      if (!world.activeMember.isMe) {
        world.addLog(`${world.activeMember.name}: 아직 쓸 수 있는 근 기술이 없어요`);
        return;
      }
      const c1 = profile.dimension?.ch1;
      const name = skillNameOf(slot, c1, profile.body);
      if (!name) {
        world.addLog(SKILL_SLOTS.find((s) => s.id === slot)!.locked);
        return;
      }
      const now = performance.now();
      const ready = skillReadyRef.current[slot] ?? 0;
      if (now < ready) {
        world.addLog(`「${name}」 다시 쓰려면 ${Math.ceil((ready - now) / 1000)}초`);
        return;
      }
      if (slot === 'w') {
        if (!world.foldWard(`「${name}」`)) return;
        playWhoosh(false);
        setReady('w', now + WARD_COOLDOWN_MS);
        return;
      }
      if (slot === 'e') {
        if (!world.foldHop(`「${name}」`)) return;
        playWhoosh(true);
        setReady('e', now + HOP_COOLDOWN_MS);
        return;
      }
      if (slot === 'r') {
        if (!world.foldSky(`「${name}」`)) return;
        playWhoosh(true);
        playHit('counter', true, 0.9);
        setReady('r', now + SKY_COOLDOWN_MS);
        return;
      }
      // 서리(심)가 직접 쓰는 A S D
      if (slot === 'a') {
        if (!world.seoriHold(`「${name}」`)) return;
        playWhoosh(false);
        setReady('a', now + HOLD_COOLDOWN_MS);
        return;
      }
      if (slot === 's') {
        if (!world.seoriMirage(`「${name}」`)) return;
        playWhoosh(true);
        setReady('s', now + MIRAGE_COOLDOWN_MS);
        return;
      }
      if (slot === 'd') {
        if (!world.seoriRead(`「${name}」`)) return;
        playWhoosh(false);
        setReady('d', now + READ_COOLDOWN_MS);
        return;
      }
      const root = c1!.root ?? '력';
      const info = ROOT_INFO[root];
      // 캐릭터에 정해진 주 근이 공이면: 거리를 접어 닿는 발차기 + 서리의 홀림 (docs/roots/smallSilverGirl.md).
      // 그 밖의 근은 아직 첫 발현(둘레를 밀어내는 빛) 그대로
      const fold = isFolder(c1, profile.body);
      if (fold) {
        if (!world.foldKick(`「${name}」`)) return;
        playHit('counter', true, 0.55);
      } else {
        world.rootBurst(`「${name}」`);
        playHit('counter', true, 0.8);
        setBurst({ color: info.color, key: Date.now() });
      }
      setReady('q', now + (fold ? FOLD_COOLDOWN_MS : SKILL_COOLDOWN_MS) * (quickQRef.current ? 0.5 : 1));
      quickQRef.current = false;
    }
    function setReady(slot: SkillSlot, at: number) {
      const prev = skillSpanRef.current[slot];
      const now = performance.now();
      // W 로 남은 대기가 줄면 시작점은 그대로 두고 끝만 당긴다 (그늘이 훌쩍 걷힌다)
      skillSpanRef.current[slot] = prev && prev.to > now ? { from: prev.from, to: at } : { from: now, to: at };
      skillReadyRef.current = { ...skillReadyRef.current, [slot]: at };
      setSkillReady(skillReadyRef.current);
    }
    // W 로 흘렸다: Q 가 대기 중이면 남은 대기를, 아니면 다음에 쓸 Q 의 대기를 절반으로
    world.onWard = () => {
      playHit('block', true, 0.6);
      const now = performance.now();
      const q = skillReadyRef.current.q ?? 0;
      if (q > now) setReady('q', now + (q - now) / 2);
      else quickQRef.current = true;
    };
    talkApi.current = { start: startTalk, next: nextLine, close: closeTalk, story: nextStory, pick: pickChoice, quest: toggleQuestAuto, exit: tryExit, trained, named, skill: castSkill };

    let raf = 0;
    let last = performance.now();
    let acc = 0;
    let lastHudKey = '';
    let lastWarp = world.warpSerial;
    // 성장 정보는 주기적으로 저장 (탭을 그냥 닫아도 대부분 남도록)
    const autosave = window.setInterval(() => saveProfile(profile), 5000);
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(now - last, 250) / 1000;
      acc += dt * 1000;
      last = now;
      let steps = 0;
      while (acc >= FRAME_MS && steps < 5) {
        if (!pausedRef.current) world.step();
        acc -= FRAME_MS;
        steps++;
      }
      if (steps === 5) acc = 0;

      link?.tick(now);
      if (world.warpSerial !== lastWarp) {
        lastWarp = world.warpSerial;
        setDoorFade((v) => v + 1);
      }
      renderer.sync(world, makeClock(world.frame, acc / FRAME_MS, world.hitstop > 0, dt));
      // 대사 중인데 아직 얼굴을 못 찍었으면 (모델을 불러오는 중) 조금씩 다시 찍어 본다
      if (world.frame % 10 === 0) stepQuestAuto();
      // 처음 여관에 들어왔다: 달래가 2층 내 방 열쇠를 준다
      if (world.keyPending && !storyRef.current && !talkRef.current && !menuRef.current && !overlayRef.current) {
        world.keyPending = false;
        setLodgeUi(null);
        const st = { lines: INN_KEY_SCRIPT, idx: 0, scene: 'innKey' as const };
        storyRef.current = st;
        setStory(st);
      }
      if (world.frame % 15 === 0) {
        const s = storyRef.current;
        const t = talkRef.current;
        if (s) for (const who of new Set(s.lines.map((l) => l.who))) if (!facesRef.current[who]) face(who);
        if (t && !t.portrait) {
          const shot = face(t.npc.id);
          if (shot) setTalk({ ...t, portrait: shot });
        }
      }
      const h = world.hud();
      const key = JSON.stringify(h);
      if (key !== lastHudKey) {
        lastHudKey = key;
        setHud(h);
      }
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      window.clearInterval(autosave);
      window.clearInterval(placeTimer);
      window.removeEventListener('pagehide', savePlace);
      window.clearTimeout(warpTimer);
      window.clearTimeout(storyTimer);
      link?.stop();
      // 로그아웃(서울로 돌아감): 여관 침대에서 자던 중이면 일어나서 나간다 (창을 그냥 닫으면 계속 잔다)
      world.leaveBed();
      saveProfile(profile);
      window.removeEventListener('resize', resize);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keydown', onCtrlCombo, true);
      window.removeEventListener('beforeunload', askBeforeLeave);
      unwatchPad();
      kb.detach(window);
      unlock();
      stopBgm();
      detachZoom();
      renderer.dispose();
      worldRef.current = null;
    };
  }, [profile, kb, account, intro]);

  // 퀘스트 자동진행 중엔 대사도 저절로 넘긴다: 글자가 다 찍히고 잠깐 읽을 틈을 준 뒤.
  // 선택지가 하나뿐이면 그것을 고르고, 여럿이면 (마루의 질문처럼) 직접 고를 때까지 기다린다
  useEffect(() => {
    if (!questAuto || !story) return;
    const l = story.lines[story.idx];
    const last = story.idx + 1 >= story.lines.length;
    if (last && story.choices && story.choices.length > 1) return;
    const id = window.setTimeout(
      () => {
        if (last && story.choices?.length === 1) talkApi.current?.pick(story.choices[0].value);
        else talkApi.current?.story();
      },
      l.text.length * 28 + 1500,
    );
    return () => window.clearTimeout(id);
  }, [questAuto, story]);

  // 패드로 일시정지 메뉴: A 계속, B 메인 메뉴 (뜬 직후 0.7초는 무시)
  useEffect(() => {
    if (!paused) return;
    const openedAt = performance.now();
    const ready = () => performance.now() - openedAt > 700;
    return watchPad({ 0: () => ready() && setPaused(false), 1: () => ready() && talkApi.current?.exit() });
  }, [paused]);

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-black">
      <canvas ref={canvasRef} className={`block h-full w-full ${shaking ? 'quake-shake' : ''}`} />
      {hud && <FieldHud hud={hud} onToggleAuto={() => worldRef.current?.toggleAuto()} touch={touch} portrait={portrait} body={profile.body} portraitSet={profile.portraitSet} />}

      {/* 수동 조작일 때만 터치 버튼 (자동사냥 중엔 필요 없음) */}
      {touch && hud && !hud.auto && !hud.dead && !paused && !inventory && !talk && !menu && !lodgeUi && !hud.sleep && hud.shower === null && <TouchControls kb={kb} map={DIM_TOUCH_KEYS} attackOnly />}
      {/* 근 기술 칸: Q W E R (주 근) · A S D (부 근). 배운 칸만 밝다. 누르면 쓴다 (터치도) */}
      {hud && !hud.dead && !paused && !inventory && !talk && !story && !gearUi && !hud.sleep && (
        <div className={`hud-root pointer-events-auto absolute left-1/2 flex -translate-x-1/2 items-end gap-1.5 text-white ${touch ? 'top-14' : 'bottom-5'}`}>
          {hud.party.length > 1 && (
            <button
              title="싸우는 캐릭터 바꾸기 (Tab) — 쓰러지면 다음 캐릭터가 저절로 나와요"
              onClick={() => worldRef.current?.tag()}
              className="hud-skill mr-2 text-[10px] text-sky-100"
              style={{ ['--root' as string]: '#7dd3fc' } as CSSProperties}
            >
              <span className="hud-skill-key">{touch ? '' : 'Tab'}</span>
              <span className="text-base leading-none">⇄</span>
              <span className="mt-0.5 text-[9px] font-semibold">교대</span>
            </button>
          )}
          {SKILL_SLOTS.map((s) => {
            const name = hud.party.find((m) => m.active)?.isMe ? skillNameOf(s.id, ch1, profile.body) : null;
            const learned = !!name;
            const now = performance.now();
            const left = learned ? Math.max(0, Math.ceil(((skillReady[s.id] ?? 0) - now) / 1000)) : 0;
            const span = skillSpanRef.current[s.id];
            const frac = left > 0 && span ? Math.max(0, Math.min(1, (span.to - now) / Math.max(1, span.to - span.from))) : 0;
            const tip = isFolder(ch1, profile.body) ? FOLDER_TIPS[s.id] : '둘레 몬스터를 밀쳐 낸다';
            // 부 근 칸(서리)은 부 근 색
            const root = s.sub ? rootsOf(profile.body)?.sub ?? ch1?.root : ch1?.root;
            const color = root ? ROOT_INFO[root].color : '#ffffff';
            return (
              <button
                key={s.id}
                title={learned ? `${name} (${root}) — ${tip}` : s.locked}
                onClick={() => talkApi.current?.skill(s.id)}
                className={`hud-skill ${learned ? '' : 'locked'} ${s.sub && s.id === 'a' ? 'ml-3' : ''}`}
                style={{ ['--root' as string]: color } as CSSProperties}
              >
                <span className="hud-skill-key">{s.key}</span>
                <span className="mt-2.5 line-clamp-2 max-w-full break-keep px-1 text-center text-[9px] font-semibold leading-[1.15]">{name ?? '🔒'}</span>
                {left > 0 && (
                  <span className="hud-cd hud-num" style={{ ['--p' as string]: frac } as CSSProperties}>
                    {left}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* NPC 가까이: 말 걸기 */}
      {hud?.npc && !talk && !story && !paused && (
        <button
          onClick={() => talkApi.current?.start()}
          className="absolute bottom-32 left-1/2 -translate-x-1/2 hud-btn hud-root !h-10 !px-5 !text-sm !text-white"
        >
          💬 {hud.npc.name} <span className="font-normal text-white/60">({hud.npc.title})</span>
          {!hud.npc.met && <span className="ml-1 text-amber-300">❗</span>} 대화하기{!touch && ' · F'}
        </button>
      )}
      {/* 달빛 여관 문: 걸어 들어가도 되고 눌러도 된다 */}
      {hud?.innDoor && !hud.npc && !hud.innSpot && !talk && !story && !paused && !menu && !lodgeUi && (
        <button
          onClick={() => (hud.innDoor === 'in' ? worldRef.current?.enterInn() : hud.innDoor === 'roomOut' ? worldRef.current?.leaveRoom() : worldRef.current?.leaveInn())}
          className="absolute bottom-44 left-1/2 -translate-x-1/2 hud-btn hud-root !h-10 !px-5 !text-sm !text-white"
        >
          🚪 {hud.innDoor === 'in' ? '달빛 여관 들어가기' : hud.innDoor === 'roomOut' ? '1층으로 내려가기' : '마을로 나가기'}
        </button>
      )}
      {/* 객실 계단: 내 방 · 친구 방 고르기 */}
      {hud?.stairs && !hud.npc && !talk && !story && !paused && !menu && !lodgeUi && (
        <button
          onClick={() => setLodgeUi('rooms')}
          className="absolute bottom-32 left-1/2 -translate-x-1/2 hud-btn hud-root !h-10 !px-5 !text-sm !text-white"
        >
          🗝️ 2층 객실로 올라가기{!touch && ' · F'}
        </button>
      )}
      {/* 달빛 여관: 침대 · 샤워 칸 */}
      {hud?.innSpot && !hud.npc && !talk && !story && !paused && !menu && !lodgeUi && (
        <button
          onClick={() => talkApi.current?.start()}
          className={`hud-btn hud-root absolute bottom-32 left-1/2 !h-10 -translate-x-1/2 !px-5 !text-sm ${hud.innSpot.busy ? '!text-white/45' : '!text-white'}`}
        >
          {{ bed: '🛏️', shower: '🚿', tub: '🛁', chest: '📦' }[hud.innSpot.kind]} {hud.innSpot.busy ? (hud.innSpot.kind === 'bed' ? '다른 사람이 자는 중' : '누가 씻는 중') : hud.innSpot.label}
          {!touch && ' · F'}
        </button>
      )}
      {/* 자는 중: 화면이 어두워지고, 아무 키 · 화면을 누르면 일어난다 */}
      {hud?.sleep && (
        <div
          className={`absolute inset-0 z-20 flex items-end justify-center bg-[#05030f] pb-24 transition-opacity duration-[1500ms] ${hud.sleep.phase === 'sleep' ? 'opacity-80' : 'opacity-30'}`}
          onClick={() => worldRef.current?.wakeUp()}
        >
          {hud.sleep.phase === 'sleep' && (
            <div className="hud-glass hud-root px-6 py-3 text-center text-violet-50">
              <div className="text-2xl">😴 Zzz…</div>
              <div className="mt-1 text-sm text-white/75">
                {Math.floor(hud.sleep.sleptMs / 60_000)}분째 자는 중 · 피로도 {hud.fatigue} · HP {hud.hp}/{hud.maxHp}
              </div>
              <div className="mt-1 text-xs text-white/50">창을 닫아도 계속 자요 · {touch ? '화면을 누르면' : '아무 키나 누르면'} 일어나요</div>
            </div>
          )}
        </div>
      )}
      {/* 씻는 중 */}
      {hud && hud.shower !== null && (
        <div className="hud-glass hud-root pointer-events-none absolute bottom-32 left-1/2 w-64 -translate-x-1/2 px-4 py-2 text-center text-sm font-semibold text-sky-50">
          {hud.room ? '🛁' : '🚿'} 씻는 중… {Math.round(hud.shower * 100)}%
          <div className="mt-1.5">
            <GlassBar value={hud.shower} max={1} color="#7dd3fc" glow="rgba(125,211,252,0.5)" height={4} />
          </div>
        </div>
      )}
      {menu && hud && (
        <InnMenuPanel
          coin={hud.coin}
          hunger={hud.hunger}
          fatigue={hud.fatigue}
          touch={touch}
          onBuy={(id) => {
            const r = worldRef.current?.buyMeal(id) ?? { ok: false, message: '' };
            if (r.ok) saveProfile(profile);
            return r;
          }}
          onClose={() => setMenu(false)}
        />
      )}
      {lodgeUi === 'rooms' && worldRef.current && (
        <InnRoomPanel
          choices={worldRef.current.roomChoices()}
          hasRoom={worldRef.current.hasRoom}
          touch={touch}
          onPick={(owner) => {
            setLodgeUi(null);
            worldRef.current?.enterRoom(owner);
          }}
          onClose={() => setLodgeUi(null)}
        />
      )}
      {lodgeUi === 'chest' && worldRef.current && <RoomChestPanel world={worldRef.current} touch={touch} onClose={() => setLodgeUi(null)} />}
      {/* 여관 문을 지날 때: 잠깐 어두워졌다 밝아진다 */}
      {doorFade > 0 && <div key={doorFade} className="door-fade pointer-events-none absolute inset-0 z-40 bg-black" />}
      {/* 무구 노점 */}
      {hud?.shop && !talk && !story && !paused && !gearUi && (
        <button
          onClick={() => setGearUi({ shop: true })}
          className="absolute bottom-32 left-1/2 -translate-x-1/2 hud-btn hud-root !h-10 !px-5 !text-sm !text-white"
        >
          ⚒️ 무구 노점 둘러보기{!touch && ' · F'}
        </button>
      )}
      {gearUi && worldRef.current && <GearPanel key={String(gearUi.shop)} world={worldRef.current} shop={gearUi.shop} onClose={() => setGearUi(null)} />}
      {/* 0장: 살펴볼 곳 */}
      {hud?.spot && !hud.npc && ch0 && !talk && !story && !paused && (
        <button
          onClick={() => talkApi.current?.start()}
          className="absolute bottom-32 left-1/2 -translate-x-1/2 rounded-full border border-sky-200/50 bg-black/70 px-5 py-2 text-sm font-bold text-sky-100 shadow-lg hover:bg-black/85"
        >
          🔍 {hud.spot.name} 살펴보기{!hud.spot.seen && <span className="ml-1 text-sky-300">❗</span>}
          {!touch && ' · F'}
        </button>
      )}
      {ch1 && !paused && !inventory && <Chapter1Panel ch1={ch1} auto={questAuto} onAuto={() => talkApi.current?.quest()} touch={touch} />}
      {ch0 && !ch1 && !paused && !inventory && (
        <QuestNotebook ch0={ch0} flash={flash} touch={touch} next={nextObjective(ch0)?.label ?? null} auto={questAuto} onAuto={() => talkApi.current?.quest()} />
      )}
      {toast && (
        <div className="note-toast hud-glass hud-root pointer-events-none absolute left-1/2 top-24 -translate-x-1/2 !rounded-full px-5 py-2 text-sm font-semibold text-white">{toast}</div>
      )}
      {/* 1장 사건 A: 로그아웃 직후 서울 내 방 (대사창 뒤 어두운 방) */}
      {seoulCut && (
        <div className="pointer-events-none absolute inset-0 z-30 flex items-start justify-center bg-[#0c0b10] pt-24">
          <div className="text-center">
            <div className="font-mono text-xs tracking-[0.4em] text-white/40">LOGOUT</div>
            <div className="mt-2 text-2xl font-black text-white/80">서울 · 내 방</div>
          </div>
        </div>
      )}
      {/* 1장 사건 E: 근이 처음 터진다 */}
      {burst && <div key={burst.key} className="root-burst pointer-events-none absolute inset-0 z-30" style={{ background: `radial-gradient(circle at 50% 55%, #fff 0%, ${burst.color} 25%, transparent 70%)` }} />}
      {training && <TrainingGame mode={training.mode} onDone={(n) => talkApi.current?.trained(n)} onHit={(b) => !b && playHit('hit', true, 0.8)} touch={touch} />}
      {naming && <SkillNameModal root={ch1?.root ?? '력'} onSubmit={(n) => talkApi.current?.named(n)} />}
      {story && (() => {
        const l = story.lines[story.idx];
        const npc = VILLAGE_NPCS.find((n) => n.id === l.who);
        const line: DialogLine =
          l.who === 'me'
            ? { who: 'me', name: '나', text: l.text, portrait: storyPortrait(profile.body, l.face, l.mood, profile.portraitSet) ?? faces.me ?? null }
            : { who: l.who, name: npc?.name ?? l.who, title: npc?.title, text: l.text, portrait: faces[l.who] ?? null };
        const choices = story.choices?.map((c, i) => ({ label: `${c.label} (${i + 1})`, onPick: () => talkApi.current?.pick(c.value) }));
        return <StoryDialog line={line} idx={story.idx} total={story.lines.length} onNext={() => talkApi.current?.story()} choices={choices} touch={touch} nextLabel={story.scene ? '계속' : '일어나기'} />;
      })()}
      {/* 벼랑에서 떨어진 뒤: 검은 화면이 걷히며 눈을 뜬다 */}
      {intro && <div className="wake-open pointer-events-none absolute inset-0 z-50 bg-black" />}
      {talk && <VillageTalk talk={talk} onNext={() => talkApi.current?.next()} onClose={() => talkApi.current?.close()} touch={touch} />}

      {/* 오른쪽 위: 둥근 유리 아이콘 버튼 (소리 · 음악은 아이콘만) */}
      <div className={`hud-root absolute right-4 top-4 flex items-center gap-1.5 whitespace-nowrap ${touch && portrait ? 'flex-col items-end' : ''}`}>
        <SoundToggle compact className="hud-btn" />
        <MusicToggle compact className="hud-btn" />
        <span className="mx-0.5 h-4 w-px bg-white/15" />
        <button onClick={() => setInventory((v) => !v)} className="hud-btn !px-0" title="가방 (I)" aria-label="가방">
          <HudIcon name="bag" />
        </button>
        <button onClick={() => setGearUi((v) => (v ? null : { shop: !!worldRef.current?.nearbyShop() }))} className="hud-btn !px-0" title="장비 (T)" aria-label="장비">
          <HudIcon name="gear" />
        </button>
        <button onClick={() => setPaused(true)} className="hud-btn !px-0" title="메뉴 (Esc)" aria-label="메뉴">
          <HudIcon name="menu" />
        </button>
        <button
          onClick={() => talkApi.current?.exit()}
          className={`hud-btn !font-bold ${portalDown ? 'animate-pulse cursor-not-allowed !border-rose-400/50 !bg-rose-600/40 !text-rose-100' : '!border-cyan-300/35 !bg-cyan-400/15 !text-cyan-50 hover:!bg-cyan-400/30'}`}
        >
          {portalDown ? '⚠ 연결 끊김' : '로그아웃'}
        </button>
      </div>

      <RotateHint touch={touch} />

      {inventory && <InventoryPanel profile={profile} dimension onClose={() => setInventory(false)} />}

      {/* 접속 연출: 모니터 속으로 빨려 들어간다 */}
      {warp && (
        <div className="dim-warp pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="text-center font-mono text-cyan-100">
            <div className="text-2xl font-black tracking-[0.3em]">CONNECTING</div>
            <div className="mt-2 text-sm text-white/70">차원 접속 중…</div>
          </div>
        </div>
      )}

      {paused && (
        <div className="hud-root absolute inset-0 flex items-center justify-center bg-black/40 backdrop-blur-[3px]">
          <div className="hud-glass flex w-72 flex-col gap-2.5 !rounded-3xl p-6 text-white">
            <div className="hud-label text-center">PAUSED</div>
            <div className="mb-2 text-center text-xl font-bold">일시정지</div>
            <button onClick={() => setPaused(false)} className="rounded-full bg-white py-2.5 font-bold text-slate-900 transition hover:bg-white/85">
              계속하기
            </button>
            <VibrationToggle />
            <PortraitSetPicker profile={profile} />
            <button onClick={() => talkApi.current?.exit()} className="rounded-full border border-white/15 bg-white/5 py-2.5 text-sm hover:bg-white/15">
              로그아웃 (서울 집으로)
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
