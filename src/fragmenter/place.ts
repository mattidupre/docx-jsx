import {
  FIT_EPSILON_PX,
  opensBlock,
  type BoxSize,
  type MeasuredStack,
  type PackedUnit,
  type PageContext,
  type PageItem,
  type Piece,
  type PlacedPage,
  type StartKind,
} from './model';
import { holdsUncutRowTallerThan, startsInsideSplitRow } from './place/breaks';
import { fillRegion } from './place/columns';
import { fill, keepChainStart, sameRegion } from './place/fill';
import { marginBelowOf } from './place/margins';
import { packedUnitsOf } from './place/masonry';
import type { FragmentationProfile } from './profile';

/**
 * The placement core: fills pages from the measured model by arithmetic.
 * Nothing here reads or writes the DOM; stacks are measured through the
 * `measureStack` callback, which the caller backs with the DOM and a test
 * backs with synthetic data.
 */
export type PlacementInput = {
  profile: FragmentationProfile;
  /**
   * One entry per stack, in document order. A continuous stack carries on
   * down the page of the stack before it; any other one starts a page.
   */
  stacks: ReadonlyArray<{ continuous: boolean }>;
  /**
   * Measures a stack at the content size of the page it starts on, and again
   * at the size of a later page of another width. `continuations` are the
   * pieces of its measurement before that carry on: the rest of each is
   * measured as a block of its own, at the same index, which is a
   * {@link MeasuredBlock.continuation}.
   */
  measureStack: (
    stackIndex: number,
    size: BoxSize,
    continuations: ReadonlyArray<Piece>,
  ) => MeasuredStack;
  /** Starts a page and returns the size of its content box. */
  startPage: (context: {
    pageIndex: number;
    stackIndex: number;
    first: boolean;
  }) => BoxSize;
};

export type PlacementResult = {
  pages: ReadonlyArray<PlacedPage>;
  /**
   * Every masonry unit placed, in packed order: page by page, column by
   * column, top to bottom.
   */
  packedOrder: ReadonlyArray<PackedUnit>;
};

const startKindBefore = (piece: Piece): StartKind =>
  piece.from === 0 && piece.block.breakBefore === 'page' ? 'break' : 'natural';

