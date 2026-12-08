# 프롬프트: 경계 마을 새 단장 (프롤로그 화풍으로)

2026-11-28 사용자 결정: 경계 마을도 프롤로그처럼 **그림부터 전부** 바꾼다.
지금 마을은 벽·지붕·바닥·성벽 무늬를 전부 코드로 그린다(`src/game/render/villageScene.ts`).
이것을 Firefly 그림으로 바꾸고, 성벽 너머에 프롤로그처럼 그린 먼 풍경을 세운다.

다시 쓰는 것 (새로 안 뽑음): 프롤로그 나무 5종(`public/prologue/trees`), 덤불·고사리·풀·바위·통나무·버섯(`public/prologue/props`).

## 진행 (2026-11-28)
| 번호 | 상태 | 보관함 · 게임 파일 |
|---|---|---|
| A1 | 뽑음 (밝은 점만 기준 초과, 5/6) · **게임엔 아직 안 씀** | `art/library/bg/village-north` |
| A2 | 뽑음 (6/6) · **게임엔 아직 안 씀** | `art/library/bg/village-south` |
| B1 | 적용 — 회벽 칸 → `public/village/plaster.webp`, 기둥 → `beam.webp` (나무 기둥은 3D 막대라 그림에서 따로 잘라 씀) | `art/library/texture/village-plaster-timber` |
| B2 | 적용 (2026-11-29) — 그대로 → `public/village/stone.webp`, 성벽·포탈 돌(`M.block`, `M.stone`) | `art/library/texture/village-stone` |
| B3 | 적용 (2026-12-07) — `public/village/roof.webp`, 무채색 그림에 집마다 지붕 색을 1.6배 밝혀 곱함, 비늘 방향 때문에 거울 반복 대신 그냥 반복 (11-29 첫 시도는 크레딧 부족으로 실패) | `art/library/texture/village-roof` |
| B5 | 적용 — `public/village/plaza.webp`, 광장 원. 그림이 밝아 0x8a96a6 로 눌러 씀 | `art/library/texture/village-plaza` |
| B6 | 적용 — `public/village/dirt.webp`, 마을 흙바닥 | `art/library/texture/village-dirt` |
| B7 | 적용 — `public/village/plank.webp`, 문·노점·상자·통 | `art/library/texture/village-plank` |
| C1~C5 | 적용 (2026-12-08) — Gemini 3.1 (Nano Banana 2, 장당 20 크레딧), `scripts/cut-props.mjs` 로 회색 배경 잘라 `public/village/props/` (lamp·stall·cart·barrels·flowers). 카메라 쪽 판 한 장(`paintedProps`), 꽃밭은 카메라 쪽으로 눕힘. 과일 노점·통·상자·수레·남쪽 가로등 2개를 3D 도형 대신 그림으로, 무구 노점(상점)은 3D 유지 | `art/library/props/village-prop-*` |
| B4 | 적용 — 아래 안개 낀 부분 빼고 위쪽만 → `public/village/cobble.webp` (2번 반복) | `art/library/texture/village-cobble` |

나무: 예전 도형 나무 3그루 → 프롤로그 그림 나무(tree-1·2·4)를 판 3장 엇갈려 세움 + 덤불 5개 (`paintedPlants`). 쿼터뷰라 집 뒤에 가려 윗부분만 보이는 곳이 많다.

같이 바꾼 것: 하늘·안개 색 보라 0x3a2a63 → 안개 남색 0x1b2a3d, 반구광·달빛 연보라 → 차가운 은빛 (`fieldRenderer.ts`).

**먼 풍경(A)을 못 쓰는 이유:** 마을 카메라는 쿼터뷰(높이 8.5·뒤 9, PC 세로 시야 45°)라 화면 맨 위 시선도 아래로 약 21° 내려가서 땅에 닿는다. 하늘이 화면에 안 나온다. 쓰려면 카메라를 낮추거나(조작감 바뀜), 성문 밖으로 나갈 때 잠깐 보여 주는 장면·로딩 화면 등에 쓴다.

배운 점: Gemini 3.0 (Nano Banana Pro) 에 forest-pano 를 참조로 넣으면 무늬(B)도 아래쪽을 안개처럼 어둡게 그리려 한다 → 무늬 프롬프트엔 `uniform brightness from top to bottom, no fog, no fade` 를 덧붙인다.

## 공통 Firefly 설정
- 모델: **Gemini Flash** (기준 그림과 같은 모델)
- 참고 그림(스타일 참조): 표에 적힌 기준 그림 원본 (`art/library/bg/<id>/original.png`)
- 한 프롬프트에 4장씩 뽑아 Downloads 에 받고 "뽑았어"

## A. 먼 풍경 (성벽 너머 하늘·산) — 가로 가장 넓게(21:9), 참고: cliff-vista
마을 카메라는 위에서 비스듬히 보므로 화면 위쪽 성벽 너머로 보인다. 아래 1/3 은 안개색으로 비워 성벽 뒤에 자연스럽게 녹게 한다.

