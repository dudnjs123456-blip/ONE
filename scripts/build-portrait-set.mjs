// 회색 배경 전신 표정 그림들 → 게임 초상화 묶음 (배경 투명). 얼굴 위치가 모두 같은 그림이라 자르는 틀이 하나다.
// node scripts/build-portrait-set.mjs <원본 폴더> <public/portraits/몸/묶음> [--full <전신 투명 PNG 를 둘 폴더>]
import { createRequire } from 'module';
import fs from 'node:fs';
import path from 'node:path';
import { cutPortrait } from './cut-portrait.mjs';
const sharp = createRequire(import.meta.url)('sharp');

const [src, dst] = process.argv.slice(2);
const fi = process.argv.indexOf('--full');
const full = fi > 0 ? process.argv[fi + 1] : null;
if (!src || !dst) throw new Error('원본 폴더와 결과 폴더를 적어 주세요');

/** 기분 그림: 좁은 전신 (꼬리는 양옆에서 부드럽게 사라진다 — 대화창이 옆을 칼같이 자르지 않게) */
const MOODS = ['default', 'smile', 'cry', 'angry', 'surprised', 'shy', 'wink', 'sleepy', 'think'];
/** 848×1264 원본 기준 */
const BODY = { left: 185, top: 50, width: 480, height: 1206, fade: 46 };
/** 손이 틀 밖으로 나가는 그림만 옆으로 조금 옮긴다 */
const SHIFT = { default: 24 };
/** 머리 안쪽 (모든 그림에서 같은 자리) */
const HEAD = [398, 130, 500, 255];
// 모자 방울과 비녀 사이에 갇힌 배경
const GAPS = [[508, 152], [510, 156], [508, 160]];
const BUST = { left: 252, top: 44, width: 346, height: 346 };

fs.mkdirSync(dst, { recursive: true });
if (full) fs.mkdirSync(full, { recursive: true });
for (const f of fs.readdirSync(src).filter((n) => n.endsWith('.png'))) {
  const k = path.basename(f, '.png');
  const { data, info } = await cutPortrait(path.join(src, f), { keep: HEAD, seeds: GAPS });
  const img = () => sharp(data, { raw: info });
  if (full) await img().png({ compressionLevel: 9 }).toFile(path.join(full, k + '.png'));
  if (MOODS.includes(k)) {
    const { fade, ...box } = { ...BODY, left: BODY.left + (SHIFT[k] ?? 0) };
    const c = await img().extract(box).raw().toBuffer();
    for (let y = 0; y < box.height; y++)
      for (let x = 0; x < box.width; x++) {
        const e = Math.min(1, Math.min(x, box.width - 1 - x) / fade);
        c[(y * box.width + x) * 4 + 3] *= e * e * (3 - 2 * e);
      }
    await sharp(c, { raw: { width: box.width, height: box.height, channels: 4 } }).webp({ quality: 88, alphaQuality: 95 }).toFile(path.join(dst, k + '.webp'));
  } else {
    await img().extract(BUST).resize(400, 400).webp({ quality: 88, alphaQuality: 95 }).toFile(path.join(dst, k === 'hurt' ? 'hurt.webp' : `bust-${k}.webp`));
  }
}
console.log(fs.readdirSync(dst).length, '장');
