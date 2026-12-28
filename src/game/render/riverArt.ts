/** 강변 갈대밭 소품 그림 (public/field/props/<이름>.webp, Firefly art/library/props/river-props-*) 가로/세로 비율 */
export const RIVER_PROP_ASPECT: Record<string, number> = {
  reeds: 290 / 436,
  cattails: 317 / 374,
  driftwood: 355 / 289,
  rowboat: 358 / 257,
  'stone-lantern': 227 / 512,
  'net-poles': 486 / 469,
  'serpent-skull': 512 / 237,
  'mud-mound': 469 / 175,
};

/** 얇은 물건은 덜 부풀린다 (그물 · 갈대) */
export const RIVER_PROP_THIN: Record<string, number> = { 'net-poles': 0.05, reeds: 0.08, cattails: 0.08 };
