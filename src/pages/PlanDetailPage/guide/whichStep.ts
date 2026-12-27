// 갈아타는 길에서 손님이 지금 몇 번째 할 일을 하는지 정한다. 역에서 나와 지나온 노선 바로 옆 길로 되돌아 걷는 일이 흔해서(명동역에서 명동성당),
// "가장 가까운 선"만 보면 걷는 손님에게 지하철을 다시 타라고 한다. 그래서 그 조각을 앞으로 가는지 뒤로 가는지를 함께 본다.

/** 한 조각 위에서 손님에게 가장 가까운 곳. */
export interface PartSpot {
  /** 길 전체에서 온 만큼(0~1). */
  p: number;
  part: number;
  /** 그 조각에서 떨어진 거리(m). */
  gap: number;
  /** 조각의 처음부터 온 거리(m). */
  into: number;
  /** 조각의 길이(m). */
  long: number;
  /** 그 자리의 선이 어림으로 이은 것이다. */
  guess: boolean;
}

/** 조각에서 이만큼 안에 있으면 그 길 위다. */
export const OFF_WALK_M = 45;
export const OFF_RIDE_M = 200;
/** 한 조각을 따라 이만큼 움직여야 앞으로 가는지 뒤로 가는지 안다. 폰이 알려 준 오차가 크면 그 두 배. */
const MOVE_M = 40;
/** 다른 조각이 이만큼 더 가까우면 하던 일의 길을 떠난 것이다. */
const CLEAR_M = 60;
/** 이 차이는 폰의 위치가 흔들리는 만큼이라, 어느 조각이 더 가까운지 가릴 수 없다. */
const SIDE_M = 20;

export interface StepPart { walk: boolean; rough: boolean }
export const reachOf = (part: StepPart) => (part.walk && !part.rough ? OFF_WALK_M : OFF_RIDE_M);

/** 한 조각을 따라 어느 쪽으로 움직이는가. way 는 앞으로 1, 뒤로 -1, 아직 모름 0. */
interface Move { low: number; high: number; way: number }

export function trackSteps() {
  let now = 0;
  let maybe = -1;
  let moves: (Move | null)[] = [];
  const moved = (k: number, into: number, far: number): void => {
    const m = moves[k];
    if (!m) { moves[k] = { low: into, high: into, way: 0 }; return; }
    if (m.way >= 0) m.high = Math.max(m.high, into);
    if (m.way <= 0) m.low = Math.min(m.low, into);
    if (m.way <= 0 && into >= m.low + far) { m.way = 1; m.high = into; }
    else if (m.way >= 0 && into <= m.high - far) { m.way = -1; m.low = into; }
  };
  return {
    get now() { return now; },
    /** 위치를 잃었다. 하던 일은 그대로 두고, 움직이던 쪽은 잊는다. */
    lost() { maybe = -1; moves = []; },
    /** sure 는 또렷하고 새로 받은 위치. 그런 위치가 두 번 잇달아 같은 말을 해야 할 일이 넘어간다. 돌려주는 것은 점을 놓을 조각. */
    see(spots: PartSpot[], parts: StepPart[], sure: boolean, blur = 0): PartSpot {
      // 갈아타러 잠깐 걷는 길은 그 절반만 움직여도 안다. 길보다 많이 움직이라고 하면 버스를 기다릴 때까지 지하철 안내가 남는다.
      // 지금 탄 노선도 다음이 짧은 걷기면 같다(아직 안 탄 노선은 아니다. 정류장으로 걷는 길과 나란하면 일찍 탄 것이 된다). 온 쪽으로 되돌아 걸으면 노선을 뒤로 가는 것이라, 걷기보다 늦게 알면 안 된다.
      const far = (k: number) => Math.min(Math.max(MOVE_M, blur * 2), Math.max(SIDE_M, Math.min(spots[k].long, k === now && parts[k + 1]?.walk ? spots[k + 1].long : Infinity) / 2));
      if (sure) spots.forEach((q, k) => { if (q.gap <= reachOf(parts[k])) moved(k, q.into, far(k)); else moves[k] = null; });
      const closest = Math.min(...spots.map((q) => q.gap));
      const near = spots.filter((q) => q.gap <= Math.min(closest + SIDE_M, reachOf(parts[q.part])));
      const along = near.filter((q) => moves[q.part]?.way === 1);
      // 다음에 할 짧은 길 위라면 그 절반만 떨어져도 떠난 것이다(지하에서 위치가 없다가 나와서 잡혔을 때).
      const best = spots.find((q) => q.gap === closest) || spots[now];
      const gone = spots[now].gap > closest + (best.part > now ? Math.min(CLEAR_M, Math.max(SIDE_M, best.long / 2)) : CLEAR_M);
      let want = now;
      if (near.length && !along.some((q) => q.part === now)) {
        // 앞으로 따라가는 조각이 있으면 그것이 할 일이다. 지나온 일로는 그 길을 아주 떠났을 때만 돌아간다(역 쪽으로 잠깐 되돌아 걸을 때).
        const next = along.find((q) => q.part > now) || (gone ? along[along.length - 1] : undefined);
        if (next) want = next.part;
        // 아직 어느 쪽으로 가는지 모르는데 하던 길은 아니다. 나란한 것 가운데 먼저 하는 일을 보여 준다(내릴 역이 적힌 지하철).
        // 뒤로 가고 있는 길은 아니다. 그때는 조금 떨어져 있어도 앞으로 따라가는 노선이다.
        else if (gone) want = (near.find((q) => moves[q.part]?.way !== -1) || spots.find((q) => q.gap <= reachOf(parts[q.part]) && moves[q.part]?.way === 1) || spots[now]).part;
      }
      if (sure) {
        if (want === now) maybe = -1;
        else if (maybe === want) { now = want; maybe = -1; }
        else maybe = want;
      }
      return spots[want];
    },
  };
}
