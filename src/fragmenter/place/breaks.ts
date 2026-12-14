import {
  FIT_EPSILON_PX,
  opensBlock,
  splitRowAt,
  unitCountOf,
  type MeasuredBlock,
  type PageContext,
  type Piece,
} from '../model';
import type { FragmentationProfile, SplitContext } from '../profile';

export const keepsTogether = (
  profile: FragmentationProfile,
  before: MeasuredBlock,
  after: MeasuredBlock,
  context: PageContext,
): boolean =>
  before.keepNext ||
  after.keepPrevious ||
  (profile.canBreakBetween !== undefined &&
    !profile.canBreakBetween(before, after, context));

/** Whether a table's continuations carry its header rows. */
export const wantsRepeatedHeader = (
  profile: FragmentationProfile,
  block: MeasuredBlock,
): boolean =>
  block.repeatHeight > 0 &&
  (profile.tables.repeatHeader === 'always' ||
    (profile.tables.repeatHeader === 'option' && block.repeatHeader));

/** Whether a piece starts inside a table row that splits between lines. */
export const startsInsideSplitRow = ({ block, from }: Piece): boolean =>
  splitRowAt(block, from) !== undefined;

/**
 * Whether a piece of a table holds a row taller than `height` that has no
 * place to be cut at: a kept row measured for a taller page.
 */
export const holdsUncutRowTallerThan = (
  { block, from }: Piece,
  height: number,
): boolean => {
  const opensRow = (unit: number) =>
    block.boundaries[unit] === 'row' || block.boundaries[unit] === 'edge';
  return (
    block.kind === 'table' &&
    block.bounds.some(
      (top, unit) =>
        unit >= from &&
        unit < unitCountOf(block) &&
        opensRow(unit) &&
        opensRow(unit + 1) &&
        block.bounds[unit + 1] - top > height + FIT_EPSILON_PX,
    )
  );
};

/**
 * Where to break `block` so that units `[from, to)` stay in `space`. Returns
 * `from` when nothing of the block may stay.
 *
 * `failOpen` is for a block alone in an empty box: keeps, widows and orphans
 * are ignored and at least one unit is placed, so every page progresses.
 */
export const chooseBreak = (
  profile: FragmentationProfile,
  block: MeasuredBlock,
  from: number,
  space: number,
  context: SplitContext,
  failOpen: boolean,
): number => {
  const splitter = profile.splitters[block.kind];
  const unitCount = unitCountOf(block);
  const heightOf = (to: number) =>
    splitter.pieceHeight(block, from, to, {
      repeatHeader: context.repeatHeader,
    });
  const allowed = (index: number) =>
    splitter.canBreakAt(block, index, context, profile);

  let best = from;
  for (let to = from + 1; to < unitCount; to += 1) {
    if (heightOf(to) > space + FIT_EPSILON_PX) {
      break;
    }
    if (allowed(to)) {
      best = to;
    }
  }

  if (failOpen) {
    if (best > from) {
      return best;
    }
    // Nothing fits: take the smallest piece the block allows, or all of it.
    for (let to = from + 1; to < unitCount; to += 1) {
      if (allowed(to)) {
        return to;
      }
    }
    return unitCount;
  }

  if (block.keepLines || best === from) {
    return from;
  }
  const { orphans, widows } = splitter.minUnits(block, profile);
  if (unitCount - best < widows) {
    let earlier = unitCount - widows;
    while (earlier > from && !allowed(earlier)) {
      earlier -= 1;
    }
    best = Math.min(best, earlier);
  }
  if (best - from < (opensBlock({ block, from }) ? orphans : 1)) {
    return from;
  }
  const adjusted = profile.adjustBreak
    ? profile.adjustBreak({ block, from, to: best }, context)
    : best;
  return Math.min(Math.max(adjusted, from), best);
};
