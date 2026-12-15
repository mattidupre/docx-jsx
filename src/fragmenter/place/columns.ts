import {
  FIT_EPSILON_PX,
  type MeasuredRegion,
  type PageContext,
  type Piece,
  type Placement,
  type StartKind,
} from '../model';
import type { FragmentationProfile } from '../profile';
import { fill } from './fill';
import { marginBelowOf } from './margins';
import { packMasonry } from './masonry';

export type ColumnsResult = {
  columns: Array<Array<Placement>>;
  used: number;
  /**
   * Where the columns end with the bottom margins of their last blocks: each
   * column is a formatting context of its own, which holds those margins, so
   * the region takes that much of the page.
   */
  extent: number;
  rest: Array<Piece>;
  forcedPage: boolean;
};

/** The pieces a region's columns take from, and the box they fill. */
export type RegionFill = {
  pieces: ReadonlyArray<Piece>;
  region: { stackIndex: number; region: MeasuredRegion };
  height: number;
  atTop: undefined | StartKind;
  mustProgress: boolean;
  hasContentAbove: boolean;
  /** Whether the columns are shorter than the space left for them. */
  shortened: boolean;
  spaceAbove: undefined | number;
  context: Omit<PageContext, 'used'>;
};

const fillColumns = (
  profile: FragmentationProfile,
  {
    pieces,
    region,
    height,
    atTop,
    mustProgress,
    hasContentAbove,
    shortened,
    spaceAbove,
    context,
  }: RegionFill,
): ColumnsResult => {
  const columns: Array<Array<Placement>> = [];
  let rest: Array<Piece> = [...pieces];
  let used = 0;
  let extent = 0;
  let forcedPage = false;
  for (
    let column = 0;
    column < region.region.columnCount && rest.length > 0;
    column += 1
  ) {
    const startKind = column === 0 ? atTop : 'column';
    const result = fill(
      profile,
      rest,
      {
        height,
        atTop: startKind,
        isColumn: true,
        mustProgress: mustProgress && column === 0,
        // The next column is no taller than this one, unless the columns
        // are shorter than their space, as while balancing.
        chainCanMove: column === 0 ? !mustProgress : shortened,
        hasContentAbove: hasContentAbove && column === 0,
        spaceAbove: column === 0 ? spaceAbove : undefined,
        context: {
          ...context,
          startKind: startKind ?? context.startKind,
          boxHeight: height,
          columnIndex: column,
        },
      },
      region,
    );
    columns.push(result.placed);
    used = Math.max(used, result.used);
    extent = Math.max(extent, result.used + marginBelowOf(result.placed));
    rest = result.rest;
    if (result.stop === 'forced-page') {
      forcedPage = true;
      break;
    }
  }
  return { columns, used, extent, rest, forcedPage };
};

/** How far into the pieces a fill got: fewer left, or less of the first. */
const consumedAtLeast = (
  result: ColumnsResult,
  target: ColumnsResult,
): boolean =>
  result.rest.length < target.rest.length ||
  (result.rest.length === target.rest.length &&
    (result.rest.length === 0 || result.rest[0].from >= target.rest[0].from));

const resolveColumnFill = (
  profile: FragmentationProfile,
  region: MeasuredRegion,
): 'balance-last' | 'balance-all' | 'sequential' => {
  if (profile.columns.fill !== 'style') {
    return profile.columns.fill;
  }
  return region.fill === 'auto'
    ? 'sequential'
    : region.fill === 'balance-all'
      ? 'balance-all'
      : 'balance-last';
};

/**
 * Fills the columns of a region in the space left on a page, `height`, and
 * balances them as the profile says: the balanced height is the shortest one
 * that still takes as much as the full height does, found by bisection. The
 * page has content above the region when the region need not progress.
 */
export const fillRegion = (
  profile: FragmentationProfile,
  regionFill: Omit<RegionFill, 'hasContentAbove' | 'shortened'>,
): ColumnsResult => {
  const { region, height: available, mustProgress } = regionFill;
  const run = (height: number, progress: boolean) =>
    (region.region.masonry ? packMasonry : fillColumns)(profile, {
      ...regionFill,
      height,
      mustProgress: progress,
      hasContentAbove: !mustProgress,
      shortened: height < available,
    });
  const result = run(available, mustProgress);
  const mode = resolveColumnFill(profile, region.region);
  const balance =
    !result.forcedPage &&
    (mode === 'balance-all' ||
      (mode === 'balance-last' && result.rest.length === 0));
  if (!balance || !consumedAtLeast(run(available, false), result)) {
    return result;
  }
  let low = 0;
  let high = available;
  while (high - low > FIT_EPSILON_PX / 2) {
    const middle = (low + high) / 2;
    if (consumedAtLeast(run(middle, false), result)) {
      high = middle;
    } else {
      low = middle;
    }
  }
  return run(high, false);
};
