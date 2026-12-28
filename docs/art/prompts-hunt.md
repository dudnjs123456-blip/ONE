# 프롬프트: 차원 외곽 사냥터 (몬스터 · 길 · 구역 소품)

2026-12-26 결정: 몬스터 · 맵 그림을 이 PC 모델(Animagine)로 뽑으면 메모리를 너무 많이 써서, **Firefly 로 다시 뽑아 적용**한다.
게임에 넣을 땐 납작한 판 금지 → 높이 · 표면 지도로 부풀린 입체 그림판 (`scripts/relief-maps.py`, 그림자 짐승 · 서리와 같은 방식).

## 공통 Firefly 설정
1. 모델: **Gemini Flash** (기준 그림과 같은 모델)
2. **참고 그림(스타일 참조)에 `forest-pano` 원본** (`art/library/bg/forest-pano/original.png`)
3. 배경은 꼭 **평평한 단색 밝은 회색** — 그래야 Claude 가 깔끔히 오려 낸다
4. 한 프롬프트에 3~4장씩 뽑아 다운로드 → Claude 에게 "뽑았어"

---

## A. 몬스터 (앞 · 옆 · 뒤 세 방향 한 장) — 가로 넓게(16:9)
세 방향을 한 장에 그려야 같은 몬스터로 맞는다. Claude 가 셋으로 잘라 각도에 맞춰 바꿔 보여 준다 (그림자 짐승처럼).

공통 끝 문장 (각 프롬프트 뒤에 붙임):
```
Character turnaround sheet: three full-body views of the SAME creature side by side with clear space between them — front view, side view facing left, back view. Same size, same pose height, feet on the same line.
Isolated on a plain flat light grey background, no ground, no shadow, no scenery.
Soft even lighting, hand-painted anime game character art, soft painterly brush strokes, clean readable silhouette, matching the painterly style of the reference image.
No text, no labels, no people other than the creature, no frame.
```

| 번호 | 몬스터 (구역) | 프롬프트 앞부분 |
|---|---|---|
| A1 | 고블린 (고블린 들판 Lv.1) | `A small mischievous goblin for a fantasy action game: green-grey skin, long pointed ears, big yellow eyes, sharp toothy grin, hunched posture, ragged brown leather tunic and belt with pouches, holding a rusty curved dagger.` |
| A2 | 산적 (산적 고개 Lv.3) | `A mountain bandit for a fantasy action game: dark hood and a cloth scarf covering the mouth, scarred eyes, worn leather armor with a fur-trimmed shoulder cape, belts and straps, holding a curved sabre.` |
| A3 | 오우거 (오우거 숲 Lv.6) | `A huge hulking ogre for a fantasy action game: grey-green skin, massive shoulders and arms, small angry eyes, big lower tusks, messy white hair, bone necklace, ragged loincloth with fur, holding a giant wooden club.` |
| A4 | 흑기사 (흑기사 폐허 Lv.9) | `A cursed dark knight for a fantasy action game: full black plate armor with sharp edges, horned helmet with faint glowing red eyes through the visor, tattered dark cape, holding a long greatsword with a dim red glowing line.` |

---

## B. 길 · 바닥 무늬 (이어 붙이는 무늬) — 정사각형(1:1)
게임 빛이 위에 또 비치므로 **고르게 밝게, 그림자 없이, 위에서 평평하게**.

공통 끝 문장:
```
Seamless tileable texture, top-down orthographic view, no perspective, soft even lighting with no cast shadows, medium brightness.
Hand-painted anime game texture, soft painterly brush strokes, clean simple shapes, matching the painterly style of the reference image.
No text, no people, no border, no frame.
```

| 번호 | 무엇 | 프롬프트 앞부분 |
|---|---|---|
| B1 | 사냥터 오솔길 흙 | `A narrow forest trail of packed brown earth, small pebbles, faint footprints and wheel ruts, a few fallen pine needles.` |
| B2 | 구역 공터 (밟혀 다져진 풀밭) | `Trampled clearing ground: patchy flattened grass mixed with bare dark earth, small stones, muted green-teal and brown.` |
| B3 | 폐허 바닥 (흑기사 구역) | `Broken ancient stone floor tiles, cracked dark grey slabs with moss and grass growing in the gaps.` |

---

