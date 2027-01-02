import * as THREE from 'three';
import { pixelRatioFor } from './graphics';
import { mulberry32 } from '../core/controllers';
import { FIELD_HALF, SELF_DECOY, decoyOwner, inSafe, type FieldWorld, type FloatText } from '../core/field';
import type { Fighter } from '../core/fighter';
import { rootsOf } from '../data/characterRoots';
import { FIELD_NORTH, OUTSKIRTS_Z, RIVER_GATE, ROAD_HALF, TRAIL_HALF, TRAIL_SEGMENTS, trailDist, zoneAt } from '../data/outskirts';
import { WIND, cardClumps, finTrees, lumpRocks, type CardSpot, type TreeSpot } from './forestKit';
import { smooth, type FrameClock } from './clock';
import { FloatingTexts, Nameplate, SparkSystem } from './effects';
import { ImpactFx, SwingTrail } from './impactFx';
import { playerLook, type BodyType } from './looks';
import { SLEEPWEAR, wornList } from '../data/fashion';
import { kicking, type Appearance, type CharacterView, type LimbTip } from './mannequin';
import { createCharacter } from './vrmCharacter';
import { headshot } from './portraitShot';
import { checkLeaks, disposeObject, trackRenderer } from './dispose';
import { playCoin, playHit, playLevelUp } from './sfx';
import { buildVillage, type VillageScene } from './villageScene';
import { buildRiverside, type RiversideScene } from './riversideScene';
import { VILLAGE } from '../data/village';
import { SeoriFox3D } from './seoriFox3d';
import { MONSTER_ART, PaintedMonster } from './paintedMonster';
import { RootFx } from './rootFx';
import { Illusion } from './illusion';
import { Footprints, WINTER_SKY, coverWithSnow, isWinter, snowMounds } from './snowKit';
import { WeatherFx } from './weatherFx';
import { buildInn, type InnBedUse, type InnScene } from './innScene';
import { ROOM_BED, ROOM_WASH, bedPose, inInn } from '../data/inn';

/** 16:10 화면에서 45° 일 때 보이는 옆 시야각 — 세로 화면도 이만큼은 보이게 */
const WIDE_HFOV = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(45) / 2) * 1.6);
const CAM_OFFSET = new THREE.Vector3(0, 8.5, 9);
const TEXT_COLORS: Record<FloatText['kind'], string> = { exp: '#b8f36b', gold: '#ffd54a', level: '#ffe066' };

interface Actor {
  mannequin: CharacterView & { dispose?(): void; setOutfit?(ids: string[]): void };
  plate: Nameplate;
  height: number;
  /** 지금 입힌 옷 (잠옷으로 갈아입을 때 비교) */
  outfitKey?: string;
  /** 내 캐릭터: 지금 보여 주는 파티원 id (태그로 바뀌면 모델을 새로 만든다) */
  memberId?: string;
}

/** 다른 차원(필드) 렌더러: 쿼터뷰 추적 카메라, 보랏빛 들판/수정/귀환 포탈, 머리 위 HP, 데미지 숫자 */
export class FieldRenderer {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(45, 1, 0.1, 300);
  private sun: THREE.DirectionalLight;
  private actors = new Map<Fighter, Actor>();
  private sparks: SparkSystem;
  private texts: FloatingTexts;
  private targetRing: THREE.Mesh;
  private camPos = new THREE.Vector3();
  private shake = 0;
  /** 친 방향으로 밀리는 화면 흔들림 (화면 가로 · 세로 단위 벡터) */
  private shakeDir = { x: 0, y: 0 };
  /** 치명타 · 묵직한 한 방에 카메라가 살짝 당겨졌다 돌아온다 (0 → 1) */
  private punch = 0;
  private impact: ImpactFx;
  private trail = new SwingTrail();
  private tipPrev = new Map<LimbTip, THREE.Vector3>();
  private tipTmp = new THREE.Vector3();
  private trailKey: LimbTip | null = null;
  private trailMove: Fighter['move'] = null;
  private initialized = false;
  private village: VillageScene | null = null;
  private riverside: RiversideScene | null = null;
  /** 1장 사건: 포탈 빛이 꺼졌다 (로그아웃이 안 되는 동안) */
  setPortalDown(down: boolean) {
    if (this.village) this.village.portal.visible = !down;
  }
  private inn: InnScene | null = null;
  private lastWarp = -1;
  /** 작은은빛소녀의 정령 파트너 서리 (8방향 그림판) */
  private seori = new SeoriFox3D(1);
  /** 근 기술 연출 (거리 접기 잔상 · 홀림 여우불) */
  private rootFx = new RootFx();
  private lastHop = 0;
  private lastSky = -1;
  private lastMirage = -1;
  /** 겨울(12~2월): 눈이 덮이고 내린다 */
  private winter = isWinter();
  private snowfall: WeatherFx | null = null;
  private footprints: Footprints | null = null;
  /** 환영 소녀 (공 W). 모델을 불러오는 데 시간이 걸려서, W 를 쓸 수 있으면 미리 만들어 감춰 둔다 */
  private illusions = new Map<string, { view: Actor['mannequin']; skin: Illusion; body: string }>();

  /** 카메라 거리 배율 (1 = 기본 쿼터뷰, 작을수록 가까이) */
  private camOffset: THREE.Vector3;
  /** 카메라 거리 배율 (Ctrl+휠). 작을수록 캐릭터가 크게 */
  zoom = 1;

