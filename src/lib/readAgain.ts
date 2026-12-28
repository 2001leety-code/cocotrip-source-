// '다시 읽기'를 방금 눌렀는지. 누르면 경고 줄이 사라졌다 곧바로 다시 생기기도 해서 단추 안에 두면 잊어버린다.
const SHOWN_MS = 700;
const watching = new Set<() => void>();
let timer = 0;
const tell = () => watching.forEach((act) => act());

export const readingAgain = () => timer !== 0;
export const onReadAgain = (act: () => void) => { watching.add(act); return () => { watching.delete(act); }; };
export function forgetReadAgain() { window.clearTimeout(timer); timer = 0; tell(); }
export function pressReadAgain() { window.clearTimeout(timer); timer = window.setTimeout(forgetReadAgain, SHOWN_MS); tell(); }
