// 회색 단색 배경으로 뽑은 전신 초상화의 배경을 투명하게 자른다 (은발·흰 꼬리처럼 배경과 밝기가 비슷한 그림용).
// 배경은 색이 거의 없는 회색이고 그림 안의 흰 털은 선(윤곽)으로 닫혀 있다 → 테두리에서 번져 나가며 "지역 배경색"과 아주 가까운 점만 지운다.
import { createRequire } from 'module';
const sharp = createRequire(import.meta.url)('sharp');

/**
 * keep: [x0, y0, x1, y1] 절대 지우지 않는 칸 (은발 정수리처럼 배경색과 똑같아 구멍이 나는 곳)
 * seeds: [[x, y], …] 장신구 사이에 갇힌 배경 자리 (배경색이 아니면 건너뛴다)
 * @returns {Promise<{data: Buffer, info: {width: number, height: number, channels: number}}>} RGBA
 */
export async function cutPortrait(src, { t = 15, hole = 60, keep = null, seeds = [] } = {}) {
  const { data, info } = await sharp(src).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height, N = W * H;
  // 배경색은 위아래로 조금씩 달라진다 → 줄마다 양 끝에서 잰 값을 부드럽게 이어 쓴다
  const row = new Float32Array(H * 3);
  const med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
  const all = [0, 1, 2].map((c) => med([...Array(W).keys()].flatMap((x) => [2, 8, 14].map((y) => data[(y * W + x) * 4 + c]))));
  for (let y = 0; y < H; y++)
    for (let c = 0; c < 3; c++) {
      const v = [];
      for (let x = 1; x < 12; x++) v.push(data[(y * W + x) * 4 + c], data[(y * W + W - 1 - x) * 4 + c]);
      const ok = v.filter((q) => Math.abs(q - all[c]) < 16);
      row[y * 3 + c] = ok.length > 6 ? med(ok) : NaN;
    }
  for (let c = 0; c < 3; c++) {
    let last = all[c];
    for (let y = 0; y < H; y++) row[y * 3 + c] = last = Number.isNaN(row[y * 3 + c]) ? last : last * 0.9 + row[y * 3 + c] * 0.1;
  }
  const dist = (p) => {
    const i = p * 4, r = ((p / W) | 0) * 3;
    return Math.hypot(data[i] - row[r], data[i + 1] - row[r + 1], data[i + 2] - row[r + 2]);
  };
  const D = new Float32Array(N);
  for (let p = 0; p < N; p++) D[p] = dist(p);
  const out = new Uint8Array(N);
  const nb = (p, f) => {
    const x = p % W;
    if (x > 0) f(p - 1);
    if (x < W - 1) f(p + 1);
    if (p >= W) f(p - W);
    if (p < N - W) f(p + W);
  };
  const fill = (st) => {
    while (st.length) {
      const p = st.pop();
      if (out[p] || D[p] > t) continue;
      out[p] = 1;
      nb(p, (n) => !out[n] && st.push(n));
    }
  };
  // 지키는 칸은 배경과 아주 다른 것으로 친다
  if (keep) for (let y = keep[1]; y < keep[3]; y++) for (let x = keep[0]; x < keep[2]; x++) D[y * W + x] = 999;
  const edge = [];
  for (let x = 0; x < W; x++) edge.push(x, (H - 1) * W + x);
  for (let y = 0; y < H; y++) edge.push(y * W, y * W + W - 1);
  fill(edge);
  fill(seeds.map(([x, y]) => y * W + x));
  // 팔·꼬리 사이에 갇힌 배경: 배경색과 거의 똑같고(차이 7 이하) 결이 없는 덩어리
  const lab = new Uint8Array(N);
  for (let s = 0; s < N; s++) {
    if (out[s] || lab[s] || D[s] > 7) continue;
    const comp = [], st = [s];
    lab[s] = 1;
    while (st.length) {
      const p = st.pop();
      comp.push(p);
      nb(p, (n) => !lab[n] && !out[n] && D[n] <= 7 && ((lab[n] = 1), st.push(n)));
    }
    if (comp.length >= hole) {
      // 촘촘히 찬 덩어리만 (털 사이에 흩어진 비슷한 색은 남긴다)
      const set = new Set(comp);
      let inner = 0;
      for (const p of comp) {
        let k = 0;
        nb(p, (n) => set.has(n) && k++);
        if (k === 4) inner++;
      }
      if (inner / comp.length > 0.6) fill(comp);
    }
  }
  // 선 바깥에 생기는 밝은 띠(선명하게 하기 얼룩): 배경보다 밝고 색이 없으면서 바로 안쪽에 어두운 선이 있으면 지운다
  const lum = (p) => data[p * 4] * 0.3 + data[p * 4 + 1] * 0.59 + data[p * 4 + 2] * 0.11;
  const bgLum = (p) => { const r = ((p / W) | 0) * 3; return row[r] * 0.3 + row[r + 1] * 0.59 + row[r + 2] * 0.11; };
  for (let pass = 0; pass < 3; pass++) {
    const kill = [];
    for (let p = 0; p < N; p++) {
      if (out[p] || D[p] === 999) continue;
      let touch = false;
      nb(p, (n) => out[n] && (touch = true));
      const i = p * 4;
      const chroma = Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]);
      if (!touch || lum(p) < bgLum(p) - 12 || chroma > 30) continue;
      const x = p % W, y = (p / W) | 0;
      let dark = false;
      for (let dy = -2; dy <= 2 && !dark; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const X = x + dx, Y = y + dy;
          if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
          const n = Y * W + X;
          if (!out[n] && lum(n) < bgLum(n) - 45) { dark = true; break; }
        }
      if (dark) kill.push(p);
    }
    for (const p of kill) out[p] = 1;
  }
  // 떨어져 나온 부스러기(압축 얼룩)는 지운다. 몸과 떨어져 떠 있는 여우불은 빛만 남긴다 (회색 섞인 테두리 → 푸른 반투명)
  const seen = new Uint8Array(N);
  const glow = new Map();
  for (let s = 0; s < N; s++) {
    if (out[s] || seen[s]) continue;
    const comp = [], st = [s];
    seen[s] = 1;
    while (st.length) {
      const p = st.pop();
      comp.push(p);
      nb(p, (n) => !seen[n] && !out[n] && ((seen[n] = 1), st.push(n)));
    }
    // 비녀 조각처럼 색이 뚜렷한 작은 것은 남긴다
    if (comp.length < 40) {
      const strong = comp.filter((p) => Math.max(data[p * 4], data[p * 4 + 1], data[p * 4 + 2]) - Math.min(data[p * 4], data[p * 4 + 1], data[p * 4 + 2]) > 45).length;
      if (strong < comp.length * 0.3) for (const p of comp) out[p] = 1;
    }
    // 푸른 조각만 불로 본다 (금색 비녀처럼 떨어져 있는 장신구는 그대로 둔다)
    else if (comp.length < N * 0.03 && comp.reduce((v, p) => v + data[p * 4 + 2] - data[p * 4], 0) > 0)
      for (const p of comp) {
        const i = p * 4, r = ((p / W) | 0) * 3;
        const tint = data[i + 2] - data[i] - (row[r + 2] - row[r]); // 푸른 정도
        const white = Math.max(0, lum(p) - bgLum(p) - 12); // 불 한가운데 흰 빛
        const v = Math.min(1, Math.max(tint / 55, white / 12));
        glow.set(p, v * v * (3 - 2 * v));
      }
  }
  // 가장자리 2점: 배경이 섞인 만큼 반투명 + 섞인 회색을 빼서 테두리가 뿌옇지 않게
  const a = new Uint8Array(N).fill(255);
  let ring = [];
  for (let p = 0; p < N; p++) {
    if (out[p]) a[p] = 0;
    else nb(p, (n) => out[n] && ring.push(p));
  }
  for (const [k, soft] of [[0, 60], [1, 34]]) {
    const next = [];
    for (const p of new Set(ring)) {
      if (a[p] !== 255) continue;
      const al = Math.min(1, Math.max(k ? 0.5 : 0.12, D[p] / soft));
      a[p] = Math.round(al * 255) === 255 ? 254 : Math.round(al * 255);
      const r = ((p / W) | 0) * 3;
      for (let c = 0; c < 3; c++) data[p * 4 + c] = Math.max(0, Math.min(255, (data[p * 4 + c] - row[r + c] * (1 - al)) / al));
      nb(p, (n) => a[n] === 255 && next.push(n));
    }
    ring = next;
  }
  for (const [p, al] of glow) {
    if (out[p]) continue;
    const r = ((p / W) | 0) * 3, k = Math.max(al, 0.02);
    for (let c = 0; c < 3; c++) if (k < 0.85 && a[p] >= 254) data[p * 4 + c] = Math.max(0, Math.min(255, (data[p * 4 + c] - row[r + c] * (1 - k)) / k));
    a[p] = Math.round(Math.min(a[p] / 255, al) * 255);
  }
  for (let p = 0; p < N; p++) data[p * 4 + 3] = a[p];
  return { data, info };
}

if (process.argv[1]?.endsWith('cut-portrait.mjs')) {
  const [src, dst] = process.argv.slice(2);
  if (!src || !dst) throw new Error('node scripts/cut-portrait.mjs <원본.png> <결과.png|webp>');
  const { data, info } = await cutPortrait(src);
  await sharp(data, { raw: info }).toFile(dst);
}