  constructor(canvas: HTMLCanvasElement, opts: { zoom?: number } = {}) {
    this.camOffset = CAM_OFFSET.clone().multiplyScalar(opts.zoom ?? 1);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    // 저사양 그래픽이면 고해상도 화면에서도 1배로만 그린다
    this.renderer.setPixelRatio(pixelRatioFor(this.renderer.getContext()));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // 프롤로그 화풍 기준(docs/art/style-bible.md)의 안개 남색. 예전엔 보라(0x3a2a63)
    const sky = this.winter ? WINTER_SKY : 0x1b2a3d;
    this.scene.background = new THREE.Color(sky);
    this.scene.fog = new THREE.Fog(sky, 26, 70);

    // 차가운 은빛 달빛 (프롤로그와 같은 색 방향). 예전엔 연보라(0xd9c8ff · 0xe6dcff)
    this.scene.add(new THREE.HemisphereLight(0xc4d6f0, 0x22343f, 1.25));
    this.sun = new THREE.DirectionalLight(0xdce8ff, 2.1);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -16;
    sc.right = sc.top = 16;
    sc.far = 60;
    this.scene.add(this.sun, this.sun.target);

    this.buildWorld();
    this.scene.add(this.seori.root, this.rootFx.root);
    this.sparks = new SparkSystem(this.scene);
    this.texts = new FloatingTexts(this.scene);
    this.impact = new ImpactFx(this.scene, this.camera);
    this.scene.add(this.trail.mesh);

    this.targetRing = new THREE.Mesh(
      new THREE.RingGeometry(0.45, 0.58, 40),
      new THREE.MeshBasicMaterial({ color: 0xff4a3a, transparent: true, opacity: 0.85, depthWrite: false }),
    );
    this.targetRing.rotation.x = -Math.PI / 2;
    this.scene.add(this.targetRing);
  }

  resize(width: number, height: number) {
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / Math.max(1, height);
    // 세로 화면(폰): 옆 시야가 좁으니 시야각을 넓힌다 (가로·PC 는 그대로 45°)
    const wantV = (2 * Math.atan(Math.tan(WIDE_HFOV / 2) / this.camera.aspect) * 180) / Math.PI;
    this.camera.fov = THREE.MathUtils.clamp(wantV, 45, 75);
    this.camera.updateProjectionMatrix();
  }

