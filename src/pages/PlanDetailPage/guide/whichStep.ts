// 갈아타는 길에서 손님이 지금 몇 번째 할 일을 하는지 정한다. 역에서 나와 지나온 노선 바로 옆 길로 되돌아 걷는 일이 흔해서(명동역에서 명동성당),
// "가장 가까운 선"만 보면 걷는 손님에게 지하철을 다시 타라고 한다. 그래서 하던 일의 끝까지 왔는지를 함께 본다.

/** 한 조각 위에서 손님에게 가장 가까운 곳. */
export interface PartSpot {
  /** 길 전체에서 온 만큼(0~1). */
  p: number;
  part: number;
  /** 그 조각에서 떨어진 거리(m). */
  gap: number;
  /** 조각의 처음부터, 끝까지 남은 거리(m). */
  into: number;
  left: number;
  /** 그 자리의 선이 어림으로 이은 것이다. */
  guess: boolean;
}

/** 조각에서 이만큼 안에 있으면 그 길 위다. */
export const OFF_WALK_M = 45;
export const OFF_RIDE_M = 200;
/** 조각의 끝에 거의 왔다: 걷기와 타기. 역은 출구까지 백 미터가 넘기도 한다. */
const END_WALK_M = 40;
const END_RIDE_M = 120;
/** 다음 조각에 이만큼 들어서야 다음 일이다. */
const INTO_M = 30;
/** 다른 조각이 이만큼 더 가까우면 하던 일을 건너뛴 것이다. */
const CLEAR_M = 60;
/** 이 차이는 폰의 위치가 흔들리는 만큼이라, 어느 조각이 더 가까운지 가릴 수 없다. */
const SIDE_M = 20;

export interface StepPart { walk: boolean; rough: boolean }
export const reachOf = (part: StepPart) => (part.walk && !part.rough ? OFF_WALK_M : OFF_RIDE_M);

export function trackSteps() {
  let now = 0;
  let ended = false;
  /** 끝에 온 뒤 다음 조각의 처음에 가장 가까웠던 때. 되돌아 걷는 길 옆을 열차로 지날 때는 이 값이 줄기만 한다. */
  let low = Infinity;
  let maybe = -1;
  return {
    get now() { return now; },
    /** 위치를 잃었다. 하던 일은 그대로 둔다. */
    lost() { maybe = -1; },
    /** sure 는 또렷하고 새로 받은 위치. 그런 위치가 두 번 잇달아 같은 말을 해야 할 일이 넘어간다. 돌려주는 것은 점을 놓을 조각. */
    see(spots: PartSpot[], parts: StepPart[], sure: boolean): PartSpot {
      const cur = spots[now];
      const next = spots[now + 1];
      const closest = Math.min(...spots.map((q) => q.gap));
      // 노선과 인도가 나란하면 걷는 쪽으로 본다. 지하에서는 또렷한 위치가 오지 않으니, 위치가 왔다면 이미 나와서 걷고 있다.
      const near = spots.filter((q) => q.gap <= closest + SIDE_M);
      const best = near.filter((q) => parts[q.part].walk).pop() || near[near.length - 1];
      if (sure && cur.gap <= END_RIDE_M && cur.left <= (parts[now].walk ? END_WALK_M : END_RIDE_M)) ended = true;
      if (sure && ended && next) low = Math.min(low, next.into);
      let want = now;
      if (next && ended && cur.gap <= OFF_RIDE_M && next.gap <= reachOf(parts[now + 1]) && next.into >= low + INTO_M && next.gap <= cur.gap + INTO_M) want = now + 1;
      else if (best.part !== now && best.gap + CLEAR_M < cur.gap) want = best.part;
      if (spots[want].gap > reachOf(parts[want])) want = now;
      if (sure) {
        if (want === now) maybe = -1;
        else if (maybe === want) { now = want; ended = false; low = Infinity; maybe = -1; }
        else maybe = want;
      }
      return spots[want];
    },
  };
}
