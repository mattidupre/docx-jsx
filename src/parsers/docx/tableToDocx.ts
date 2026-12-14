import {
  AlignmentType,
  BorderStyle,
  HeightRule,
  type ITableBordersOptions,
  type ITableWidthProperties,
  ShadingType,
  type Table,
  TableLayoutType,
  TableRow,
  VerticalAlignTable,
  WidthType,
} from 'docx';
import type {
  FragmentationRules,
  ConfigByElementType,
  ElementData,
  ElementType,
  FontsConfig,
  TableAlign,
  TableBorderStyle,
  TableBordersConfig,
  TableVerticalAlign,
  UnitsSize,
} from '../../entities';
import type { HtmlElementNode } from '../../lib/mapHtmlToDocument';
import { isObject } from '../../utils/utilities';
import { toBorderWidthEighths, toWholeTwip } from './entities';
import { toDocxColor } from './toDocxColor';
import { parseParagraphOptions } from './typographyOptionsToDocx';
import { toCellChildren } from './paragraphToDocx';
import { RepeaterTableCell, type RepeaterFactory } from './repeaterToDocx';

/**
 * A width written as a number is a percentage; CSS writes `50%` and docx
 * writes it against `w:type="pct"` in fiftieths of a percent (`2500`).
 */
const PERCENT = 100;

export const DOCX_TABLE_ALIGNMENT = {
  left: AlignmentType.LEFT,
  center: AlignmentType.CENTER,
  right: AlignmentType.RIGHT,
} as const satisfies Record<TableAlign, string>;

/**
 * CSS calls the middle of a cell `middle` and OOXML calls it `center`.
 */
const DOCX_VERTICAL_ALIGN = {
  top: VerticalAlignTable.TOP,
  middle: VerticalAlignTable.CENTER,
  bottom: VerticalAlignTable.BOTTOM,
} as const satisfies Record<TableVerticalAlign, string>;

const DOCX_BORDER_STYLE = {
  single: BorderStyle.SINGLE,
  dashed: BorderStyle.DASHED,
  none: BorderStyle.NONE,
} as const satisfies Record<TableBorderStyle, string>;

/**
 * Word writes one border set for the whole table, so the six sides are always
 * written together: leaving `insideHorizontal` and `insideVertical` out would
 * draw a box around the table and nothing between its cells, which is not what
 * `border-collapse` does in the browser.
 */
const toTableBorders = (
  borders: false | TableBordersConfig,
): ITableBordersOptions => {
  const side =
    borders === false
      ? { style: BorderStyle.NONE }
      : {
          style: DOCX_BORDER_STYLE[borders.style],
          size: toBorderWidthEighths(borders.size),
          color: toDocxColor(borders.color),
        };
  return {
    top: side,
    right: side,
    bottom: side,
    left: side,
    insideHorizontal: side,
    insideVertical: side,
  };
};

export const TABLE_BORDERS_RESET = toTableBorders(false);

const toWidthOption = (width: number | UnitsSize): ITableWidthProperties =>
  typeof width === 'number'
    ? { size: width, type: WidthType.PERCENTAGE }
    : { size: toWholeTwip(width), type: WidthType.DXA };

type ElementNodeOf<TElementType extends ElementType> = Omit<
  HtmlElementNode,
  'data'
> & {
  data: Omit<HtmlElementNode['data'], 'element'> & {
    element: ElementData<TElementType>;
  };
};

/** Whether `value` is a node that `htmlToDocx` passed through as mapped. */
export const isElementNodeOfType = <TElementType extends ElementType>(
  value: unknown,
  elementType: TElementType,
): value is ElementNodeOf<TElementType> => {
  const element =
    isObject(value) && isObject(value.data) ? value.data.element : undefined;
  return isObject(element) && element.elementType === elementType;
};

/**
 * The children of a node that are elements of `elementType`.
 *
 * A row reaches the table through whichever of `<thead>` and `<tbody>` holds
 * it -- both return their own children -- so the rows arrive flattened among
 * the empty results of `<colgroup>`, and a cell arrives among whatever runs a
 * malformed row contributed.
 */