  sync(world: FieldWorld, clock: FrameClock) {
    this.syncActors(world, clock);

    for (const e of world.drainCombatEvents()) {
      // 내가 맞으면 크게, 몬스터를 때리면 작게 (자동사냥은 쉬지 않고 때린다)
      playHit(e.kind, e.heavy, e.victim === 0 ? 0.9 : 0.45);
      // 사냥 타격 연출 (impactFx): 친 쪽 = 내가 맞았으면 내 앞, 아니면 나
      const me = world.player;
      const hurt = e.victim === 0;
      const hit = this.impact.spawn({
        x: e.x,
        y: e.y,
        z: e.z,
        fromX: hurt ? me.x + me.fx : me.x,
        fromZ: hurt ? me.z + me.fz : me.z,
        heavy: e.heavy,
        crit: !!e.crit,
        hurt,
        block: e.kind === 'block',
      });
      if (hit.shake >= this.shake * 0.7) this.shakeDir = { x: hit.dx, y: hit.dy };
      this.shake = Math.max(this.shake, hit.shake);
      this.punch = Math.max(this.punch, hit.punch);
      if (e.damage > 0) {
        // 치명타: 주황빛 큰 숫자에 ! · 카운터: 노란 숫자. 크게 튀어나왔다가 제 크기로
        const color = e.crit ? (hurt ? '#ff2a6a' : '#ffb21a') : hurt ? '#ff5a4a' : e.kind === 'counter' ? '#ffd040' : '#ffffff';
        const size = e.crit ? 1.5 : e.kind === 'counter' ? 1.2 : 0.95;
        this.texts.spawn(e.crit ? `${e.damage}!` : String(e.damage), e.x, e.y + 0.45, e.z, color, size, e.crit || e.heavy ? 1.1 : 0.6);
      }
    }
    for (const t of world.drainTexts()) {
      if (t.kind === 'gold') playCoin();
      else if (t.kind === 'level') playLevelUp();
      this.texts.spawn(t.text, t.x, t.y, t.z, TEXT_COLORS[t.kind], t.kind === 'level' ? 1.6 : 0.9);
    }
    this.sparks.update(clock.dt);
    this.impact.update(clock.dt);
    this.texts.update(clock.dt);

    const t = world.target?.fighter;
    this.targetRing.visible = !!t;
    if (t) {
      const tp = t.lerped(clock.alpha);
      this.targetRing.position.set(tp.x, 0.03, tp.z);
      this.targetRing.rotation.z = clock.t * 0.03;
    }

    // 마을: 포탈 소용돌이·깃발·불꽃·연기·반딧불이 (포탈 고리는 돌리지 않는다 — 돌리면 화면 앞을 크게 가린다)
    this.updateSnow(world, clock);
    this.village?.update(clock.t, world.player.x, world.player.z);
    this.riverside?.update(clock.t, world.player.x, world.player.z);
    WIND.value = clock.t / 60;
    // 달빛 여관: 자는 사람 침대엔 이불, 씻는 사람 칸엔 커튼 · 김
    if (this.inn) {
      let roomBed: InnBedUse | null = null;
      let roomTub = false;
      const booths = new Set<number>();
      // 다 누운 뒤(rest 0.85 → 1)에 발끝부터 덮는다. 걸터앉아 다리를 올리는 동안엔 이불이 없다 · 이불은 누운 몸을 따라 덮인다
      // 객실은 지금 보이는 방(내가 있는 방)의 주인만 침대 · 욕조를 쓴다
      const occupy = (rest: number, f: Fighter) => {
        if (!roomBed) roomBed = { cover: rest >= 0.9 ? 1 : 0, body: this.actors.get(f)?.mannequin };
      };
      const wash = (booth: number) => (booth === ROOM_WASH ? (roomTub = true) : booths.add(booth));
      if (world.sleep) occupy(world.restAmount, world.player);
      if (world.shower) wash(world.shower.booth);
      for (const h of world.hunters.values()) {
        if (!h.target || !world.seesHunter(h)) continue;
        if (h.bed !== null && h.rest > 0) occupy(h.rest, h.fighter);
        if (h.booth !== null) wash(h.booth);
      }
      this.inn.update(clock.t, { roomBed, roomTub, booths });
    }
    // 여관 문을 지났으면 카메라를 바로 옮긴다 (마을과 여관 안은 멀리 떨어져 있다)
    if (world.warpSerial !== this.lastWarp) {
      if (this.lastWarp >= 0) this.initialized = false;
      this.lastWarp = world.warpSerial;
    }

    this.updateCamera(world.player, clock);
    this.updateTrail(world.player, clock);
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * 대화창 초상화: 이 캐릭터(나·NPC·몬스터) 얼굴을 찍은 그림. 모델을 아직 다 불러오지 못했으면 null (조금 뒤 다시 부른다)
   */
  portraitOf(f: Fighter): string | null {
    const a = this.actors.get(f);
    if (!a || (a.mannequin as { loaded?: boolean }).loaded === false) return null;
    const others = [...this.actors.values()].map((o) => o.mannequin.root).filter((r) => r !== a.mannequin.root);
    others.push(this.seori.root, this.rootFx.root, ...[...this.illusions.values()].map((g) => g.view.root));
    return headshot(this.renderer, this.scene, a.mannequin.root, { x: f.fx, z: f.fz }, { hide: others });
  }

  dispose() {
    this.sparks.dispose();
    this.impact.dispose();
    this.trail.dispose();
    this.texts.dispose();
    this.seori.dispose();
    this.rootFx.dispose();
    this.snowfall?.dispose();
    for (const key of [...this.illusions.keys()]) this.dropIllusion(key);
    for (const a of this.actors.values()) {
      a.plate.dispose();
      a.mannequin.dispose?.();
    }
    disposeObject(this.scene);
    this.sun.shadow.map?.dispose();
    checkLeaks(this.renderer, '필드');
    this.renderer.dispose();
    this.untrack();
  }

  private untrack = trackRenderer('필드');

  // ───────────────────────── 내부 ─────────────────────────

  private dropIllusion(key: string) {
    const g = this.illusions.get(key);
    if (!g) return;
    this.illusions.delete(key);
    this.scene.remove(g.view.root);
    g.skin.dispose();
    g.view.dispose?.();
    disposeObject(g.view.root);
  }

  /** 공 W 로 흘린 자리에 남은 환영 소녀들 (나 + 같은 차원 사람). 나타날 땐 번지듯, 사라질 땐 흐려진다 */
  private syncIllusions(world: FieldWorld, clock: FrameClock, worn: string[], body: string) {
    const ready = world.profile.dimension?.ch1?.skillName && world.activeMember.isMe && rootsOf(body)?.main === '공';
    const want = new Set<string>(world.decoys.keys());
    if (ready) want.add(SELF_DECOY);
    // 열쇠 = 주인 (W 환영) 또는 "주인#번호" (S 환영 셋). 주인이 있는 동안엔 모습을 남겨 두고 다시 쓴다
    for (const key of [...this.illusions.keys()]) if (!want.has(key) && decoyOwner(key) !== SELF_DECOY && !world.hunters.has(decoyOwner(key))) this.dropIllusion(key);
    for (const key of want) {
      const h = world.hunters.get(decoyOwner(key));
      const look = decoyOwner(key) === SELF_DECOY ? { outfit: worn, body } : { outfit: h?.outfit ?? [], body: h?.body ?? 'smallSilverGirl' };
      const id = `${look.body}|${look.outfit.join()}`;
      let g = this.illusions.get(key);
      if (g && g.body !== id) {
        this.dropIllusion(key);
        g = undefined;
      }
      if (!g) {
        const view = createCharacter(playerLook(look.outfit, look.body as BodyType));
        view.lightArms = true;
        this.scene.add(view.root);
        g = { view, skin: new Illusion(), body: id };
        this.illusions.set(key, g);
      }
    }
    for (const [key, g] of this.illusions) {
      const dc = world.decoys.get(key);
      const h = world.hunters.get(decoyOwner(key));
      g.view.root.visible = !!dc && (!h || world.seesHunter(h));
      if (!dc || !g.view.root.visible) continue;
      g.view.update(dc.fighter, clock);
      const age = world.frame - dc.born;
      const hurt = world.frame - dc.hitFrame;
      const fade = Math.min(1, age / 6) * Math.min(1, (dc.until - world.frame) / 30);
      // 맞으면 물결처럼 일렁인다
      const flicker = hurt < 18 ? 0.55 + 0.45 * Math.sin(hurt * 1.4) : 1;
      g.skin.apply(g.view.root, 0.62 * fade * flicker);
    }
  }

  private syncActors(world: FieldWorld, clock: FrameClock) {
    const hunters = [...world.hunters.values()].filter((h) => h.target);
    const present = new Set<Fighter>([world.player, ...world.monsters.map((m) => m.fighter), ...hunters.map((h) => h.fighter), ...world.npcs.map((n) => n.fighter)]);
    for (const [f, a] of this.actors) {
      if (present.has(f)) continue;
      this.scene.remove(a.mannequin.root, a.plate.sprite);
      a.plate.dispose();
      // 사라진 몬스터의 모델도 GPU 에서 지운다 (안 지우면 사냥할수록 쌓인다)
      a.mannequin.dispose?.();
      disposeObject(a.mannequin.root);
      this.actors.delete(f);
    }

    const ensure = (f: Fighter, look: number | Appearance, scale: number, hostile: boolean) => {
      let a = this.actors.get(f);
      if (!a) {
        const mannequin = createCharacter(look);
        mannequin.root.scale.setScalar(scale);
        const plate = new Nameplate(hostile);
        this.scene.add(mannequin.root, plate.sprite);
        a = { mannequin, plate, height: 2.0 * scale };
        this.actors.set(f, a);
      }
      return a;
    };

    const p = world.player;
    // 태그: 지금 싸우는 파티원의 모습 (주인공이면 내 옷, 동료면 동료 옷)
    const member = world.activeMember;
    const worn = member.isMe ? wornList(world.profile.wardrobe) : [...(member.outfit ?? [])];
    const old = this.actors.get(p);
    if (old && old.memberId !== member.id) {
      this.scene.remove(old.mannequin.root, old.plate.sprite);
      old.plate.dispose();
      old.mannequin.dispose?.();
      disposeObject(old.mannequin.root);
      this.actors.delete(p);
    }
    const pa = ensure(p, playerLook(worn, member.isMe ? world.profile.body : member.body), 1, false);
    pa.memberId = member.id;
    // 마을 · 여관 · 외곽 길, 그리고 몬스터가 곁에 없는 사냥터에선 서울처럼 편한 자세 (싸움 자세는 싸울 때만)
    pa.mannequin.casual = world.isCalm(p);
    pa.mannequin.lightArms = true;
    pa.mannequin.warding = world.isWarding;
    const myRest = world.sleep ? world.restAmount : 0;
    this.restPose(pa, world.sleep?.bed ?? null, myRest, world.netId ?? 'me', worn);
    pa.mannequin.update(p, clock);
    // 씻는 동안은 커튼 뒤 (모습을 감춘다)
    pa.mannequin.root.visible = !world.shower;
    pa.plate.sprite.visible = !world.shower && myRest < 0.3;
    pa.plate.draw(`Lv.${world.level} ${member.name}`, p.hp, p.maxHp);
    const pp = p.lerped(clock.alpha);
    pa.plate.sprite.position.set(pp.x, pp.y + pa.height, pp.z);
    // 정령 서리: 작은은빛소녀(지금 싸우는 캐릭터) 옆을 따라다닌다
    const body = (member.isMe ? world.profile.body : member.body) ?? 'smallSilverGirl';
    this.seori.root.visible = body === 'smallSilverGirl' && !world.shower;
    const fold = world.foldFx;
    if (fold?.scare && fold.serial !== this.lastHop) {
      this.lastHop = fold.serial;
      this.seori.hop();
    }
    // 환영을 흩뿌리는 순간 서리가 한 바퀴 돈다
    const mir = world.mirageFx;
    if (mir && mir.serial !== this.lastMirage) {
      this.lastMirage = mir.serial;
      this.seori.hop();
    }
    // 접힌 하늘을 펼치는 순간 서리도 꼬리를 한 바퀴 휘두른다
    const sky = world.skyFx;
    if (sky && sky.serial !== this.lastSky) {
      this.lastSky = sky.serial;
      this.seori.hop();
    }
    // 거리를 접어 찬 직후엔 서리가 맞은 적에게 달려가 홀린다 (둘이 같이 싸운다)
    if (this.seori.root.visible) this.seori.update(this.rootFx.seoriTarget(world) ?? pp, clock, this.camera);
    this.rootFx.update(world, clock.t / 60);
    this.syncIllusions(world, clock, worn, body);

    // 같은 차원에 있는 다른 사람 (그 사람이 입은 옷 그대로)
    for (const h of hunters) {
      const f = h.fighter;
      const a = ensure(f, playerLook(h.outfit, h.body as BodyType | undefined), 1, false);
      a.mannequin.casual = world.isCalm(f);
      a.mannequin.lightArms = true;
      a.mannequin.warding = h.warding;
      this.restPose(a, h.bed, h.bed !== null ? h.rest : 0, h.id, h.outfit);
      a.mannequin.update(f, clock);
      // 같은 곳에 있는 사람만 보인다 (여관 객실은 같은 방에 있는 사람끼리만)
      const here = world.seesHunter(h);
      a.mannequin.root.visible = here && h.booth === null;
      a.plate.sprite.visible = here && h.booth === null && (h.bed === null || h.rest < 0.3);
      a.plate.draw(`Lv.${h.level} ${h.name}`, f.hp, f.maxHp);
      const fp = f.lerped(clock.alpha);
      a.plate.sprite.position.set(fp.x, fp.y + a.height, fp.z);
    }

    // 경계 마을 사람들: 아직 인사하지 않은 사람은 이름 앞에 ❗ (말을 걸어 보라는 표시)
    for (const n of world.npcs) {
      const f = n.fighter;
      let a = this.actors.get(f);
      if (!a) {
        // 주인공처럼 애니풍 3D 캐릭터 + 판타지 옷 (마법사 모자 · 망토 · 갑옷 · 앞치마)
        const view = createCharacter(playerLook(n.def.outfit, n.def.body));
        const sc = n.def.scale ?? 1;
        view.root.scale.setScalar(sc);
        view.casual = true;
        const plate = new Nameplate(false);
        plate.sprite.scale.multiplyScalar(1.7);
        this.scene.add(view.root, plate.sprite);
        a = { mannequin: view, plate, height: 2.05 * sc + (n.def.outfit.some((id) => id.endsWith('-hat')) ? 0.25 : 0) };
        this.actors.set(f, a);
      }
      a.mannequin.update(f, clock);
      a.plate.draw(`${world.hasMet(n.def.id) ? '' : '❗ '}${n.def.name} · ${n.def.title}`, 0, 0);
      a.plate.sprite.position.set(f.x, a.height, f.z);
    }

    for (const m of world.monsters) {
      const f = m.fighter;
      // 그림이 있는 몬스터는 일러스트 판으로 (없으면 예전 인형)
      const art = MONSTER_ART[m.type.id];
      if (art && !this.actors.has(f)) {
        const view = new PaintedMonster(m.type.id, art, this.camera);
        view.root.scale.setScalar(m.type.scale);
        const plate = new Nameplate(true);
        this.scene.add(view.root, plate.sprite);
        this.actors.set(f, { mannequin: view, plate, height: art.height * m.type.scale + 0.15 });
      }
      const a = ensure(f, m.type.color, m.type.scale, true);
      a.mannequin.update(f, clock);
      a.plate.sprite.visible = f.state !== 'ko';
      a.plate.draw(`Lv.${m.type.level} ${m.type.name}`, f.hp, f.maxHp);
      const fp = f.lerped(clock.alpha);
      a.plate.sprite.position.set(fp.x, fp.y + a.height, fp.z);
      // 시체는 서서히 가라앉는다
      if (m.rewarded && f.state === 'ko') a.mannequin.root.position.y = -m.deadFrames * 0.004;
    }
  }

  /** 여관 침대에 눕는 자세 (서울 집 침대와 같은 동작) · 누우면 잠옷으로 갈아입는다 */
  private restPose(a: Actor, bed: number | null, t: number, seed: string, worn: string[]) {
    const b = bed !== null ? ROOM_BED : null;
    a.mannequin.rest = b && t > 0 ? { t, ...bedPose(b), sleepSeed: seed } : null;
    const want = b && t > 0 ? [...SLEEPWEAR] : worn;
    const key = want.join(',');
    if (a.outfitKey === undefined) a.outfitKey = worn.join(',');
    if (key !== a.outfitKey) {
      a.outfitKey = key;
      a.mannequin.setOutfit?.(want);
    }
  }

  private updateCamera(player: Fighter, clock: FrameClock) {
    const p = player.lerped(clock.alpha);
    const off = this.camOffset.clone().multiplyScalar(this.zoom);
    const want = new THREE.Vector3(p.x, 0, p.z).add(off);
    if (!this.initialized) {
      this.camPos.copy(want);
      this.initialized = true;
    }
    this.camPos.lerp(want, smooth(0.08, clock.dt));
    // 흔들림: 친 방향으로 한 번 크게 밀렸다가 잦아드는 떨림 (아무렇게나 흔들리지 않게 방향 60% + 떨림 40%)
    const ph = Math.sin(clock.t * 1.9) * this.shake;
    const jx = (Math.random() - 0.5) * this.shake * 0.8;
    const jy = (Math.random() - 0.5) * this.shake * 0.8;
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
    const sx = this.shakeDir.x * ph * 0.6 + jx;
    const sy = this.shakeDir.y * ph * 0.6 + jy;
    this.shake *= Math.pow(0.8, clock.dt * 60);
    // 펀치 줌: 맞는 순간 목표 쪽으로 6% 당겼다가 부드럽게 돌아온다
    const pz = this.punch * this.punch * 0.06;
    this.punch *= Math.pow(0.86, clock.dt * 60);
    const look = new THREE.Vector3(this.camPos.x - off.x, 0.8 + Math.max(0, 1 - this.zoom) * 0.5, this.camPos.z - off.z);
    this.camera.position.set(this.camPos.x + right.x * sx, this.camPos.y + sy, this.camPos.z + right.z * sx).lerp(look, pz);
    // 가까이 당기면 발 대신 상체를 본다
    this.camera.lookAt(look);

    // 그림자 카메라가 플레이어를 따라다니게
    this.sun.position.set(p.x + 8, 16, p.z + 6);
    this.sun.target.position.set(p.x, 0, p.z);
  }

  /**
   * 공격 중 주먹 · 발끝 빛 꼬리: 발차기면 두 발, 아니면 두 손 중 이번 프레임 가장 빨리 움직인 끝을 따라간다.
   * 휘두르기 직전부터 맞는 순간 조금 뒤까지만 (거둬들이는 동작엔 꼬리를 남기지 않는다).
   */
  private updateTrail(f: Fighter, clock: FrameClock) {
    const view = this.actors.get(f)?.mannequin;
    const mv = f.move;
    const swing = f.state === 'attack' && !!mv && f.frame >= mv.startup - 5 && f.frame <= mv.startup + mv.active + 2;
    if (mv !== this.trailMove || !swing) {
      // 새 기술: 어느 손발로 치는지 다시 고른다 (한 번 고르면 그 기술 끝까지 그 끝만 따라간다)
      if (mv !== this.trailMove) this.trailKey = null;
      this.trailMove = mv;
    }
    const kick = kicking(f);
    let tip: THREE.Vector3 | null = null;
    if (view?.limbTip) {
      const tips: LimbTip[] = kick ? ['leftToes', 'rightToes'] : ['leftHand', 'rightHand'];
      let best = 0.0009;
      let bestKey: LimbTip | null = null;
      for (const k of ['leftHand', 'rightHand', 'leftToes', 'rightToes'] as LimbTip[]) {
        if (!view.limbTip(k, this.tipTmp)) continue;
        const prev = this.tipPrev.get(k);
        if (prev && swing && !this.trailKey && tips.includes(k)) {
          const d = prev.distanceToSquared(this.tipTmp);
          if (d > best) {
            best = d;
            bestKey = k;
          }
        }
        if (prev) prev.copy(this.tipTmp);
        else this.tipPrev.set(k, this.tipTmp.clone());
      }
      if (bestKey) {
        this.trailKey = bestKey;
        this.trail.clear();
      }
      if (swing && this.trailKey) tip = this.tipPrev.get(this.trailKey) ?? null;
    }
    this.trail.mesh.material.color.set(kick ? 0xffd9a0 : 0xbff4ff);
    this.trail.update(tip, this.camera, clock.dt, kick ? 0.12 : 0.08);
  }

  private buildWorld() {
    const s = this.scene;
    const rng = mulberry32(2024);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(160, 160),
      new THREE.MeshStandardMaterial({ color: 0x2f3f4e, roughness: 1 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    s.add(ground);

    // 사냥터 영역 표시 (조금 밝은 풀). 북쪽으로 길쭉하다 (남쪽 끝 = 북문, 그 앞은 외곽 길과 숲)
    const fieldLen = FIELD_HALF + FIELD_NORTH;
    const field = new THREE.Mesh(
      new THREE.PlaneGeometry(FIELD_HALF * 2, fieldLen),
      new THREE.MeshStandardMaterial({ color: 0x3e5a5c, roughness: 1 }),
    );
    field.rotation.x = -Math.PI / 2;
    field.position.set(0, 0.005, (FIELD_HALF - FIELD_NORTH) / 2);
    field.receiveShadow = true;
    s.add(field);

    // 경계 마을 (접속하면 도착하는 곳, 사냥터 남쪽)
    this.village = buildVillage(s);
    // 강변 갈대밭 (흑기사 폐허 옆 통로로 가는 다음 지역, 동쪽 멀리)
    this.riverside = buildRiverside(s);

    // 갈림목 선돌 두 개 (여기서부터 사냥터라는 표시): 이끼 낀 돌기둥 + 은은한 룬
    const runeMat = new THREE.MeshStandardMaterial({ color: 0x9ff3ff, emissive: 0x4ad8ff, emissiveIntensity: 1.6 });
    const menhirMat = new THREE.MeshStandardMaterial({ color: 0x4a5258, roughness: 0.95 });
    for (const [x, z, h, ry] of [[-3.3, 4.7, 1.9, 0.3], [4.7, 4.3, 1.6, -0.4]] as const) {
      const g = new THREE.CylinderGeometry(0.2, 0.34, h, 6);
      g.translate(0, h / 2, 0);
      const st = new THREE.Mesh(g, menhirMat);
      st.position.set(x, 0, z);
      st.rotation.set(0.05, ry, x < 0 ? 0.06 : -0.05);
      st.castShadow = st.receiveShadow = true;
      s.add(st);
      const rune = new THREE.Mesh(new THREE.BoxGeometry(0.06, h * 0.32, 0.02), runeMat);
      rune.position.set(0, h * 0.58, 0.29);
      st.add(rune);
    }

    // 경계 울타리
    const postMat = new THREE.MeshStandardMaterial({ color: 0x4a3a2c, roughness: 0.9 });
    const postGeo = new THREE.BoxGeometry(0.15, 0.9, 0.15);
    const posts: THREE.Vector3[] = [];
    for (let i = -FIELD_HALF; i <= FIELD_HALF; i += 2) {
      posts.push(new THREE.Vector3(i, 0.45, -FIELD_NORTH));
      // 남쪽 울타리는 북문(마을로 가는 길)만 비운다
      if (Math.abs(i) > VILLAGE.gate) posts.push(new THREE.Vector3(i, 0.45, FIELD_HALF));
    }
    for (let z = -FIELD_NORTH; z <= FIELD_HALF; z += 2) posts.push(new THREE.Vector3(-FIELD_HALF, 0.45, z), new THREE.Vector3(FIELD_HALF, 0.45, z));
    const fence = new THREE.InstancedMesh(postGeo, postMat, posts.length);
    const mtx = new THREE.Matrix4();
    posts.forEach((v, i) => fence.setMatrixAt(i, mtx.makeTranslation(v.x, v.y, v.z)));
    fence.castShadow = true;
    s.add(fence);

    // 숲: 프롤로그와 같은 Firefly 그림 입체 나무 · 덤불 · 고사리 · 풀포기 · 이끼 바위 (forestKit)
    const nearTrail = (x: number, z: number) => z < OUTSKIRTS_Z + 1 && z > OUTSKIRTS_Z - 4 && Math.abs(x) < 5;
    // 나무 · 바위: 사냥 구역(빈 터) · 오솔길 · 갈림목은 비운다 → 구역 사이는 숲, 구역은 또렷한 빈 터
    // 강변 통로 둘레 + 카메라 쪽(남쪽)은 비워 통로가 가리지 않게
    const nearGate = (x: number, z: number) => Math.hypot(x - RIVER_GATE.x, z - RIVER_GATE.z) < 3.2 || (Math.abs(x - RIVER_GATE.x) < 5 && z > RIVER_GATE.z && z < RIVER_GATE.z + 9);
    const clear = (x: number, z: number, pad = 3.5) => !nearTrail(x, z) && !nearGate(x, z) && trailDist(x, z, TRAIL_SEGMENTS) > 1.2 + pad * 0.25 && !zoneAt(x, z, pad * 0.35);
    // 풀포기: 오솔길 흙 위만 비운다 (구역 안에도 난다)
    const clearGrass = (x: number, z: number) => !nearTrail(x, z) && !nearGate(x, z) && trailDist(x, z, TRAIL_SEGMENTS) > 1.0;
    const inVillageLot = (x: number, z: number) => x > VILLAGE.x0 - 2 && x < VILLAGE.x1 + 2 && z > FIELD_HALF - 1 && z < VILLAGE.z1 + 1.5;
    const pickKind = () => {
      const r = rng() * 10;
      return r < 3 ? 0 : r < 6 ? 1 : r < 9.2 ? 3 : 2;
    };
    const trees: TreeSpot[] = [];
    const cards: CardSpot[] = [];
    const rocks: { x: number; z: number; r: number; moss: number }[] = [];
    // 외곽 길 양옆 숲: 길(+여유)만 비우고 빽빽하게. 길가는 낮게, 멀수록 크게
    for (let z = OUTSKIRTS_Z + 0.8; z < FIELD_HALF - 0.6; z += 2.3)
      for (let x = -FIELD_HALF + 1; x < FIELD_HALF; x += 2.5) {
        const jx = x + (rng() - 0.5) * 1.6;
        const jz = z + (rng() - 0.5) * 1.4;
        const ax = Math.abs(jx);
        if (ax < ROAD_HALF + 2.1) continue;
        if (ax < VILLAGE.gate + 2.6 && jz > FIELD_HALF - 2.5) continue; // 북문 앞
        trees.push({ kind: pickKind(), x: jx, z: jz, h: (ax < 7 ? 4.6 : 5.6) + rng() * 1.8 });
      }
    // 길가 마른 나무 몇 그루 (이 숲이 어딘가 이상하다는 느낌)
    for (const [x, z] of [[-4.6, 16.4], [4.9, 11.2], [-4.4, 8.4]] as const) trees.push({ kind: 4, x, z, h: 4.2 + rng() });
    // 사냥터 안: 구역 사이를 채우는 숲 (몬스터 구역 · 오솔길 · 갈림목은 비운다)
    for (let n = 0, made = 0; made < 120 && n < 6000; n++) {
      const x = (rng() - 0.5) * (FIELD_HALF * 2 - 2);
      const z = OUTSKIRTS_Z - 1 - rng() * (FIELD_NORTH + OUTSKIRTS_Z - 2);
      if (!clear(x, z, 4.5)) continue;
      trees.push({ kind: pickKind(), x, z, h: 4.6 + rng() * 2.5 });
      made++;
    }
    // 사냥터 울타리 바깥: 겹겹이 선 큰 숲
    for (let n = 0, made = 0; made < 230 && n < 5000; n++) {
      const x = (rng() - 0.5) * 84;
      const z = -FIELD_NORTH - 12 + rng() * (FIELD_NORTH + 12 + VILLAGE.z1 + 6);
      if (Math.abs(x) < FIELD_HALF + 1.2 && z > -FIELD_NORTH - 1.2) continue;
      if (inVillageLot(x, z) || (x > 100 && z > 20)) continue;
      trees.push({ kind: pickKind(), x, z, h: 6.5 + rng() * 3 });
      made++;
    }
    finTrees(s, trees, rng);

    const pick = (names: string[]) => names[Math.floor(rng() * names.length)];
    const BUSH = ['bush-1', 'bush-2', 'bush-3', 'bush-4'];
    const FERN = ['fern-1', 'fern-2'];
    const GRASS = ['grass-1', 'grass-2'];
    // 길가: 가장자리를 풀포기로 덮어 흙길 경계를 부드럽게, 그 바깥엔 고사리 · 덤불 · 빛나는 버섯
    for (let z = OUTSKIRTS_Z - 0.5; z < FIELD_HALF - 0.6; z += 0.45)
      for (const sx of [-1, 1]) {
        const ax = ROAD_HALF - 0.25 + rng() * 0.7;
        if (rng() < 0.85) cards.push({ name: pick(GRASS), x: sx * ax, z: z + rng() * 0.3, h: 0.32 + rng() * 0.3, planes: 2 });
        if (rng() < 0.5) cards.push({ name: pick(FERN), x: sx * (ROAD_HALF + 0.6 + rng() * 1.2), z: z + rng() * 0.4, h: 0.6 + rng() * 0.5 });
        if (rng() < 0.22) cards.push({ name: pick(BUSH), x: sx * (ROAD_HALF + 1.2 + rng() * 1.4), z, h: 0.8 + rng() * 0.6 });
        if (rng() < 0.05) cards.push({ name: 'mush', x: sx * (ROAD_HALF + 0.5 + rng() * 0.8), z, h: 0.28 + rng() * 0.2, planes: 2 });
        if (rng() < 0.12) rocks.push({ x: sx * (ROAD_HALF + 0.1 + rng() * 0.35), z, r: 0.08 + rng() * 0.12, moss: rng() * 0.5 });
      }
    // 숲 바닥 (길 양옆)
    for (let n = 0; n < 260; n++) {
      const x = (rng() - 0.5) * FIELD_HALF * 2;
      const z = OUTSKIRTS_Z + rng() * (FIELD_HALF - OUTSKIRTS_Z);
      if (Math.abs(x) < ROAD_HALF + 1.4) continue;
      const r = rng();
      cards.push(r < 0.4 ? { name: pick(BUSH), x, z, h: 0.9 + rng() * 0.7 } : r < 0.8 ? { name: pick(FERN), x, z, h: 0.7 + rng() * 0.5 } : { name: pick(GRASS), x, z, h: 0.4 + rng() * 0.4, planes: 2 });
    }
    // 사냥터: 풀포기 · 덤불 조금 (발밑이 휑하지 않게, 몬스터 자리는 비운다)
    for (let n = 0; n < 420; n++) {
      const x = (rng() - 0.5) * FIELD_HALF * 2;
      const z = OUTSKIRTS_Z - rng() * (FIELD_NORTH + OUTSKIRTS_Z);
      if (!clearGrass(x, z)) continue;
      const r = rng();
      cards.push(r < 0.75 ? { name: pick(GRASS), x, z, h: 0.35 + rng() * 0.35, planes: 2 } : r < 0.92 ? { name: pick(FERN), x, z, h: 0.6 + rng() * 0.4 } : { name: pick(BUSH), x, z, h: 0.8 + rng() * 0.5 });
    }
    // 오솔길 가장자리: 양옆에 돌을 줄지어 놓고 풀포기로 덮는다 (길이 어디로 가는지 또렷하게)
    for (const [a, bb] of TRAIL_SEGMENTS) {
      const dx = bb.x - a.x;
      const dz = bb.z - a.z;
      const len = Math.hypot(dx, dz);
      const nx = -dz / len;
      const nz = dx / len;
      for (let t = 0.6; t < len - 0.3; t += 0.75) {
        for (const sd of [-1, 1]) {
          const off = TRAIL_HALF + 0.15 + rng() * 0.15;
          const x = a.x + (dx / len) * t + nx * off * sd;
          const z = a.z + (dz / len) * t + nz * off * sd;
          if (trailDist(x, z, TRAIL_SEGMENTS) < TRAIL_HALF) continue; // 갈림길 안쪽
          if (rng() < 0.7) rocks.push({ x, z, r: 0.09 + rng() * 0.09, moss: rng() * 0.4 });
          if (rng() < 0.8) cards.push({ name: pick(GRASS), x: x + nx * sd * 0.3, z: z + nz * sd * 0.3, h: 0.3 + rng() * 0.25, planes: 2 });
        }
      }
    }
    // 갈림목 둘레 빛나는 버섯 무리
    for (let n = 0; n < 9; n++) cards.push({ name: 'mush', x: (rng() < 0.5 ? -1 : 1) * (3 + rng() * 2.5), z: OUTSKIRTS_Z - 1 + rng() * 2.5, h: 0.3 + rng() * 0.2, planes: 2 });
    cardClumps(s, cards, rng);
    // 이끼 바위
    for (let n = 0, made = 0; made < 36 && n < 2000; n++) {
      const x = (rng() - 0.5) * FIELD_HALF * 2;
      const z = OUTSKIRTS_Z - rng() * (FIELD_NORTH + OUTSKIRTS_Z);
      if (!clear(x, z)) continue;
      rocks.push({ x, z, r: 0.3 + rng() * 0.5, moss: 0.5 + rng() * 0.5 });
      made++;
    }
    lumpRocks(s, rocks, rng);
    if (this.winter) {
      // 눈 더미: 나무 밑동 · 길가 · 마을 담장 안쪽 (몬스터 자리와 길 가운데는 비운다)
      const near = trees.filter((t) => Math.abs(t.x) < FIELD_HALF + 4);
      const mounds = near.map((t) => ({ x: t.x + (rng() - 0.5) * 0.5, z: t.z + (rng() - 0.5) * 0.5, r: 0.55 + rng() * 0.6 }));
      for (let z = OUTSKIRTS_Z; z < FIELD_HALF - 1; z += 1.1) for (const sx of [-1, 1]) if (rng() < 0.7) mounds.push({ x: sx * (ROAD_HALF + 0.5 + rng() * 0.6), z: z + rng(), r: 0.35 + rng() * 0.4 });
      for (let x = VILLAGE.x0 + 0.8; x < VILLAGE.x1; x += 1.2) for (const z of [VILLAGE.z0 + 0.5, VILLAGE.z1 - 0.5]) if (Math.abs(x) > VILLAGE.gate + 1.6 && rng() < 0.75) mounds.push({ x, z, r: 0.4 + rng() * 0.35 });
      for (let z = VILLAGE.z0 + 1; z < VILLAGE.z1; z += 1.2) for (const x of [VILLAGE.x0 + 0.5, VILLAGE.x1 - 0.5]) if (rng() < 0.75) mounds.push({ x, z, r: 0.4 + rng() * 0.35 });
      for (let n = 0; n < 60; n++) {
        const x = (rng() - 0.5) * FIELD_HALF * 2;
        const z = OUTSKIRTS_Z - rng() * (FIELD_NORTH + OUTSKIRTS_Z);
        if (clear(x, z, 2.5)) mounds.push({ x, z, r: 0.4 + rng() * 0.7 });
      }
      coverWithSnow([...s.children]);
      snowMounds(s, mounds, rng);
      this.footprints = new Footprints();
      s.add(this.footprints.mesh);
      this.snowfall = new WeatherFx(s);
    }
    // 달빛 여관 안 (게스트하우스, 마을에서 멀리 떨어진 곳). 실내라서 눈을 덮은 뒤에 짓는다
    this.inn = buildInn(s);
  }

  private readonly snowAt = new THREE.Vector3();
  /** 내리는 눈 (잔잔하게, 실내에선 그친다) · 눈 위 발자국 */
  private updateSnow(world: FieldWorld, clock: FrameClock) {
    if (!this.snowfall || !this.footprints) return;
    const p = world.player;
    const inside = inInn(p.x, p.z);
    this.snowfall.update({ kind: 'snow', cloud: 0, rain: 0, snow: inside ? 0 : 1, fog: 0, storm: 0 }, this.snowAt.set(p.x, 0, p.z + 2), clock.dt, 0);
    this.footprints.mesh.visible = !inside;
    const walkers = [p, ...world.monsters.filter((m) => m.fighter.hp > 0).map((m) => m.fighter), ...[...world.hunters.values()].filter((h) => h.target).map((h) => h.fighter)];
    this.footprints.update(walkers, clock.t / 60, (x, z) => !inInn(x, z));
  }
}
