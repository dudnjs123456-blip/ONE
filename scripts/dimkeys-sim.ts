// 차원 조작: Ctrl 한 키 = 무작위 팔·다리 공격 (누르는 동안 같은 것), 방향키 걷기, 숙이기 없음 (npm run test:dimkeys)
import { FieldWorld } from '../src/game/core/field';
import { AutoHuntController, DimensionKeyboardController } from '../src/game/core/fieldControllers';
import { Keyboard, NEUTRAL_INPUT } from '../src/game/core/input';
import { newProfile } from '../src/game/core/profile';

function check(name: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${detail}`);
  if (!ok) process.exitCode = 1;
}

const kb = new Keyboard();
let r = 0;
const seq = [0.1, 0.3, 0.6, 0.9];
const ctl = new DimensionKeyboardController(kb, undefined, () => seq[r++ % seq.length]);
const w = new FieldWorld({ read: () => ({ move: null, input: NEUTRAL_INPUT }) }, new AutoHuntController(), newProfile());

const pressed = () => ctl.read(w).input.buttons.findIndex(Boolean);
check('nothing pressed → no attack', pressed() === -1);

const seen: number[] = [];
for (let i = 0; i < 4; i++) {
  kb.setVirtual('ControlLeft', true);
  const a = pressed();
  const b = pressed();
  check(`Ctrl press ${i + 1}: one limb, same while held`, a >= 0 && a === b, `(버튼 ${a + 1})`);
  seen.push(a);
  kb.setVirtual('ControlLeft', false);
  pressed();
}
check('each new press can pick a different limb (all four)', new Set(seen).size === 4, `(${seen.map((s) => s + 1).join(',')})`);

// 같은 공격이 연달아 나오지 않는다 (무작위가 계속 같은 값을 내도)
{
  const kb2 = new Keyboard();
  const same = new DimensionKeyboardController(kb2, undefined, () => 0.1);
  const got: number[] = [];
  for (let i = 0; i < 12; i++) {
    kb2.setVirtual('ControlLeft', true);
    got.push(same.read(w).input.buttons.findIndex(Boolean));
    kb2.setVirtual('ControlLeft', false);
    same.read(w);
  }
  const real = new DimensionKeyboardController(kb2, undefined);
  let prev = -1;
  let repeats = 0;
  const counts = [0, 0, 0, 0];
  for (let i = 0; i < 400; i++) {
    kb2.setVirtual('ControlLeft', true);
    const b = real.read(w).input.buttons.findIndex(Boolean);
    if (b === prev) repeats++;
    counts[b]++;
    prev = b;
    kb2.setVirtual('ControlLeft', false);
    real.read(w);
  }
  const noRepeat = got.every((b, i) => b >= 0 && (i === 0 || b !== got[i - 1]));
  check('no same limb twice in a row', noRepeat && repeats === 0 && counts.every((c) => c > 60), `(고정 무작위 ${got.map((b) => b + 1).join('')}, 실제 400번 연속 ${repeats}, 분포 ${counts.join('/')})`);
}

kb.setVirtual('ArrowRight', true);
const c = ctl.read(w);
check('arrow keys walk', !!c.move && c.move.x === 1);
kb.setVirtual('ArrowRight', false);
ctl.read(w);

kb.setVirtual('ArrowDown', true);
kb.setVirtual('ShiftLeft', true);
kb.setVirtual('ControlRight', true);
const d = ctl.read(w);
check('no crouch in the other world (Shift + attack stays standing)', d.input.dir !== 1 && d.input.dir !== 2 && d.input.dir !== 3, `(dir ${d.input.dir})`);
check('right Ctrl attacks too', d.input.buttons.some(Boolean));