const selectElementNodes = <TElementType extends ElementType>(
  children: ReadonlyArray<unknown>,
  elementType: TElementType,
): ReadonlyArray<ElementNodeOf<TElementType>> =>
  children.filter((child): child is ElementNodeOf<TElementType> =>
    isElementNodeOfType(child, elementType),
  );

/**
 * The `w:tblGrid`, in twips.
 *
 * Absolute column widths are written through; unitless weights divide the
 * table between the columns, which is the same share the browser gives them as
 * a percentage on a `<col>`. Without any, the columns are equal, because Word
 * has no content-driven grid to fall back on the way the browser does.
 */
const toColumnWidthsTwip = (
  columnWidths: ConfigByElementType['table']['columnWidths'],
  {
    columnCount,
    tableWidthTwip,
  }: { columnCount: number; tableWidthTwip: number },
): ReadonlyArray<number> => {
  if (!columnWidths) {
    return Array.from({ length: columnCount }, () =>
      Math.round(tableWidthTwip / columnCount),
    );
  }
  if (typeof columnWidths[0] === 'number') {
    const weights = columnWidths as ReadonlyArray<number>;
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    return weights.map((weight) =>
      Math.round((tableWidthTwip * weight) / total),
    );
  }
  return (columnWidths as ReadonlyArray<UnitsSize>).map(toWholeTwip);
};

type TableToDocxOptions = {
  fonts: FontsConfig;
  /** The width of one line of text, in twips: the page or column text width. */
  contentWidthTwip: number;
  /** The table sits inside a `BreakAvoid`. */
  keepChildrenTogether: boolean;
  /** The document's fragmentation rules for tables. */
  tableRules: FragmentationRules['tables'];
  repeaters: RepeaterFactory;
};

/**
 * One `Table` element and everything under it, as the `docx` objects Word reads
 * the same way a browser reads the `<table>`.
 *
 * A table with no rows returns nothing: a `w:tbl` without a `w:tr` makes the
 * document unreadable, and an empty table is not worth breaking a file for.
 */
