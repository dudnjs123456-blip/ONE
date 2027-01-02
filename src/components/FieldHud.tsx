import type { CSSProperties } from 'react';
import type { FieldHudState } from '@/game/core/field';
import CoinIcon from './CoinIcon';
import { hudMood } from './HudPortrait';
import { bindLabel } from '@/game/core/keybinds';
import { playerPortrait } from '@/game/data/portraits';

/**
 * 빛 막대 (2027-01-02 유리 UI): 가는 막대 + 줄어들 때 뒤따라오는 흰 잔상 + 윗면 광택.
 * 낮아지면(low) 깜빡인다.
 */
export function GlassBar({ value, max, color, glow, height = 6, low = false }: { value: number; max: number; color: string; glow?: string; height?: number; low?: boolean }) {
  const w = `${Math.max(0, Math.min(1, value / Math.max(1, max))) * 100}%`;
  return (
    <div className={`hud-bar ${low ? 'hud-bar-low' : ''}`} style={{ height }}>
      <div className="hud-bar-ghost" style={{ width: w }} />
      <div className="hud-bar-fill" style={{ width: w, background: color, ['--glow' as string]: glow ?? 'transparent' } as CSSProperties} />
    </div>
  );
}

const HP_COLOR = 'linear-gradient(90deg, #ff3d6e, #ff7a59)';
const EXP_COLOR = 'linear-gradient(90deg, #5be7c4, #a8f060)';

/** 지금 있는 곳 한 줄: 점 색으로 안전 · 사냥 구역을 구분 */
function placeOf(hud: FieldHudState): { text: string; dot: string } {
  if (hud.room) return { text: `${hud.room.name} · 달빛 여관 2층`, dot: '#fcd34d' };
  if (hud.inInn) return { text: '달빛 여관 · 안전', dot: '#fcd34d' };
  if (hud.inVillage) return { text: '경계 마을 · 안전', dot: '#fcd34d' };
  if (hud.onRoad) return { text: '외곽 길 · 몬스터 없음', dot: '#6ee7b7' };
  if (hud.zone) return { text: `${hud.map ? `${hud.map} · ` : ''}${hud.zone.name} · Lv.${hud.zone.level}`, dot: '#c4b5fd' };
  if (hud.map) return { text: `${hud.map} · 오솔길`, dot: '#7dd3fc' };
  return { text: '사냥터 오솔길 · 구역 밖', dot: '#6ee7b7' };
}

/** 피로도 · 배고픔 (유리 UI 판) */
function NeedRow({ label, value, color, warn }: { label: string; value: number; color: string; warn: number }) {
  const v = Math.round(value);
  const danger = v > warn;
  return (
    <div className="flex items-center gap-2 text-[10px]">
      <span className={`w-9 ${danger ? 'font-bold text-rose-300' : 'hud-soft'}`}>{label}</span>
      <div className="flex-1">
        <GlassBar value={v} max={100} color={danger ? '#fb7185' : color} height={4} low={danger} />
      </div>
      <span className="hud-num w-6 text-right hud-soft">{v}</span>
    </div>
  );
}

