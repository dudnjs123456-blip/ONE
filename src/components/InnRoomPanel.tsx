'use client';

import { useEffect, useRef } from 'react';

/**
 * 달빛 여관 객실 계단: 어느 방으로 올라갈지 고른다.
 * 내 방 + 지금 같은 차원에 있는 사람들 방 (구경). 숫자 키 1~9 로도 고른다
 */
export default function InnRoomPanel({
  choices,
  hasRoom,
  onPick,
  onClose,
  touch,
}: {
  choices: { owner: string; name: string; mine: boolean }[];
  hasRoom: boolean;
  onPick: (owner: string) => void;
  onClose: () => void;
  touch: boolean;
}) {
  const keys = useRef({ choices, onPick, onClose });
  keys.current = { choices, onPick, onClose };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const m = /^Digit([1-9])$/.exec(e.code);
      const c = m && keys.current.choices[Number(m[1]) - 1];
      if (c) keys.current.onPick(c.owner);
      if (e.code === 'Escape') keys.current.onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const others = choices.filter((c) => !c.mine);
  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/55 p-3" onClick={onClose}>
      <div
        className="w-full max-w-sm rounded-xl border border-amber-200/30 bg-[#24170f]/95 p-4 text-amber-50 shadow-[0_0_40px_rgba(217,180,92,0.25)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-1 flex items-center justify-between">
          <div className="text-lg font-black">🗝️ 달빛 여관 2층 객실</div>
          <button onClick={onClose} className="rounded px-2 py-1 text-sm text-amber-100/70 hover:bg-white/10 hover:text-white">
            닫기{!touch && ' (Esc)'}
          </button>
        </div>
        <p className="mb-3 text-xs text-amber-100/60">저편 사람마다 방이 하나씩 있어요. 친구 방은 구경만 할 수 있어요.</p>
        <ul className="space-y-1.5">
          {choices.map((c, i) => (
            <li key={c.owner}>
              <button
                onClick={() => onPick(c.owner)}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-amber-300/15 ${c.mine ? 'bg-amber-300/10' : 'bg-white/5'}`}
              >
                <span className="text-2xl">{c.mine ? '🛏️' : '🚪'}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold">
                    {c.name}
                    {!touch && <span className="ml-1 text-xs font-normal text-amber-100/45">({i + 1})</span>}
                  </span>
                  <span className="block text-xs text-amber-100/60">
                    {c.mine ? (hasRoom ? '자기 · 씻기 · 장비 맡기기' : '아직 열쇠가 없어요 — 달래에게 받기') : '놀러 가기 (구경)'}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {others.length === 0 && <p className="mt-3 text-center text-xs text-amber-100/45">지금 같은 차원에 다른 사람이 없어요</p>}
      </div>
    </div>
  );
}
