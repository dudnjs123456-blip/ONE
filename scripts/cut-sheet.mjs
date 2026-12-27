// 회색 단색 배경에 여러 개를 나란히 그린 Firefly 그림(몬스터 앞·옆·뒤 / 소품 묶음)을 배경을 지우고 하나씩 잘라 낸다.
// 배경 지우기는 cut-props.mjs 와 같은 방식(테두리에서 이어진 배경 + 안에 갇힌 큰 배경 덩어리), 나누기는 비어 있는 세로 줄 기준.
//   node scripts/cut-sheet.mjs <원본.png> <결과 앞이름> [--h 768] [--names front,side,back]
//   → <앞이름>-<이름>.webp (왼쪽부터)
import { createRequire } from 'module';
const sharp = createRequire(import.meta.url)('sharp');
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const [src, prefix] = argv;
const maxH = +opt('h', 768);
const names = opt('names', '').split(',').filter(Boolean);

const { data, info } = await sharp(src).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const W = info.width, H = info.height, N = W * H;
const cs = [[2, 2], [W - 3, 2], [2, H - 3], [W - 3, H - 3]].map(([x, y]) => { const i = (y * W + x) * 4; return [data[i], data[i + 1], data[i + 2]]; });
const bg = [0, 1, 2].map((c) => cs.reduce((a, v) => a + v[c], 0) / 4);
const dist = (p) => { const i = p * 4; return Math.hypot(data[i] - bg[0], data[i + 1] - bg[1], data[i + 2] - bg[2]); };
const T = 26;
const seen = new Uint8Array(N);
const nbrs = (p) => { const x = p % W, y = (p / W) | 0; return [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, y > 0 ? p - W : -1, y < H - 1 ? p + W : -1]; };
function fill(q) {
  while (q.length) {
    const p = q.pop();
    if (seen[p] || dist(p) > T) continue;
    seen[p] = 1;
    for (const n of nbrs(p)) if (n >= 0 && !seen[n]) q.push(n);
  }
}
const edge = [];
for (let x = 0; x < W; x++) edge.push(x, (H - 1) * W + x);
for (let y = 0; y < H; y++) edge.push(y * W, y * W + W - 1);
fill(edge);
const lab = new Uint8Array(N);
for (let s0 = 0; s0 < N; s0++) {
  if (seen[s0] || lab[s0] || dist(s0) > 12) continue;
  const comp = []; const st = [s0]; lab[s0] = 1;
  while (st.length) {
    const p = st.pop(); comp.push(p);
    for (const n of nbrs(p)) if (n >= 0 && !lab[n] && !seen[n] && dist(n) <= 12) { lab[n] = 1; st.push(n); }
  }
  if (comp.length > 400) fill(comp);
}
for (let p = 0; p < N; p++) {
  if (seen[p]) { data[p * 4 + 3] = 0; continue; }
  if (nbrs(p).some((n) => n >= 0 && seen[n])) data[p * 4 + 3] = Math.min(255, Math.round((255 * (dist(p) - T)) / 40 + 90));
}
// 이어진 덩어리(점이 붙어 있는 것)마다 하나씩. 작은 부스러기는 가장 가까운 큰 덩어리에 붙인다
const comp = new Int32Array(N).fill(-1);
const boxes = [];
for (let s0 = 0; s0 < N; s0++) {
  if (comp[s0] >= 0 || data[s0 * 4 + 3] <= 40) continue;
  const id = boxes.length;
  const bx = { id, x0: W, x1: 0, y0: H, y1: 0, n: 0, px: [] };
  const st = [s0]; comp[s0] = id;
  while (st.length) {
    const p = st.pop(); const x = p % W, y = (p / W) | 0;
    bx.n++; bx.px.push(p);
    if (x < bx.x0) bx.x0 = x; if (x > bx.x1) bx.x1 = x; if (y < bx.y0) bx.y0 = y; if (y > bx.y1) bx.y1 = y;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const q = ny * W + nx;
      if (comp[q] < 0 && data[q * 4 + 3] > 40) { comp[q] = id; st.push(q); }
    }
  }
  boxes.push(bx);
}
const total = boxes.reduce((a, b) => a + b.n, 0);
const big = boxes.filter((b) => b.n > total * 0.03).sort((a, b) => a.x0 - b.x0);
const owner = new Int32Array(boxes.length).fill(-1);
big.forEach((b, i) => (owner[b.id] = i));
for (const b of boxes) {
  if (owner[b.id] >= 0) continue;
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
  let best = 0, bd = Infinity;
  big.forEach((g, i) => {
    const dx = Math.max(g.x0 - cx, 0, cx - g.x1), dy = Math.max(g.y0 - cy, 0, cy - g.y1);
    const d = Math.hypot(dx, dy);
    if (d < bd) { bd = d; best = i; }
  });
  owner[b.id] = best;
}
for (let i = 0; i < big.length; i++) {
  const name = names[i] ?? String(i);
  const out = `${prefix}-${name}.webp`;
  const buf = Buffer.alloc(N * 4);
  for (const b of boxes) if (owner[b.id] === i) for (const p of b.px) {
    data.copy(buf, p * 4, p * 4, p * 4 + 4);
    // 가장자리의 반투명 테두리(배경과 섞인 점)도 같이
    for (const q of nbrs(p)) if (q >= 0 && comp[q] < 0 && data[q * 4 + 3] > 0) data.copy(buf, q * 4, q * 4, q * 4 + 4);
  }
  await sharp(buf, { raw: info }).trim({ threshold: 1 }).resize({ height: maxH, width: maxH, fit: 'inside', withoutEnlargement: true }).webp({ quality: 86, alphaQuality: 90 }).toFile(out);
  const m = await sharp(out).metadata();
  console.log(out, m.width, m.height);
}
const parts = big;
if (names.length && names.length !== parts.length) console.log(`! 조각 ${parts.length}개 (이름 ${names.length}개) — 확인 필요`);
