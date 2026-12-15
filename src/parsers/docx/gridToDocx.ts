import {
  type IParagraphPropertiesOptions,
  Table,
  type TableCell,
  TableRow,
  WidthType,
} from 'docx';
import { range } from 'lodash';
import type { ConfigByElementType, UnitsSize } from '../../entities';
import type { HtmlElementNode } from '../../lib/mapHtmlToDocument';
import { toWholeTwip } from './entities';
import { toCellChildren } from './paragraphToDocx';
import { RepeaterTableCell } from './repeaterToDocx';
import { TABLE_BORDERS_RESET, isElementNodeOfType } from './tableToDocx';

/**
 * `Split` renders its two sides with this gap between them; the DOCX table
 * splits it over the two cells.
 */
const SPLIT_COLUMN_GAP: UnitsSize = '0.0625rem';

/**
 * A `Grid` as a borderless table: its items fill the columns row by row, each
 * one a cell spanning its size.
 */
export const gridToDocx = (
  node: HtmlElementNode,
  { columnGap, columnCount }: ConfigByElementType['gridContainer'],
  { keepChildrenTogether }: { keepChildrenTogether: boolean },
): Table | ReadonlyArray<never> => {
  const {
    document: {
      size: { width },
    },
    stack: {
      margin: { left, right },
    },
  } = node.data.elementsContext;
  const gapTwip = toWholeTwip(columnGap);
  const gridIndent = Math.round(gapTwip * (-1 / 2));
  const gridWidthTwip =
    toWholeTwip(width) -
    toWholeTwip(left) -
    toWholeTwip(right) -
    gridIndent * 2;
  const toColumnsWidth = (span: number) =>
    Math.round((gridWidthTwip * span) / columnCount);
  const columnWidths = range(columnCount).map(() => toColumnsWidth(1));

  const rows: Array<TableRow> = [];
  let currentRowCells: Array<TableCell> = [];
  let positionLeft = 0;
  const createTableCell = ({
    start,
    end,
    children,
  }: {
    start: number;
    end: number;
    children: ReadonlyArray<unknown>;
  }) => {
    if (!(start >= 0) || !(end <= columnCount)) {
      throw new TypeError(`Invalid cell range ${start} to ${end} `);
    }
    const size = end - start;
    return new RepeaterTableCell({
      margins: {
        left: Math.round(gapTwip / 2),
        right: Math.round(gapTwip / 2),
      },
      borders: TABLE_BORDERS_RESET,
      children: toCellChildren(children, {
        keepLines: keepChildrenTogether,
      }),
      width: {
        type: WidthType.DXA,
        size: toColumnsWidth(size),
      },
      columnSpan: size,
    });
  };
  const finalizeRow = () => {
    if (positionLeft < columnCount) {
      currentRowCells.push(
        createTableCell({
          children: [],
          start: positionLeft,
          end: columnCount,
        }),
      );
    }
    positionLeft = 0;
    rows.push(
      new TableRow({
        // A grid row breaks across pages exactly like the floats it
        // stands in for, unless the grid was told not to.
        ...(keepChildrenTogether && { cantSplit: true }),
        children: [...currentRowCells],
      }),
    );
    currentRowCells.splice(0, Infinity);
  };

  for (let i = 0; i < node.children.length; i += 1) {
    const item = node.children[i];
    if (!isElementNodeOfType(item, 'gridItem')) {
      throw new TypeError('A Grid can only hold GridItem elements.');
    }
    const {
      data: {
        element: {
          elementOptions: { size },
        },
      },
      children,
    } = item;
    // Matches `clampItemSize` in `Grid.tsx`: an item wider than the grid
    // gets a row of its own rather than a cell range no table can hold.
    const span = Math.min(Math.max(Math.round(size), 1), columnCount);

    if (positionLeft + span > columnCount) {
      // Item overflows, wrap it to a new row.
      finalizeRow();
    }

    currentRowCells.push(
      createTableCell({
        start: positionLeft,
        end: positionLeft + span,
        children,
      }),
    );

    positionLeft += span;

    if (i === node.children.length - 1) {
      // Close out the last row.
      finalizeRow();
    }
  }

  if (rows.length === 0) {
    // A `w:tbl` without a row makes the document unreadable.
    return [];
  }

  return new Table({
    borders: TABLE_BORDERS_RESET,
    indent: {
      size: gridIndent,
      type: WidthType.DXA,
    },
    columnWidths,
    rows,
    width: { size: gridWidthTwip, type: WidthType.DXA },
  });
};

/** A `Split` as a borderless table of one row with a cell for each side. */
export const splitToDocx = (
  node: HtmlElementNode,
  {
    paragraphOptions,
    keepChildrenTogether,
  }: {
    paragraphOptions: undefined | IParagraphPropertiesOptions;
    keepChildrenTogether: boolean;
  },
): Table => {
  // One entry per side, each holding however many blocks that side
  // rendered.
  const [leftChild, rightChild] = node.children;
  const cellGapTwip = toWholeTwip(SPLIT_COLUMN_GAP);
  return new Table({
    borders: TABLE_BORDERS_RESET,
    width: {
      size: 100,
      type: WidthType.PERCENTAGE,
    },
    rows: [
      new TableRow({
        cantSplit: true,
        children: [
          new RepeaterTableCell({
            margins: {
              right: cellGapTwip,
            },
            borders: TABLE_BORDERS_RESET,
            children: toCellChildren([leftChild], {
              paragraphOptions,
              keepLines: keepChildrenTogether,
            }),
          }),
          new RepeaterTableCell({
            margins: {
              left: cellGapTwip,
            },
            borders: TABLE_BORDERS_RESET,
            children: toCellChildren([rightChild], {
              paragraphOptions,
              keepLines: keepChildrenTogether,
            }),
          }),
        ],
      }),
    ],
  });
};
