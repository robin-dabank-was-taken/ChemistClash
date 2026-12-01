// ↑↑↓↓←→←→BA then Enter — unlocks the admin chemist and (on select) locks them in.
const SEQUENCE = [
  'ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown',
  'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight',
  'KeyB', 'KeyA', 'Enter',
];

let progress = 0;

function normalize(code) {
  return code === 'NumpadEnter' ? 'Enter' : code;
}

/** Feed a key code. Returns true when the full sequence just completed. */
export function feedKonami(code) {
  const key = normalize(code);
  if (key === SEQUENCE[progress]) {
    progress += 1;
    if (progress >= SEQUENCE.length) {
      progress = 0;
      return true;
    }
    return false;
  }
  progress = key === SEQUENCE[0] ? 1 : 0;
  return false;
}

export function resetKonami() {
  progress = 0;
}
