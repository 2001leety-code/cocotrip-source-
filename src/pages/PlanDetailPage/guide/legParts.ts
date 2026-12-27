// 길 하나를 지도에 그릴 조각들로 나눈다. 저장된 길이 있으면 그대로, 없는 걷는 길은 지도 조각에서 찾고(streetWay), 그래도 모르면 곧은 점선.
import { metres, streetWay, type LngLat, type WayBy } from '@/lib/maps/streetWay';
import type { MapPart } from './legMap';
import type { GuideLeg, GuidePlace, GuideWay } from './types';

export interface LegStep extends MapPart {
  line: string | null;
  from: string | null;
  to: string | null;
  exit: string | null;
}

/** 걷기로 볼 수 있는 가장 먼 길. 건너뛰어 수단을 모르는 길에만 쓴다. */
const WALKABLE_M = 1800;
/** 이보다 먼 길은 지도 한 장으로 "어디쯤"을 알 수 없다. */
const FARTHEST_M = 80_000;
/** 이보다 짧은 걷기(역 안에서 갈아타기)는 따로 그리지 않는다. */
const STEP_M = 40;

const plain = { line: null, from: null, to: null, exit: null };
const byOf = (kind: MapPart['kind']): WayBy | null => (kind === 'walk' ? 'walk' : kind === 'car' ? 'car' : null);

/** 저장된 길의 처음과 끝이 두 곳과 떨어져 있으면 그 사이는 어림이다. */
const joined = (from: LngLat, path: LngLat[], to: LngLat): Pick<MapPart, 'path' | 'loose'> => ({ path: [from, ...path, to], loose: [metres(from, path[0]) > 8, metres(path[path.length - 1], to) > 8] });

/** 앞 장소를 건너뛰어 플랜의 길이 맞지 않으면 mode 가 'none'(택시와 기사님 차는 그대로)인 leg 로 부른다. 지도를 그릴 수 없으면 null. */
export function legSteps(start: LngLat | null, place: GuidePlace, leg: GuideLeg): LegStep[] | null {
  if (!start || place.lat === null || place.lng === null) return null;
  const end: LngLat = [place.lng, place.lat];
  const far = metres(start, end);
  if (far < 30 || far > FARTHEST_M) return null;
  const rough = (kind: MapPart['kind'], from: LngLat, to: LngLat): LegStep => ({ ...plain, kind, path: [from, to], rough: true });
  const { mode } = leg;
  if (mode === 'ride' || mode === 'driver') return [rough('car', start, end)];
  if (mode === 'none') return far <= WALKABLE_M ? [rough('walk', start, end)] : null;
  const ways = leg.ways || [];
  if (mode === 'walk') {
    const paths = ways.map((way) => way.path);
    return paths.length > 0 && paths.every((path) => path !== null) ? [{ ...plain, kind: 'walk', ...joined(start, paths.flat() as LngLat[], end) }] : [rough('walk', start, end)];
  }
  if (mode !== 'transit') return null;
  const rides = ways.filter((way) => way.kind !== 'walk');
  // 타고 내리는 곳을 하나라도 모르면 엉뚱한 역으로 이을 수 있다. 그때는 두 곳만 곧은 점선으로 잇는다(손님의 점은 진짜 자리에 놓인다).
  if (rides.length === 0 || rides.some((way) => !way.start || !way.end)) {
    const known = leg.steps.filter((step) => step.kind !== 'walk');
    return [rough(known.length > 0 && known.every((step) => step.kind === 'bus') ? 'bus' : 'subway', start, end)];
  }
  const steps: LegStep[] = [];
  let at = start;
  const walk = (saved: GuideWay | undefined, to: LngLat) => {
    if (metres(at, to) < STEP_M) return;
    steps.push(saved && saved.path ? { ...plain, kind: 'walk', ...joined(at, saved.path, to) } : rough('walk', at, to));
  };
  ways.forEach((way, i) => {
    if (way.kind === 'walk') return;
    const before = i > 0 && ways[i - 1].kind === 'walk' ? ways[i - 1] : undefined;
    walk(before, way.start!);
    steps.push({ kind: way.kind, line: way.line, from: way.from, to: way.to, exit: way.exit, path: way.path || [way.start!, way.end!], ...(way.color ? { color: way.color } : {}), ...(way.path ? {} : { rough: true }) });
    at = way.end!;
  });
  const last = ways[ways.length - 1];
  walk(last.kind === 'walk' ? last : undefined, end);
  return steps;
}

/** 곧게 이은 걷는 길과 차 길을 진짜 길로 바꾼다. 하나도 못 찾으면 받은 것 그대로. */
export async function betterSteps(steps: LegStep[]): Promise<LegStep[]> {
  return Promise.all(steps.map(async (step) => {
    const by = step.rough ? byOf(step.kind) : null;
    const way = by ? await streetWay(step.path[0], step.path[step.path.length - 1], by) : null;
    return way ? { ...step, path: way.path, loose: way.loose, rough: false } : step;
  }));
}
