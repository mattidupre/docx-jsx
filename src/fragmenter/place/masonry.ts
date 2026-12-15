import {
  unitCountOf,
  type PackedUnit,
  type PageContext,
  type PageItem,
  type Piece,
  type Placement,
} from '../model';
import type { FragmentationProfile } from '../profile';
import { keepsTogether } from './breaks';
import type { ColumnsResult, RegionFill } from './columns';
import { fill, type Box, type FillResult } from './fill';

/**
 * How many packing units after one that fits in no column are tried in its
 * place, in source order, before the page ends. It bounds how far masonry
 * moves a unit ahead of the ones before it.
 */
export const MASONRY_LOOKAHEAD = 8;

type MasonryColumn = {
  placed: Array<Placement>;
  /** Where its last border box ends, from the top of the region. */
  bottom: number;
  /** The bottom margin below that border box. */
  marginBottom: number;
  /** Its last piece carries on at the top of the next column. */
  sealed: boolean;
};

/** The forced break a packing unit opens with, if any. */
const openingBreakOf = (
  pieces: ReadonlyArray<Piece>,
): undefined | 'page' | 'column' =>
  pieces[0]?.from === 0 ? pieces[0].block.breakBefore : undefined;

/** Whether a packing unit breaks by force after its first piece. */
const breaksInside = (pieces: ReadonlyArray<Piece>): boolean =>
  pieces.some(
    ({ block, from }, index) =>
      index > 0 && from === 0 && block.breakBefore !== undefined,
  );

/** Whether a packing unit goes on with a unit begun on an earlier page. */
const continuesUnit = (pieces: ReadonlyArray<Piece>): boolean =>
  pieces[0] !== undefined &&
  (pieces[0].from > 0 || pieces[0].block.unit?.opens === false);

/** The piece without a forced break before it. */
const withoutBreak = (piece: Piece): Piece =>
  piece.block.breakBefore === undefined
    ? piece
    : { ...piece, block: { ...piece.block, breakBefore: undefined } };

/**
 * The packing units of a masonry region: its units (the pieces of one child
 * of the region), with a unit that keeps with the next one (a heading, or a
 * group marked keep-with-next) chained to it, so they move as one. A unit
 * that opens with a forced break (a Break between two units) starts a
 * packing unit of its own.
 */
const packingUnitsOf = (
  profile: FragmentationProfile,
  pieces: ReadonlyArray<Piece>,
  context: PageContext,
): Array<Array<Piece>> => {
  const units: Array<Array<Piece>> = [];
  for (const piece of pieces) {
    const unit = units.at(-1);
    if (unit && unit[0].block.unit?.index === piece.block.unit?.index) {
      unit.push(piece);
    } else {
      units.push([piece]);
    }
  }
  const packing: Array<Array<Piece>> = [];
  units.forEach((unit, index) => {
    const previous = units[index - 1]?.at(-1);
    const chain = packing.at(-1);
    if (
      chain &&
      previous &&
      openingBreakOf(unit) === undefined &&
      keepsTogether(profile, previous.block, unit[0].block, context)
    ) {
      chain.push(...unit);
    } else {
      packing.push([...unit]);
    }
  });
  return packing;
};

/**
 * Packs the units of a masonry region into the columns of one page. The
 * packing is greedy and deterministic:
 * - the packing units are taken in source order, each into the column whose
 *   content ends highest (the leftmost of equals) among those it fits in
 *   whole;
 * - when the next one fits in no column, the next {@link MASONRY_LOOKAHEAD}
 *   are tried in its place, in order, and the first that fits is placed;
 *   when none fits, the page ends;
 * - a packing unit too tall for an empty column of a whole page, or one with
 *   a forced break inside it, splits as flow does, under the page's rules: it
 *   starts below the last column with content, and each piece that does not
 *   end it carries on at the top of the next column, which is empty, so the
 *   unit reads on from column to column. A column whose last piece carries on
 *   takes nothing more, and what does not fit on the page goes on at the top
 *   of the next page's first column before anything else is packed there.
 *
 * The columns are then read top to bottom, left to right: that is the packed
 * order. Forced breaks keep it in source order:
 * - a page break ends the page: a packing unit that starts with one waits for
 *   a new page, and one inside a unit carries the rest of the unit to the
 *   next page, with nothing packed on this page after it;
 * - a column break moves on to the next column: a packing unit that starts
 *   with one goes into the columns right of every column with content, and
 *   one inside a unit carries the rest of the unit to the top of the next
 *   column;
 * - nothing after a forced break is packed ahead of what comes before it.
 */