/** @param touch 터치 조작 화면: 로그를 위로 올리고 키 설명은 숨김 */
export default function FieldHud({
  hud,
  onToggleAuto,
  touch = false,
  portrait = false,
  body,
  portraitSet,
}: {
  hud: FieldHudState;
  onToggleAuto: () => void;
  touch?: boolean;
  /** 폰 세로 화면: 정보 칸을 위아래로 쌓는다 (옆으로 놓을 폭이 없음) */
  portrait?: boolean;
  /** 내 몸 (얼굴 그림) */
  body?: string;
  portraitSet?: string;
}) {
  const tall = touch && portrait;
  // 폰 세로: 이번 사냥 요약이 보이면 내 정보 칸이 길어지므로 타겟·로그를 그만큼 내린다
  const grown = tall && hud.session.kills > 0;
  const t = hud.target;
  const active = hud.party.find((m) => m.active);
  const face = active?.isMe !== false ? playerPortrait(body, hudMood(hud), portraitSet) : null;
  const place = placeOf(hud);
  const hpLow = hud.hp / Math.max(1, hud.maxHp) <= 0.3;
  const log = touch ? hud.log.slice(-2) : hud.log;
  return (
    <div className="hud-root pointer-events-none absolute inset-0 select-none text-white">
      {/* 내 정보 */}
      <div className={`hud-glass absolute left-4 top-4 p-3 ${touch ? 'w-64' : 'w-72'}`}>
        <div className="flex items-center gap-3">
          <div className="relative shrink-0">
            <div className="relative h-12 w-12 overflow-hidden rounded-full bg-gradient-to-b from-sky-200/25 to-indigo-950/70 ring-1 ring-white/30">
              {face ? (
                // 전신 그림에서 얼굴만 보이게 크게 띄운다
                // eslint-disable-next-line @next/next/no-img-element
                <img key={face} src={face} alt="" draggable={false} className="absolute max-w-none select-none" style={{ width: '260%', left: '-82%', top: '-18%' }} />
              ) : (
                <span className="flex h-full w-full items-center justify-center text-lg font-black text-white/80">{(active?.name ?? '나').slice(0, 1)}</span>
              )}
            </div>
            <span className="hud-num absolute -bottom-1 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-white px-1.5 text-[9px] font-black leading-[14px] text-slate-900 shadow">
              {hud.level}
            </span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate text-[15px] font-bold leading-tight">{active?.name ?? '나'}</span>
              <span className="hud-num shrink-0 text-xs text-white/85" title="차원 돈 (서울 돈 G 와 따로, 차원 안에서만 써요)">
                <CoinIcon /> {hud.coin.toLocaleString()}
              </span>
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] hud-soft">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: place.dot, boxShadow: `0 0 6px ${place.dot}` }} />
              <span className="truncate">{place.text}</span>
            </div>
          </div>
        </div>

        <div className="mt-3 space-y-1.5">
          <div>
            <div className="mb-1 flex items-baseline justify-between">
              <span className="hud-label">HP</span>
              <span className="hud-num text-[11px] font-semibold">
                {hud.hp}
                <span className="hud-soft"> / {hud.maxHp}</span>
              </span>
            </div>
            <GlassBar value={hud.hp} max={hud.maxHp} color={HP_COLOR} glow="rgba(255,80,110,0.55)" height={7} low={hpLow} />
          </div>
          {/* 태그 파티: 쉬고 있는 동료 체력 (Tab 으로 교대) */}
          {hud.party.length > 1 &&
            hud.party
              .filter((m) => !m.active)
              .map((m) => (
                <div key={m.id} className={`flex items-center gap-2 text-[10px] ${m.hp > 0 ? 'text-white/70' : 'text-white/30'}`}>
                  <span className="w-14 truncate">{m.hp > 0 ? '⇄' : '✕'} {m.name}</span>
                  <div className="flex-1">
                    <GlassBar value={m.hp} max={m.maxHp} color="#7dd3fc" height={3} />
                  </div>
                  <span className="hud-num w-14 text-right">{m.hp > 0 ? `${m.hp}/${m.maxHp}` : '쓰러짐'}</span>
                </div>
              ))}
          <div className="flex items-center gap-2">
            <span className="hud-label w-7">EXP</span>
            <div className="flex-1">
              <GlassBar value={hud.exp} max={hud.expNext} color={EXP_COLOR} glow="rgba(120,240,170,0.4)" height={3} />
            </div>
            <span className="hud-num w-9 text-right text-[10px] hud-soft">{Math.floor((hud.exp / hud.expNext) * 100)}%</span>
          </div>
        </div>

        {hud.others.length > 0 && (
          <div className="mt-2 truncate text-[11px] text-cyan-200/80" title={hud.others.map((o) => `Lv.${o.level} ${o.name}`).join(', ')}>
            같은 차원 {hud.others.length}명 · {hud.others.map((o) => o.name).join(', ')}
          </div>
        )}
        {hud.session.kills > 0 && (
          <div className="mt-2 flex items-center justify-between rounded-xl bg-white/[0.05] px-2.5 py-1.5 text-[10px] leading-4">
            <div className="hud-soft">
              이번 사냥 {Math.floor(hud.session.seconds / 60)}분 · 처치 {hud.session.kills}
              {hud.session.deaths > 0 && <span className="text-rose-300"> · 사망 {hud.session.deaths}</span>}
            </div>
            <div className="hud-num text-right">
              <span className="text-emerald-200">+{hud.session.exp.toLocaleString()}</span>
              <span className="hud-soft"> EXP</span>
              {hud.session.seconds >= 60 && <span className="hud-soft"> · {Math.round((hud.session.exp * 60) / hud.session.seconds)}/분</span>}
            </div>
          </div>
        )}
        {!hud.noNeeds && (
          <div className="mt-2 space-y-1">
            <NeedRow label="피로도" value={hud.fatigue} color="#a78bfa" warn={80} />
            <NeedRow label="배고픔" value={hud.hunger} color="#fdba74" warn={85} />
          </div>
        )}
      </div>

      {/* 타겟 */}
      {t && (
        <div className={`hud-glass absolute left-1/2 top-4 -translate-x-1/2 px-4 py-2.5 ${tall ? `!left-4 w-60 !translate-x-0 ${grown ? 'top-[16rem]' : 'top-[14rem]'}` : touch ? 'w-60' : 'w-72'}`}>
          <div className="mb-1.5 flex items-baseline justify-between gap-2">
            <span className="truncate text-sm font-bold">
              <span className="mr-1.5 rounded-md bg-rose-500/25 px-1.5 py-px text-[10px] font-black text-rose-200">Lv.{t.level}</span>
              {t.name}
            </span>
            <span className="hud-num shrink-0 text-[11px] hud-soft">
              {t.hp.toLocaleString()} / {t.maxHp.toLocaleString()}
            </span>
          </div>
          <GlassBar value={t.hp} max={t.maxHp} color="linear-gradient(90deg, #e11d48, #fb7185)" glow="rgba(244,63,94,0.5)" height={6} />
          <div className="mt-1.5 text-[10px] hud-soft" title="방어 감소 = 100 ÷ (100 + 방어 × (1 − 내 방어 관통))">
            방어 {t.defense} · 내 공격 <span className="font-semibold text-amber-200">{Math.round(t.dealt * 100)}%</span> 적중
          </div>
        </div>
      )}

      {/* 알림 줄: 상자 없이, 오래된 줄일수록 흐리게 */}
      <div className={`absolute w-72 space-y-0.5 text-xs ${tall ? (grown ? 'left-4 top-[21rem]' : 'left-4 top-[19rem]') : touch ? 'left-1/2 top-24 -translate-x-1/2 text-center' : 'bottom-24 left-5'}`}>
        {log.map((l, i) => (
          <div key={l.id} className="hud-log-line hud-shadow font-medium text-white" style={{ opacity: 0.35 + (0.65 * (i + 1)) / log.length }}>
            {l.text}
          </div>
        ))}
      </div>

      {/* AUTO 버튼 */}
      <div className={`absolute ${tall ? 'bottom-48 left-1/2 -translate-x-1/2' : touch ? 'bottom-6 left-1/2 -translate-x-1/2' : 'bottom-5 right-5'}`}>
        <button onClick={onToggleAuto} className={`hud-auto pointer-events-auto ${hud.auto ? 'on' : ''}`} title="자동사냥 켜기/끄기">
          <span className="text-[13px] font-black leading-none tracking-wider">AUTO</span>
          <span className="mt-1 text-[9px] font-bold opacity-70">
            {hud.auto ? 'ON' : 'OFF'}
            {!touch && ' · Z'}
          </span>
        </button>
      </div>

      {!hud.auto && !touch && (
        <div className="hud-glass absolute bottom-28 right-5 max-w-md px-3.5 py-2.5 text-[11px] leading-5 text-white/75">
          <div>
            방향키 걷기 · <span className="hud-kbd">{bindLabel('run')}</span>+방향키 달리기 · <span className="hud-kbd">{bindLabel('jump')}</span> 점프 · 방향키 두 번 = 대시
          </div>
          <div>
            <span className="hud-kbd">Ctrl</span> 공격 · <span className="hud-kbd">QWER</span> 주 근 · <span className="hud-kbd">ASD</span> 부 근 · <span className="hud-kbd">F</span> 말 걸기
          </div>
          <div>
            <span className="hud-kbd">Z</span> 자동사냥 · <span className="hud-kbd">G</span> 퀘스트 · <span className="hud-kbd">I</span> 가방 · <span className="hud-kbd">T</span> 장비 · Ctrl+휠 줌
            {hud.party.length > 1 && (
              <>
                {' '}
                · <span className="hud-kbd">Tab</span> 교대
              </>
            )}
          </div>
        </div>
      )}

      {hud.tagging && <div className="hud-shadow absolute inset-x-0 top-1/3 text-center text-2xl font-black text-sky-100">쓰러졌다 — 다음 캐릭터로 교대</div>}
      {hud.dead && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-b from-black/30 via-black/60 to-black/30 backdrop-blur-[2px]">
          <div className="text-[11px] font-bold tracking-[0.5em] text-rose-300/80">DEFEATED</div>
          <div className="mt-2 text-4xl font-black text-white">쓰러졌습니다</div>
          <div className="mt-3 text-sm text-white/70">
            <span className="hud-num font-bold text-white">{hud.respawnIn}</span>초 후 마을에서 일어나요
          </div>
        </div>
      )}
    </div>
  );
}
