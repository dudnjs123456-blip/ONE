'use client';

import { useState } from 'react';
import { saveProfile, type PlayerProfile } from '@/game/core/profile';
import { PORTRAIT_SETS, playerPortrait, portraitSet } from '@/game/data/portraits';

/** 메뉴용 초상화 묶음 고르기 (기본1 · 산타1 …). 묶음이 하나뿐인 캐릭터에게는 안 보인다. 계정에 저장된다 */
export default function PortraitSetPicker({ profile }: { profile: PlayerProfile }) {
  const [, redraw] = useState(0);
  const sets = PORTRAIT_SETS[profile.body ?? ''];
  if (!sets || sets.length < 2) return null;
  const now = portraitSet(profile.body, profile.portraitSet)?.id;
  return (
    <div className="rounded bg-white/5 p-2">
      <div className="mb-1.5 text-center text-xs text-white/60">🖼️ 대화 초상화</div>
      <div className="grid grid-cols-2 gap-2">
        {sets.map((s) => (
          <button
            key={s.id}
            aria-pressed={s.id === now}
            onClick={() => {
              profile.portraitSet = s.id;
              saveProfile(profile);
              redraw((n) => n + 1);
            }}
            className={`flex flex-col items-center gap-1 rounded-lg border py-2 text-xs font-bold ${s.id === now ? 'border-amber-300 bg-amber-300/20 text-amber-100' : 'border-white/10 bg-white/5 text-white/70 hover:bg-white/15'}`}
          >
            <span className="relative block h-12 w-12 overflow-hidden rounded-full bg-gradient-to-b from-sky-200/30 to-indigo-900/60">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={playerPortrait(profile.body, '기본', s.id) ?? ''} alt="" draggable={false} className="absolute max-w-none select-none" style={{ width: '260%', left: '-82%', top: '-18%' }} />
            </span>
            {s.label}
          </button>
        ))}
      </div>
    </div>
  );
}