### A1. 북쪽 (성문 밖 들판 · 산)
```
Painted anime background art for a video game, ultra wide panorama, night.
Beyond a low stone wall line: a wide misty meadow of silvery grass, a dirt road winding toward dark rolling hills, the edge of a misty pine forest, layered mountains fading into blue haze, a faint shimmering crack of pale light high in the sky.
A huge pale silver moon on the upper left with a soft halo, a starry deep navy sky.
The bottom third of the image fades smoothly into flat even fog color (#1b2a3d) with no ground details, so it can blend into a game scene.
No people, no creatures, no buildings, no text.
Palette: deep navy, blue-teal, cold silver moonlight.
Soft painterly anime background style, clean, high detail, atmospheric depth, matching the painterly style and colors of the reference image.
```

### A2. 남쪽 (포탈 뒤 안개 숲) — 참고: forest-pano
```
Painted anime background art for a video game, ultra wide panorama, night.
A dense misty pine forest close behind a village, tall dark trunks as near silhouettes, farther trees paler and paler until they dissolve into thick blue-teal fog, a few distant rocky peaks above the treeline.
Soft cold moonlight from the upper left, a few tiny glowing cyan spores drifting between the trees.
The bottom third of the image fades smoothly into flat even fog color (#1b2a3d) with no ground details, so it can blend into a game scene.
No people, no creatures, no buildings, no text.
Palette: deep navy, blue-teal, cold silver moonlight.
Soft painterly anime background style, clean, high detail, atmospheric depth, matching the painterly style and colors of the reference image.
```

## B. 이어 붙이는 무늬 (벽·지붕·바닥) — 정사각형(1:1), 참고: forest-pano
게임 조명(달빛·등불)이 위에 또 비치므로 그림 자체는 **고르게 밝게, 그림자 없이, 정면에서 평평하게** 뽑는다. 너무 어두우면 게임에서 새까매진다.

공통 끝 문장 (각 프롬프트 뒤에 붙음):
```
Seamless tileable texture, flat orthographic front view, no perspective, soft even lighting with no cast shadows, medium brightness.
Hand-painted anime game texture, soft painterly brush strokes, clean simple shapes, matching the painterly style of the reference image.
No text, no people, no border, no frame.
```

| 번호 | 무엇 | 프롬프트 앞부분 |
|---|---|---|
| B1 | 집 회벽 + 나무 기둥 (하프팀버) | `A plastered cottage wall with dark wooden half-timber beams in a simple grid, slightly worn pale blue-grey plaster.` |
| B2 | 돌 기초·성벽 돌 | `A wall of irregular stacked grey-blue fieldstones with dark mortar, a little moss in the cracks.` |
| B3 | 지붕 (나무 비늘 기와) | `Overlapping rounded wooden roof shingles in neat rows, neutral light grey-brown color.` (색은 집마다 코드에서 입힌다 → 무채색에 가깝게) |
| B4 | 큰길 자갈 (위에서 본) | `Top-down view of a cobblestone road, rounded grey-blue stones of mixed sizes tightly packed, thin dark gaps.` |
| B5 | 광장 돌바닥 (위에서 본) | `Top-down view of large flat square paving stones, pale blue-grey, slightly uneven, worn edges.` |
| B6 | 흙 바닥 + 풀 (위에서 본) | `Top-down view of packed dark earth ground with small pebbles and sparse short grass tufts, muted brown and teal.` |
| B7 | 나무 판자 (문·노점·상자) | `Vertical weathered wooden planks with simple iron nails, muted brown with a cool blue tint.` |

## C. 그림판 (낱개 그림, 배경 없이) — 정사각형(1:1), 참고: forest-pano
나중에 투명 배경으로 잘라 세운다. 배경은 **평평한 단색 회색**으로 받아야 자르기 쉽다.
```
A single [무엇] for a fantasy village game, isolated on a plain flat light grey background, centered, full object visible, no ground shadow.
Hand-painted anime game asset, soft painterly brush strokes, night palette of deep navy, blue-grey and cold silver moonlight with small warm orange light, matching the painterly style of the reference image.
No text, no people.
```
| 번호 | [무엇] |
|---|---|
| C1 | `wrought iron street lamp post with a small hanging glass lantern glowing warm orange` |
| C2 | `wooden market stall with a striped cloth awning and baskets of fruit` |
| C3 | `small wooden cart with a pile of hay` |
| C4 | `cluster of wooden barrels and crates` |
| C5 | `flower bed with small pale blue and white flowers` |

## 뽑은 뒤 (Claude 가 한다)
1. `node scripts/art.mjs scan` — A 는 기준서 숫자 범위로 본다. B·C 는 밝기 기준이 다르니(고르게 밝게) 눈으로 보고, 합격 범위는 첫 묶음을 보고 `style-bible.json` 에 따로 만든다.
2. 고른 그림을 보관함에 `add` (A=bg, B=texture, C=props), 프롬프트도 함께.
3. 게임 넣기: A → 성벽 너머 원통 배경, B → `villageScene.ts` 코드 무늬 대신(이음매 확인), C → 그림판, 나무·덤불은 프롤로그 것 재사용.
4. 화면 효과도 프롤로그에 맞춤: 땅 안개, 빛 번짐(블룸), 반딧불이·포자.