export const packMasonry = (
  profile: FragmentationProfile,
  {
    pieces,
    region,
    height,
    atTop,
    mustProgress,
    hasContentAbove,
    spaceAbove,
    context,
  }: RegionFill,
): ColumnsResult => {
  const columns: Array<MasonryColumn> = Array.from(
    { length: region.region.columnCount },
    () => ({ placed: [], bottom: 0, marginBottom: 0, sealed: false }),
  );
  const pending = packingUnitsOf(profile, pieces, { ...context, used: 0 });
  const isPageEmpty = () => columns.every(({ placed }) => placed.length === 0);

  /**
   * The box below the content of a column, or the column when empty, on this
   * page or, for `wholePage`, on an empty one.
   */
  const boxOf = (
    columnIndex: number,
    boxHeight: number,
    progress: boolean,
    empty = columns[columnIndex].placed.length === 0,
    wholePage = false,
  ): Box => {
    const startKind = columnIndex === 0 ? atTop : 'column';
    return {
      height: empty ? boxHeight : boxHeight - columns[columnIndex].bottom,
      atTop: empty ? startKind : undefined,
      // A forced break inside a packing unit ends its piece in the column.
      isColumn: true,
      mustProgress: progress,
      chainCanMove: !progress,
      hasContentAbove: false,
      marginAbove: empty ? undefined : columns[columnIndex].marginBottom,
      spaceAbove:
        empty && columnIndex === 0 && !wholePage ? spaceAbove : undefined,
      context: {
        ...context,
        startKind: (empty ? startKind : undefined) ?? context.startKind,
        boxHeight,
        columnIndex,
      },
    };
  };

  const commit = (columnIndex: number, result: FillResult) => {
    const column = columns[columnIndex];
    const last = result.placed.at(-1);
    if (!last) {
      return;
    }
    const top = column.bottom;
    column.placed.push(
      ...result.placed.map((placement) => ({
        ...placement,
        bottom: top + placement.bottom,
      })),
    );
    column.bottom = top + result.used;
    column.marginBottom =
      last.to === unitCountOf(last.block) ? last.block.marginBottom : 0;
  };

  /** Places a packing unit whole in the highest ending column it fits. */
  const placeWhole = (unit: ReadonlyArray<Piece>): boolean => {
    const candidates = columns
      .map((_column, columnIndex) => columnIndex)
      .filter((columnIndex) => !columns[columnIndex].sealed)
      .sort((a, b) => columns[a].bottom - columns[b].bottom || a - b);
    for (const columnIndex of candidates) {
      const result = fill(
        profile,
        unit,
        boxOf(columnIndex, height, false),
        region,
      );
      if (result.rest.length === 0) {
        commit(columnIndex, result);
        return true;
      }
    }
    return false;
  };

  /**
   * Whether a packing unit cannot go whole into an empty column of a whole
   * page, the first one or any other (their top margins may differ): it is
   * too tall, or it breaks by force inside.
   */
  const isOversized = (unit: ReadonlyArray<Piece>): boolean =>
    [0, columns.length - 1].every(
      (columnIndex) =>
        fill(
          profile,
          unit,
          boxOf(columnIndex, context.boxHeight, false, true, true),
          region,
        ).rest.length > 0,
    );

  /**
   * Splits a packing unit as flow does, from below the last column with
   * content onwards. Returns what did not fit on the page, and whether a
   * forced page break inside the unit ended the page.
   */
  const placeFlowing = (
    unit: ReadonlyArray<Piece>,
    progress: boolean,
  ): { rest: Array<Piece>; placed: boolean; pageBreak: boolean } => {
    const start = Math.max(
      0,
      columns.findLastIndex(({ placed }) => placed.length > 0),
    );
    let rest = [...unit];
    let first: undefined | number = undefined;
    let last = start;
    let pageBreak = false;
    for (
      let columnIndex = start;
      columnIndex < columns.length && rest.length > 0;
      columnIndex += 1
    ) {
      if (first !== undefined && openingBreakOf(rest) === 'page') {
        pageBreak = true;
        break;
      }
      if (columns[columnIndex].sealed) {
        if (first !== undefined) {
          break;
        }
        continue;
      }
      const result = fill(
        profile,
        rest,
        boxOf(columnIndex, height, progress && isPageEmpty()),
        region,
      );
      if (result.placed.length === 0) {
        // Once begun, the unit goes on in the very next column or not here.
        if (first !== undefined) {
          break;
        }
        continue;
      }
      commit(columnIndex, result);
      rest = result.rest;
      first ??= columnIndex;
      last = columnIndex;
      if (result.stop === 'forced-page') {
        pageBreak = true;
        break;
      }
    }
    if (first === undefined) {
      return { rest, placed: false, pageBreak: false };
    }
    // Nothing may come between the pieces: the columns the unit carries on
    // from take nothing more, nor, when it goes on to the next page, does
    // any column after it on this one.
    columns
      .slice(first, rest.length > 0 ? columns.length : last)
      .forEach((column) => {
        column.sealed = true;
      });
    return { rest, placed: true, pageBreak };
  };

  let forcedPage = false;
  // The head carries on at the top of the next page and takes no more here.
  let headWaits = false;
  /** Splits the head as flow does; false when none of it fits. */
  const flowHead = (progress: boolean): boolean => {
    const { rest, placed, pageBreak } = placeFlowing(pending[0], progress);
    if (!placed) {
      return false;
    }
    if (pageBreak) {
      forcedPage = true;
    }
    if (rest.length === 0) {
      pending.shift();
    } else {
      pending[0] = rest;
      headWaits = true;
    }
    return true;
  };

  while (pending.length > 0 && !forcedPage) {
    const head = pending[0];
    const openingBreak = openingBreakOf(head);
    if (openingBreak === 'page' && (!isPageEmpty() || hasContentAbove)) {
      forcedPage = true;
      break;
    }
    if (openingBreak === 'column') {
      // The unit and everything after it go on right of every column with
      // content, or on the next page when no column is left.
      const lastFilled = columns.findLastIndex(
        ({ placed }) => placed.length > 0,
      );
      columns.slice(0, lastFilled + 1).forEach((column) => {
        column.sealed = true;
      });
      pending[0] = [withoutBreak(head[0]), ...head.slice(1)];
      if (columns.every(({ sealed }) => sealed)) {
        break;
      }
      continue;
    }
    if (!headWaits) {
      // A unit begun on the page before goes on at the top of the first
      // column, before anything else, as flow would carry it on.
      if (continuesUnit(head)) {
        if (flowHead(mustProgress)) {
          continue;
        }
        break;
      }
      if (placeWhole(head)) {
        pending.shift();
        continue;
      }
      if ((breaksInside(head) || isOversized(head)) && flowHead(mustProgress)) {
        continue;
      }
    }
    let placedAhead = false;
    for (
      let index = 1;
      index < pending.length && index <= MASONRY_LOOKAHEAD;
      index += 1
    ) {
      if (openingBreakOf(pending[index]) !== undefined) {
        break;
      }
      if (placeWhole(pending[index])) {
        pending.splice(index, 1);
        placedAhead = true;
        break;
      }
    }
    if (!placedAhead) {
      break;
    }
  }

  // Every page takes something: an empty page flows the head from the top.
  if (mustProgress && isPageEmpty() && pending.length > 0 && !forcedPage) {
    flowHead(true);
  }

  return {
    columns: columns.map(({ placed }) => placed),
    used: Math.max(0, ...columns.map(({ bottom }) => bottom)),
    extent: Math.max(
      0,
      ...columns.map(({ bottom, marginBottom }) => bottom + marginBottom),
    ),
    rest: pending.flat(),
    forcedPage,
  };
};

/** The masonry units a page shows, in packed order. */
export const packedUnitsOf = (
  items: ReadonlyArray<PageItem>,
  pageIndex: number,
): Array<PackedUnit> =>
  items.flatMap((item) =>
    item.kind !== 'region' || !item.region.masonry
      ? []
      : item.columns.flatMap((column, columnIndex) =>
          column.flatMap(({ block: { stackIndex, unit } }, index) =>
            unit === undefined ||
            column[index - 1]?.block.unit?.index === unit.index
              ? []
              : [{ stackIndex, unit: unit.index, pageIndex, columnIndex }],
          ),
        ),
  );
