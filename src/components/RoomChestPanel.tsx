'use client';

import { useEffect, useRef, useState } from 'react';
import type { FieldWorld } from '@/game/core/field';
import { CHEST_SIZE } from '@/game/data/inn';
import { EQUIPS, ensureGear, type EquipDef, type Rarity } from '@/game/data/equipment';

const RARITY_CLS: Record<Rarity, string> = {
  common: 'border-white/15',
  rare: 'border-sky-400/60',
  epic: 'border-fuchsia-400/70',
};

const effect = (e: EquipDef) => [e.hp ? `HP +${e.hp}` : '', e.power ? `공격력 +${Math.round(e.power * 100)}%` : ''].filter(Boolean).join(' · ');

/**
 * 내 방 보관함: 가방의 차원 장비를 맡기고 꺼낸다 (끼고 있는 장비는 장비창(T)에서 먼저 벗는다).
 * 보관함은 내 방에만 있고, 다른 사람은 열 수 없다
 */
export default function RoomChestPanel({ world, onClose, touch }: { world: FieldWorld; onClose: () => void; touch: boolean }) {
  const [, redraw] = useState(0);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape' && !e.repeat) close.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const bag = ensureGear(world.profile).owned;
  const chest = world.chest;
  const act = (r: { ok: boolean; message: string }) => {
    setMsg({ ok: r.ok, text: r.message });
    redraw((n) => n + 1);
  };

  const List = ({ ids, empty, verb, onAct }: { ids: string[]; empty: string; verb: string; onAct: (id: string) => void }) => (
    <ul className="max-h-64 space-y-1 overflow-y-auto pr-1">
      {ids.length === 0 && <li className="rounded-lg bg-black/20 px-3 py-4 text-center text-xs text-amber-100/40">{empty}</li>}
      {ids.map((id, i) => {
        const e = EQUIPS[id];
        if (!e) return null;
        return (
          <li key={`${id}-${i}`}>
            <button onClick={() => onAct(id)} className={`flex w-full items-center gap-2 rounded-lg border bg-white/5 px-2 py-1.5 text-left hover:bg-amber-300/15 ${RARITY_CLS[e.rarity]}`}>
              <span className="text-xl">{e.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-bold">{e.name}</span>
                <span className="block truncate text-[10px] text-emerald-300">{effect(e)}</span>
              </span>
              <span className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[10px]">{verb}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/55 p-3" onClick={onClose}>
      <div
        className="w-full max-w-xl rounded-xl border border-amber-200/30 bg-[#24170f]/95 p-4 text-amber-50 shadow-[0_0_40px_rgba(217,180,92,0.25)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-1 flex items-center justify-between">
          <div className="text-lg font-black">📦 내 방 보관함</div>
          <button onClick={onClose} className="rounded px-2 py-1 text-sm text-amber-100/70 hover:bg-white/10 hover:text-white">
            닫기{!touch && ' (Esc)'}
          </button>
        </div>
        <p className="mb-3 text-xs text-amber-100/60">당장 안 쓰는 장비는 여기 맡겨 두세요. 끼고 있는 장비는 장비창(T)에서 먼저 벗어야 해요.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <div className="mb-1 flex justify-between text-xs font-bold text-amber-100/80">
              <span>🎒 가방</span>
              <span className="tabular-nums text-amber-100/50">{bag.length}개</span>
            </div>
            <List ids={bag} empty="가방이 비어 있어요" verb="맡기기 →" onAct={(id) => act(world.storeGear(id))} />
          </div>
          <div>
            <div className="mb-1 flex justify-between text-xs font-bold text-amber-100/80">
              <span>📦 보관함</span>
              <span className="tabular-nums text-amber-100/50">
                {chest.length}/{CHEST_SIZE}
              </span>
            </div>
            <List ids={chest} empty="보관함이 비어 있어요" verb="← 꺼내기" onAct={(id) => act(world.takeGear(id))} />
          </div>
        </div>
        {msg && <div className={`mt-3 rounded-lg px-3 py-2 text-center text-sm ${msg.ok ? 'bg-emerald-500/15 text-emerald-200' : 'bg-red-500/15 text-red-200'}`}>{msg.text}</div>}
      </div>
    </div>
  );
}
