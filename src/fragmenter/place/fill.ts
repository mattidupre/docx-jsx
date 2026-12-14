import {
  FIT_EPSILON_PX,
  opensBlock,
  unitCountOf,
  type MeasuredBlock,
  type MeasuredRegion,
  type PageContext,
  type Piece,
  type Placement,
  type StartKind,
} from '../model';
import type { FragmentationProfile, SplitContext } from '../profile';
import { chooseBreak, keepsTogether, wantsRepeatedHeader } from './breaks';
import { combineMargins, trimInsetOf, trimReserveOf } from './margins';

export type FillStop =
  'end' | 'full' | 'forced-page' | 'forced-column' | 'region';

export type FillResult = {
  placed: Array<Placement>;
  used: number;
  rest: Array<Piece>;
  stop: FillStop;
};

export type Box = {
  height: number;
  /** How the box started, or `undefined` part way down a page. */
  atTop: undefined | StartKind;
  isColumn: boolean;
  /** Whether the box must take something even if nothing fits. */
  mustProgress: boolean;
  /**
   * Whether a later box can be taller, so a keep chain that reaches the top
   * of this one moves on rather than stays.
   */
  chainCanMove: boolean;
  /** Whether the page has content above the box, so a forced break applies. */
  hasContentAbove: boolean;
  /**
   * The bottom margin of the block right above the box, for a box that goes
   * on below content in the same column: the first block's top margin
   * combines with it as it would with a block placed in the box.
   */
  marginAbove?: number;
  /**
   * The margin the content above leaves between it and the box, drawn
   * already, for a box that starts below content in another formatting
   * context (columns below flow content, flow content below columns). The
   * first block's top margin combines with it by the profile's rule, and
   * the block keeps only what is left of the combined margin.
   */
  spaceAbove?: number;
  context: Omit<PageContext, 'used'>;
};

export const sameRegion = (
  block: MeasuredBlock,
  region: undefined | { stackIndex: number; region: MeasuredRegion },
): boolean =>
  region === undefined
    ? block.region === undefined
    : block.region?.id === region.region.id &&
      block.stackIndex === region.stackIndex;

/**
 * Where the keep chain at the end of `placements` starts: the first of the
 * whole blocks there that each keep with the block after them, down to
 * `next`. It is `placements.length` when the last one does not keep with
 * `next`.
 */
export const keepChainStart = (
  profile: FragmentationProfile,
  placements: ReadonlyArray<Placement>,
  next: MeasuredBlock,
  context: PageContext,
): number => {
  let chainStart = placements.length;
  let after = next;
  while (chainStart > 0) {
    const candidate = placements[chainStart - 1];
    const whole =
      opensBlock(candidate) && candidate.to === unitCountOf(candidate.block);
    if (!whole || !keepsTogether(profile, candidate.block, after, context)) {
      break;
    }
    after = candidate.block;
    chainStart -= 1;
  }
  return chainStart;
};

/**
 * Fills one box (a page, what is left of it, or one column) from the front
 * of `input`. `loadMore` appends the next continuous stack when the input
 * runs out, so a keep chain reaches across the stack boundary.
 */
