// 회색 단색 배경으로 뽑은 Firefly 소품 그림을 투명 배경 webp 로 자른다 (테두리에서 이어진 배경 + 안에 갇힌 큰 배경 덩어리)
// node scripts/cut-props.mjs <원본.png> <결과.webp>
import { createRequire } from 'module';
const sharp = createRequire(import.meta.url)('sharp');
const [src, dst] = process.argv.slice(2);
const { data, info } = await sharp(src).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const W = info.width, H = info.height, N = W * H;
// 배경색 = 네 모서리 평균
const cs = [[2, 2], [W - 3, 2], [2, H - 3], [W - 3, H - 3]].map(([x, y]) => { const i = (y * W + x) * 4; return [data[i], data[i + 1], data[i + 2]]; });
const bg = [0, 1, 2].map((c) => cs.reduce((a, v) => a + v[c], 0) / 4);
const dist = (p) => { const i = p * 4; return Math.hypot(data[i] - bg[0], data[i + 1] - bg[1], data[i + 2] - bg[2]); };
const T = 28;
const seen = new Uint8Array(N);
const nbrs = (p) => { const x = p % W, y = (p / W) | 0; return [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, y > 0 ? p - W : -1, y < H - 1 ? p + W : -1]; };
function fill(start) {
  const q = start;
  while (q.length) {
    const p = q.pop();
    if (seen[p] || dist(p) > T) continue;
    seen[p] = 1;
    for (const n of nbrs(p)) if (n >= 0 && !seen[n]) q.push(n);
  }
}
// 1) 테두리에서 이어진 배경
const edge = [];
for (let x = 0; x < W; x++) edge.push(x, (H - 1) * W + x);
for (let y = 0; y < H; y++) edge.push(y * W, y * W + W - 1);
fill(edge);
// 2) 안에 갇힌 배경: 배경색에 아주 가까운 큰 덩어리
const lab = new Uint8Array(N);
for (let s0 = 0; s0 < N; s0++) {
  if (seen[s0] || lab[s0] || dist(s0) > 14) continue;
  const comp = []; const st = [s0]; lab[s0] = 1;
  while (st.length) {
    const p = st.pop(); comp.push(p);
    for (const n of nbrs(p)) if (n >= 0 && !lab[n] && !seen[n] && dist(n) <= 14) { lab[n] = 1; st.push(n); }
  }
  if (comp.length > 300) fill(comp);
}
// 3) 가장자리 부드럽게
for (let p = 0; p < N; p++) {
  if (seen[p]) { data[p * 4 + 3] = 0; continue; }
  if (nbrs(p).some((n) => n >= 0 && seen[n])) data[p * 4 + 3] = Math.min(255, Math.round((255 * (dist(p) - T)) / 40 + 90));
}
await sharp(data, { raw: info }).trim({ threshold: 1 }).resize({ width: 512, height: 512, fit: 'inside' }).webp({ quality: 85, alphaQuality: 90 }).toFile(dst);
const m = await sharp(dst).metadata();
console.log(dst, m.width, m.height);
