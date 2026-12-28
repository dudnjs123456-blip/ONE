// 로그인 없이 체험 (core/trial) 규칙 확인: npm run test:trial
// 체험 중에는 저장 · 서버 · AI 를 쓰지 않고, 이 기기에 남은 다른 사람 기록도 건드리지 않는지 본다.

// 브라우저 저장소 흉내 (다른 사람이 이 기기에 남긴 기록이 이미 있다고 가정)
const mem = new Map<string, string>();
(globalThis as unknown as { localStorage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
};
// 서버 설정이 있는 배포 환경처럼 (체험이 아니면 Supabase 클라이언트가 만들어진다)
process.env.NEXT_PUBLIC_SUPABASE_URL ||= 'https://example.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||= 'test-anon-key';

// 서버 · AI 로 나가는 요청을 센다
let fetches = 0;
globalThis.fetch = (async () => {
  fetches++;
  return new Response('{}', { status: 500 });
}) as typeof fetch;

function check(name: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${detail}`);
  if (!ok) process.exitCode = 1;
}

async function main() {
  const { startTrial, endTrial, isTrial } = await import('../src/game/core/trial');
  const { newProfile, saveProfile, onProfileSaved } = await import('../src/game/core/profile');
  const { addResult, loadRecord, loadStreak } = await import('../src/game/core/cpuRecord');
  const { saveLastScreen, loadLastScreen } = await import('../src/game/core/lastScreen');
  const { getSupabase } = await import('../src/game/net/supabase');

  const othersRecord = JSON.stringify({ easy: { w: 7, l: 2 }, normal: { w: 3, l: 1 }, hard: { w: 0, l: 0 } });
  const othersStreak = JSON.stringify({ cur: 2, best: 5 });
  const othersProfile = JSON.stringify({ ...newProfile(), level: 9, gold: 4321 });
  mem.set('ironfist.cpuRecord', othersRecord);
  mem.set('ironfist.cpuStreak', othersStreak);
  mem.set('iron-fist.profile.v1', othersProfile);
  mem.set('ironfist:screen:guest', 'field');
  const before = new Map(mem);

  let saved = 0;
  onProfileSaved(() => saved++);

  // ---- 체험 중 ----
  startTrial();
  check('체험 시작', isTrial());

  const p = newProfile();
  p.gold = 999;
  saveProfile(p);
  check('프로필 저장 안 함 (이 브라우저)', mem.get('iron-fist.profile.v1') === othersProfile);
  check('프로필 저장 알림 없음 (클라우드 저장으로 안 감)', saved === 0);

  const rec = loadRecord(p);
  check('다른 사람 전적을 읽지 않는다', rec.easy.w === 0 && rec.normal.w === 0, JSON.stringify(rec));
  check('다른 사람 연승을 읽지 않는다', loadStreak(p).best === 0);
  const res = addResult('easy', true, p);
  check('체험 경기 결과는 이번 경기 것만', res.record.easy.w === 1 && res.streak.cur === 1);
  check('전적 · 연승을 이 브라우저에 쓰지 않는다', mem.get('ironfist.cpuRecord') === othersRecord && mem.get('ironfist.cpuStreak') === othersStreak);

  saveLastScreen(null, null);
  check('마지막 화면 기억을 지우지 않는다', mem.get('ironfist:screen:guest') === 'field' && loadLastScreen(null) === 'field');

  check('Supabase(로그인 · 저장 · 실시간 접속) 안 씀', getSupabase() === null);
  check('체험 중 바뀐 저장소 값 없음', [...before].every(([k, v]) => mem.get(k) === v) && mem.size === before.size);
  check('서버 · AI 요청 0건', fetches === 0, `(${fetches})`);

  // ---- 체험을 끝내면 원래대로 ----
  endTrial();
  check('체험 끝', !isTrial());
  check('다시 이 브라우저 전적을 읽는다', loadRecord().easy.w === 7);
  const q = newProfile();
  q.gold = 10;
  saveProfile(q);
  check('체험이 아니면 저장된다', JSON.parse(mem.get('iron-fist.profile.v1') ?? '{}').gold === 10 && saved === 1);
  check('체험이 아니면 Supabase 를 쓴다', getSupabase() !== null);
}

main().catch((e) => {
  console.log('FAIL  예외', e);
  process.exitCode = 1;
});