/** Fills pages with the measured stacks by the profile's rules. */
export const placePages = ({
  profile,
  stacks,
  measureStack,
  startPage,
}: PlacementInput): PlacementResult => {
  const measured: Array<undefined | MeasuredStack> = [];
  /** Stacks whose first block opens with a forced page break. */
  const forcedStarts = new Set<number>();
  const pages: Array<PlacedPage> = [];
  const packedOrder: Array<PackedUnit> = [];

  let queue: Array<Piece> = [];
  let loadedStackCount = 0;
  let pendingBreak = false;
  let startKind: StartKind = 'stack';
  let pageIndex = 0;

  const piecesOf = (stackIndex: number): Array<Piece> =>
    (measured[stackIndex]?.blocks ?? []).map((block) => ({
      block:
        block.index === 0 && !block.continuation && forcedStarts.has(stackIndex)
          ? { ...block, breakBefore: 'page' }
          : block,
      from: 0,
    }));

  /** Block `index` of the stack's latest measurement, whole. */
  const pieceAt = (stackIndex: number, index: number): Piece => {
    const piece = piecesOf(stackIndex)[index];
    if (!piece) {
      throw new Error(
        `Block ${index + 1} of stack ${stackIndex + 1} was never measured.`,
      );
    }
    return piece;
  };

  /** Measures the next stack into the queue at the size of the current page. */
  const loadStack = (size: BoxSize): Array<Piece> => {
    const stackIndex = loadedStackCount;
    measured[stackIndex] = measureStack(stackIndex, size, []);
    loadedStackCount += 1;
    const stack = measured[stackIndex];
    if (pendingBreak && stack && stack.blocks.length > 0) {
      forcedStarts.add(stackIndex);
      pendingBreak = false;
    }
    if (stack?.breakAfter === 'page') {
      pendingBreak = true;
    }
    return piecesOf(stackIndex);
  };

  /**
   * Measures again, at the size of this page, every stack with content left
   * that was measured at another width, every stack whose next piece starts
   * inside a split table row, whose cells each go on from a line of their
   * own, and every stack measured for a taller page with a table row left
   * that is too tall for this one and was not cut, as a kept row no taller
   * than that page is not. A block split before carries on from the same
   * place in its content, measured on its own as a continuation.
   */
  const remeasureFor = (size: BoxSize) => {
    const stale = new Set(
      queue
        .filter((piece) => {
          const stack = measured[piece.block.stackIndex];
          return (
            Math.abs((stack?.width ?? size.width) - size.width) >
              FIT_EPSILON_PX ||
            startsInsideSplitRow(piece) ||
            (size.height < (stack?.height ?? size.height) - FIT_EPSILON_PX &&
              holdsUncutRowTallerThan(piece, size.height))
          );
        })
        .map(({ block }) => block.stackIndex),
    );
    for (const stackIndex of stale) {
      measured[stackIndex] = measureStack(
        stackIndex,
        size,
        queue.filter(
          (piece) =>
            piece.block.stackIndex === stackIndex && !opensBlock(piece),
        ),
      );
    }
    queue = queue.map((piece) =>
      stale.has(piece.block.stackIndex)
        ? pieceAt(piece.block.stackIndex, piece.block.index)
        : piece,
    );
  };

  for (;;) {
    // Who owns the page: the content that starts it, or the next stack.
    let stackIndex: number;
    let first: boolean;
    const head = queue.at(0);
    if (head) {
      stackIndex = head.block.stackIndex;
      first = opensBlock(head) && head.block.index === 0;
    } else if (loadedStackCount < stacks.length) {
      stackIndex = loadedStackCount;
      first = true;
      startKind = 'stack';
      // A stack that starts a page already breaks; a break before it is
      // the same break.
      pendingBreak = false;
    } else if (pendingBreak && pages.length > 0) {
      // A forced break ends the document: Word ends it with a blank page.
      pendingBreak = false;
      const lastStack = pages[pages.length - 1].stackIndex;
      const size = startPage({
        pageIndex,
        stackIndex: lastStack,
        first: false,
      });
      pages.push({
        stackIndex: lastStack,
        first: false,
        startKind: 'break',
        size,
        items: [],
      });
      pageIndex += 1;
      continue;
    } else {
      break;
    }

    const size = startPage({ pageIndex, stackIndex, first });
    if (head) {
      remeasureFor(size);
    } else {
      queue = loadStack(size);
    }

    const items: Array<PageItem> = [];
    let used = 0;
    /**
     * The margin below what was placed last, which is drawn already and which
     * `used` stops above: the bottom margin of a flow block, or those at the
     * bottoms of a region's columns, which stay inside them. The columns are
     * formatting contexts of their own, so what comes next in another one
     * starts below it, and its first block keeps only what is left of its top
     * margin once the two combine by the profile's rule.
     */
    let marginBelow = 0;
    let boxStart: undefined | StartKind = startKind;
    let nextStartKind: undefined | StartKind = undefined;
    const context = (): Omit<PageContext, 'used'> => ({
      pageIndex,
      stackIndex,
      startKind,
      boxHeight: size.height,
      columnIndex: undefined,
    });
    const loadMore = () =>
      loadedStackCount < stacks.length && stacks[loadedStackCount].continuous
        ? loadStack(size)
        : undefined;

    for (;;) {
      if (queue.length === 0) {
        const more = loadMore();
        if (more === undefined) {
          break;
        }
        queue = more;
        continue;
      }
      const mustProgress = items.length === 0;
      const regionBlock = queue[0].block;
      if (regionBlock.region) {
        const region = {
          stackIndex: regionBlock.stackIndex,
          region: regionBlock.region,
        };
        const segmentEnd = queue.findIndex(
          ({ block }) => !sameRegion(block, region),
        );
        const segment = segmentEnd < 0 ? queue : queue.slice(0, segmentEnd);
        const result = fillRegion(profile, {
          pieces: segment,
          region,
          height: size.height - used - marginBelow,
          atTop: boxStart,
          mustProgress,
          spaceAbove: mustProgress ? undefined : marginBelow,
          context: context(),
        });
        if (
          !result.forcedPage &&
          result.columns.every((column) => column.length === 0)
        ) {
          // Columns that take nothing end the page: the keep chain of flow
          // blocks right above them moves on with them, unless it reaches
          // the top of the page.
          const flowStart =
            items.findLastIndex(({ kind }) => kind !== 'flow') + 1;
          const chainStart =
            flowStart +
            keepChainStart(
              profile,
              items
                .slice(flowStart)
                .flatMap((item) =>
                  item.kind === 'flow' ? [item.placement] : [],
                ),
              regionBlock,
              { ...context(), used },
            );
          if (chainStart > 0 && chainStart < items.length) {
            const moved = items
              .splice(chainStart)
              .flatMap((item): Array<Piece> =>
                item.kind === 'flow'
                  ? [{ block: item.placement.block, from: 0 }]
                  : [],
              );
            queue = [...moved, ...queue];
            nextStartKind = 'natural';
            break;
          }
        }
        if (result.columns.some((column) => column.length > 0)) {
          items.push({
            kind: 'region',
            region: region.region,
            columns: result.columns,
          });
        }
        used += marginBelow + result.used;
        marginBelow = result.extent - result.used;
        queue = [...result.rest, ...queue.slice(segment.length)];
        boxStart = undefined;
        if (result.rest.length > 0 || result.forcedPage) {
          nextStartKind = result.forcedPage ? 'break' : 'natural';
          break;
        }
        continue;
      }

      const result = fill(
        profile,
        queue,
        {
          height: size.height - used - marginBelow,
          atTop: boxStart,
          isColumn: false,
          mustProgress,
          chainCanMove: !mustProgress,
          hasContentAbove: !mustProgress,
          spaceAbove: mustProgress ? undefined : marginBelow,
          context: context(),
        },
        undefined,
        loadMore,
      );
      items.push(
        ...result.placed.map((placement): PageItem => ({
          kind: 'flow',
          placement,
        })),
      );
      queue = result.rest;
      if (result.placed.length > 0) {
        used += marginBelow + result.used;
        boxStart = undefined;
        marginBelow = marginBelowOf(result.placed);
      }
      if (result.stop === 'region') {
        continue;
      }
      if (result.stop !== 'end') {
        nextStartKind = queue[0] ? startKindBefore(queue[0]) : 'natural';
      }
      break;
    }

    pages.push({ stackIndex, first, startKind, size, items });
    packedOrder.push(...packedUnitsOf(items, pageIndex));
    pageIndex += 1;
    if (nextStartKind) {
      startKind = nextStartKind;
    }
  }

  return { pages, packedOrder };
};
