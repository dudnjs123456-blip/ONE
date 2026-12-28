/**
 * 로그인 없이 체험 (채용 담당자 등이 가입 없이 VS CPU 대전을 바로 해 보기).
 * 따로 만든 데모가 아니라 기존 VS CPU 대전을 그대로 쓰고, 체험 중에는 아래를 막는다.
 * - 저장: 프로필 · 경험치 · 골드 · VS CPU 전적 · 연승 · 난이도 · 마지막 화면을 이 브라우저에도 서버에도 쓰지 않는다
 *   (이 기기에 남아 있는 다른 사람 기록을 건드리지 않게, 읽지도 않는다)
 * - Supabase: 로그인 · 클라우드 저장 · 실시간 접속(같은 동네 · 차원 · 음성 · 한 창 접속)을 열지 않는다
 * - Claude API: NPC 대화 · 하루 정리 요청을 보내지 않는다
 * 가짜 계정은 만들지 않는다. 체험은 메모리에만 있으므로 새로고침하면 로그인 화면으로 돌아간다.
 */
let active = false;

export const isTrial = () => active;

export function startTrial() {
  active = true;
}

export function endTrial() {
  active = false;
}