## C. 구역 소품 그림판 (낱개, 배경 없이) — 정사각형(1:1)
공통 틀:
```
A single [무엇] for a fantasy hunting-ground game, isolated on a plain flat light grey background, centered, full object visible, three-quarter view, no ground shadow.
Hand-painted anime game asset, soft painterly brush strokes, soft even lighting, matching the painterly style of the reference image.
No text, no people, no creatures.
```

| 번호 | 쓰는 곳 | [무엇] |
|---|---|---|
| C1 | 고블린 들판 | `crude goblin hide tent made of patched animal skins on crooked wooden poles` |
| C2 | 고블린 · 산적 | `small campfire ring of stones with charred logs and low orange flames` |
| C3 | 산적 고개 | `stack of wooden supply crates, a barrel and a rolled-up bedroll with rope` |
| C4 | 오우거 숲 | `pile of big gnawed bones and a large horned skull` |
| C5 | 오우거 숲 | `huge old tree stump with a crude stone axe stuck in it` |
| C6 | 흑기사 폐허 | `broken ancient stone pillar, cracked and leaning, with ivy` |
| C7 | 구역 경계 | `short sharpened wooden stake fence section, three stakes tied with rope, a small cloth flag on top` |
| C8 | 구역 입구 | `rustic wooden signpost with a blank plank sign and a small lantern hanging from it` |

C8 팻말은 **비워 두고** 글자(구역 이름 · Lv)는 게임이 위에 쓴다.

---

## 뽑은 뒤 (Claude 가 한다)
1. `node scripts/art.mjs scan` → 고르기 (눈으로 forest-pano 와 비교)
2. 보관함 `add`: A → `--kind monster`, B → `texture`, C → `props` (프롬프트 함께)
3. 오려 내기 `scripts/cut-props.mjs`, A 는 세 방향으로 나누기
4. 입체로: `D:/ai/sd-scripts/venv/Scripts/python.exe scripts/relief-maps.py <그림들>` → `-height` · `-normal`
5. 게임: A → `paintedMonster.ts` (앞 · 옆 · 뒤, 판은 30% 만 카메라 쪽으로), B → `villageScene.ts` 길 · 공터 무늬, C → 구역 소품을 입체 그림판으로 교체

---

## D. 강변 갈대밭 (통로 너머 다음 지역, 2026-12-28)
흑기사 폐허 옆 통로(Lv.10~)로 가는 서울 뒷면의 한강 자리. 설정 · 끝 문장은 위 A · B · C 와 같고, 원본 · 프롬프트 전문은 `art/library/{monster,props,texture}/` 에 있다.

| 번호 | 무엇 | 쓰는 곳 |
|---|---|---|
| D1 | 갈대 가재 (갈대 줄기 창을 든 사람 크기 가재) | 갈대 숲 Lv.10 → `reedCrab` |
| D2 | 늪 두꺼비 (진흙 · 개구리밥을 뒤집어쓴 큰 두꺼비) | 진흙 늪 Lv.12 → `bogToad` |
| D3 | 물안개 귀신 (물안개로 뭉친 사람 꼴, 아래는 안개로 흩어짐) | 안개 여울 Lv.14 → `mistWraith` |
| D4 | 강 이무기 (몸을 S자로 세운 큰 뱀, 짧은 뿔 · 수염) | 이무기 모래톱 Lv.16 → `riverSerpent` |
| D5 | 소품 1: 갈대 · 부들 · 떠밀려 온 나무 · 뒤집힌 나룻배 | 구역 장식 + 갈대 포기 |
| D6 | 소품 2: 돌등 · 그물 말뚝 · 큰 뱀 머리뼈 · 두꺼비 알 진흙 둔덕 | 구역 장식 |
| D7 | 바닥: 눕은 갈대 · 젖은 진흙 · 얕은 물 자갈 · 모래톱 | 네 구역 바닥 |

요령: 몬스터 밑에 바닥 줄이 그려지면 오려 내기가 한 덩어리로 붙는다(이무기) → 줄을 지우고 빈 세로 칸에서 셋으로 자른 뒤 하나씩 `cut-sheet.mjs`. 소품이 위아래로 겹쳐 나오면 왼쪽부터 순서가 섞이니 이름은 눈으로 확인하고 붙인다.