export const tableToDocx = (
  node: HtmlElementNode,
  {
    columnWidths,
    width,
    borders,
    cellPadding,
    align,
    repeatHeader,
  }: ConfigByElementType['table'],
  {
    fonts,
    contentWidthTwip,
    keepChildrenTogether,
    tableRules,
    repeaters,
  }: TableToDocxOptions,
): Table | ReadonlyArray<never> => {
  // A `w:tr` without a `w:tc` makes the document unreadable, and a row with no
  // cells occupies no space in the browser either, so it is dropped rather than
  // given a cell one target would draw and the other would not.
  const rowNodes = selectElementNodes(node.children, 'tableRow').filter(
    (rowNode) => selectElementNodes(rowNode.children, 'tableCell').length > 0,
  );
  if (rowNodes.length === 0) {
    return [];
  }

  const cellNodesByRow = rowNodes.map((rowNode) =>
    selectElementNodes(rowNode.children, 'tableCell'),
  );

  const repeatingPaths = rowNodes.map(
    (row) => row.data.element.elementOptions.repeatingGroups ?? [],
  );
  if (repeatingPaths.some((path) => path.length > 0)) {
    const signatures = repeatingPaths.map((path) => JSON.stringify(path));
    for (const [index, cells] of cellNodesByRow.entries()) {
      for (const cell of cells) {
        const span = Math.max(cell.data.element.elementOptions.rowSpan ?? 1, 1);
        for (let offset = 0; offset < span; offset++) {
          if (signatures[index + offset] !== signatures[index]) {
            throw new TypeError(
              'A table rowSpan cannot cross a Repeater item boundary or the end of the table.',
            );
          }
        }
      }
    }
  }

  // The grid column each cell starts at. A cell spanning rows occupies its
  // columns in the rows below, whose cells start after it, as in the browser.
  let columnCount = columnWidths?.length ?? 0;
  const remainingRows: Array<number> = [];
  const cellColumnsByRow = cellNodesByRow.map((cellNodes) => {
    const occupied = remainingRows.map((count) => count > 0);
    remainingRows.forEach((count, column) => {
      remainingRows[column] = count - 1;
    });
    let columnIndex = 0;
    return cellNodes.map((cellNode) => {
      const { colSpan, rowSpan } = cellNode.data.element.elementOptions;
      while (occupied[columnIndex]) {
        columnIndex += 1;
      }
      const start = columnIndex;
      columnIndex += Math.max(colSpan ?? 1, 1);
      columnCount = Math.max(columnCount, columnIndex);
      for (let column = start; column < columnIndex; column += 1) {
        remainingRows[column] = Math.max(rowSpan ?? 1, 1) - 1;
      }
      return start;
    });
  });

  const tableWidthTwip =
    typeof width === 'number'
      ? Math.round((contentWidthTwip * width) / PERCENT)
      : toWholeTwip(width);

  const columnWidthsTwip = toColumnWidthsTwip(columnWidths, {
    columnCount,
    tableWidthTwip,
  });

  const cellPaddingTwip = toWholeTwip(cellPadding);

  const rows = rowNodes.map((rowNode, rowIndex) => {
    const {
      elementOptions: { header, keepTogether, height },
    } = rowNode.data.element;

    const cells = cellNodesByRow[rowIndex].map((cellNode, cellIndex) => {
      const {
        elementOptions: {
          colSpan,
          rowSpan,
          verticalAlign,
          background,
          width: cellWidth,
        },
      } = cellNode.data.element;
      const span = Math.max(colSpan ?? 1, 1);
      const columnIndex = cellColumnsByRow[rowIndex][cellIndex];
      // A cell is as wide as the columns it covers, which is what the browser
      // gives it under `table-layout: fixed`.
      const spannedWidthTwip = columnWidthsTwip
        .slice(columnIndex, columnIndex + span)
        .reduce((total, columnWidth) => total + columnWidth, 0);

      return new RepeaterTableCell({
        ...(span > 1 && { columnSpan: span }),
        // `docx` writes the `w:vMerge` continuation cells into the rows below
        // from this one number.
        ...(rowSpan !== undefined && rowSpan > 1 && { rowSpan }),
        ...(verticalAlign && {
          verticalAlign: DOCX_VERTICAL_ALIGN[verticalAlign],
        }),
        ...(background && {
          shading: {
            type: ShadingType.CLEAR,
            color: 'auto',
            fill: toDocxColor(background),
          },
        }),
        width:
          cellWidth === undefined
            ? { size: spannedWidthTwip, type: WidthType.DXA }
            : toWidthOption(cellWidth),
        children: [
          ...toCellChildren(cellNode.children, {
            // A cell's own typography -- and the row's, which it inherits --
            // reaches Word as the properties of the paragraphs inside it.
            paragraphOptions: parseParagraphOptions(
              fonts,
              cellNode.data.elementsContext.contentOptions,
            ),
            keepLines: keepChildrenTogether,
          }),
        ],
      });
    });

    return new TableRow({
      // `never`: tables break only between rows, so no row splits in Word.
      ...((keepTogether || tableRules.splitRows === 'never') && {
        cantSplit: true,
      }),
      ...(header &&
        (tableRules.repeatHeader === 'always' ||
          (tableRules.repeatHeader === 'option' && repeatHeader)) && {
          tableHeader: true,
        }),
      ...(height && {
        height: { value: toWholeTwip(height), rule: HeightRule.ATLEAST },
      }),
      children: cells,
    });
  });

  return repeaters.table(
    {
      rows,
      width: toWidthOption(width),
      columnWidths: [...columnWidthsTwip],
      borders: toTableBorders(borders),
      margins: {
        top: cellPaddingTwip,
        bottom: cellPaddingTwip,
        left: cellPaddingTwip,
        right: cellPaddingTwip,
      },
      // Declared widths are only honoured exactly under the fixed algorithm,
      // which is the one the browser is put into by `table-layout: fixed`.
      layout: columnWidths ? TableLayoutType.FIXED : TableLayoutType.AUTOFIT,
      ...(align && { alignment: DOCX_TABLE_ALIGNMENT[align] }),
    },
    repeatingPaths,
  );
};