export const fill = (
  profile: FragmentationProfile,
  input: ReadonlyArray<Piece>,
  box: Box,
  region: undefined | { stackIndex: number; region: MeasuredRegion },
  loadMore?: () => undefined | ReadonlyArray<Piece>,
): FillResult => {
  const pieces = [...input];
  const placed: Array<Placement> = [];
  let used = 0;
  let previousMarginBottom = box.marginAbove ?? 0;
  let index = 0;
  const contextNow = (): PageContext => ({ ...box.context, used });
  const stopWith = (stop: FillStop, rest: Array<Piece>): FillResult => ({
    placed,
    used,
    rest,
    stop,
  });

  for (;;) {
    if (index >= pieces.length) {
      const more = loadMore?.();
      if (more === undefined) {
        return stopWith('end', []);
      }
      pieces.push(...more);
      continue;
    }
    const { block, from } = pieces[index];
    if (!sameRegion(block, region)) {
      return stopWith(region ? 'end' : 'region', pieces.slice(index));
    }
    const last = placed.at(-1);
    if (
      (last || box.hasContentAbove) &&
      from === 0 &&
      block.breakBefore === 'page'
    ) {
      return stopWith('forced-page', pieces.slice(index));
    }
    if (last && from === 0 && block.breakBefore === 'column' && box.isColumn) {
      return stopWith('forced-column', pieces.slice(index));
    }

    const splitter = profile.splitters[block.kind];
    const unitCount = unitCountOf(block);
    const opening = opensBlock({ block, from });
    const collapsedMarginTop = !opening
      ? 0
      : last || box.marginAbove !== undefined
        ? combineMargins(profile, previousMarginBottom, block.marginTop)
        : box.spaceAbove !== undefined
          ? combineMargins(profile, box.spaceAbove, block.marginTop) -
            box.spaceAbove
          : box.atTop === undefined || profile.margins.keepAtTop[box.atTop]
            ? block.marginTop
            : 0;
    // A trimmed first line at the top of a box goes where Word puts it; the
    // margin kept above it is part of that space, not added to it.
    const trimInset =
      !last && box.atTop !== undefined ? trimInsetOf(profile, block) : 0;
    const marginTop =
      trimInset > 0
        ? Math.max(collapsedMarginTop, trimInset)
        : collapsedMarginTop;
    const top = used + marginTop + (opening ? block.insetTop : 0);
    const heightOf = (to: number, repeatHeader: boolean) =>
      splitter.pieceHeight(block, from, to, { repeatHeader }) +
      (to === unitCount ? block.insetBottom : 0);
    const reserve = trimReserveOf(profile, block);
    const fits = (to: number, repeatHeader: boolean) =>
      top + heightOf(to, repeatHeader) + reserve <= box.height + FIT_EPSILON_PX;

    // A table measured again from a continuation holds the header its first
    // piece repeats, so only a later piece repeats it.
    let repeatHeader = from > 0 && wantsRepeatedHeader(profile, block);
    // A repeated header with no row under it is dropped rather than moved on.
    if (
      repeatHeader &&
      !last &&
      !fits(from + 1, true) &&
      fits(from + 1, false)
    ) {
      repeatHeader = false;
    }

    const place = (to: number) => {
      const bottom = top + heightOf(to, repeatHeader);
      placed.push({ block, from, to, marginTop, repeatHeader, bottom });
      used = bottom;
      previousMarginBottom = to === unitCount ? block.marginBottom : 0;
    };
    const restAfter = (to: number): Array<Piece> =>
      to < unitCount
        ? [{ block, from: to }, ...pieces.slice(index + 1)]
        : pieces.slice(index + 1);

    if (fits(unitCount, repeatHeader)) {
      place(unitCount);
      index += 1;
      continue;
    }

    const splitContext: SplitContext = { ...contextNow(), repeatHeader };
    const to = chooseBreak(
      profile,
      block,
      from,
      box.height - top - reserve,
      splitContext,
      false,
    );
    if (to > from) {
      place(to);
      return stopWith('full', restAfter(to));
    }

    if (!last) {
      if (!box.mustProgress) {
        return stopWith('full', pieces.slice(index));
      }
      const forced = chooseBreak(
        profile,
        block,
        from,
        box.height - top - reserve,
        splitContext,
        true,
      );
      place(forced);
      return stopWith('full', restAfter(forced));
    }

    // Move a trailing keep chain along with the block that did not fit. A
    // chain that reaches the top of the box stays, unless a later box can be
    // taller; then the box gives up all of it.
    const chainStart = keepChainStart(profile, placed, block, contextNow());
    if (chainStart < placed.length && (chainStart > 0 || box.chainCanMove)) {
      const moved = placed
        .splice(chainStart)
        .map((placement): Piece => ({ block: placement.block, from: 0 }));
      used = chainStart > 0 ? placed[chainStart - 1].bottom : 0;
      return stopWith('full', [...moved, ...pieces.slice(index)]);
    }
    return stopWith('full', pieces.slice(index));
  }
};
