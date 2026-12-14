import {
  type FileChild,
  type ISectionOptions,
  Header,
  Footer,
  SectionType,
  TextRun,
} from 'docx';
import type {
  ElementsContext,
  FragmentationRules,
  PageMargin,
  PageSize,
  StackElement,
} from '../../entities';
import { toWholeTwip } from './entities';
import type { EmbeddedFont } from './fontsToDocx';
import type { MasonryContent } from './masonryToDocx';
import { Paragraph } from './paragraphToDocx';
import type { PackedDocxPatches } from './patchPackedDocx';
import { transformRepeatingBlocks } from './repeaterToDocx';
import {
  compensateTrimmedSpacing,
  withoutTrailingSpaceAfter,
} from './trimToDocx';

const toPageProperties = (size: PageSize, margin: PageMargin) => ({
  size: {
    width: toWholeTwip(size.width),
    height: toWholeTwip(size.height),
  },
  margin: {
    top: toWholeTwip(margin.top),
    right: toWholeTwip(margin.right),
    bottom: toWholeTwip(margin.bottom),
    left: toWholeTwip(margin.left),
    header: toWholeTwip(margin.header),
    footer: toWholeTwip(margin.footer),
  },
});

/**
 * The width of one line of text, in twips: the page less its side margins, and
 * in a multi column section one column of that. Word measures a tab stop from
 * the start of the text, so this is where a right aligned tab stop goes to put
 * its run flush against the right edge of the text.
 */
export const toContentWidthTwip = ({
  document: { size },
  stack: { margin, columns },
}: ElementsContext): number => {
  const textWidth =
    toWholeTwip(size.width) -
    toWholeTwip(margin.left) -
    toWholeTwip(margin.right);
  const { columnCount, columnGap } = columns;
  if (columnCount <= 1) {
    return textWidth;
  }
  return Math.round(
    (textWidth - toWholeTwip(columnGap) * (columnCount - 1)) / columnCount,
  );
};

/**
 * What a header, a footer and the content of a stack map to: masonry content
 * until its units are packed into blocks.
 */
export type DocxContent = Header | Footer | Array<FileChild> | MasonryContent;

const isSameMargin = (a: PageMargin, b: PageMargin) =>
  a.top === b.top &&
  a.right === b.right &&
  a.bottom === b.bottom &&
  a.left === b.left;

/**
 * The `w:sectPr` sections of the document's stacks: one per stack, and after
 * a stack of balanced columns the section that ends them.
 */
export const stacksToSections = (
  stacks: ReadonlyArray<StackElement<DocxContent>>,
  { size, rules }: { size: PageSize; rules: FragmentationRules },
): Array<ISectionOptions> => {
  // Whether a column stack's trailing section break is carried by the first
  // paragraph of the stack after it (`page-break-before`), by stack index of
  // that next stack.
  const startsWithPageBreak = stacks.map(
    (stack, index) =>
      index > 0 &&
      !stack.continuous &&
      stacks[index - 1].columns.columnCount > 1 &&
      stacks[index - 1].columns.fill !== 'masonry' &&
      rules.columns.fill !== 'sequential' &&
      rules.columns.endBeforePage === 'page-break-before' &&
      isSameMargin(stack.margin, stacks[index - 1].margin) &&
      Array.isArray(stack.content) &&
      stack.content[0] instanceof Paragraph,
  );

  return stacks.flatMap(
    (
      {
        layouts,
        margin,
        content,
        continuous,
        columns: { columnGap, columnCount, fill },
      },
      index,
    ) => {
      const currentSections: Array<ISectionOptions> = [];
      const compensated = transformRepeatingBlocks(
        Array.isArray(content) ? content : [],
        (blocks) => compensateTrimmedSpacing(blocks, rules.margins.adjacent),
      );
      const blocks =
        index < stacks.length - 1 && !stacks[index + 1].continuous
          ? transformRepeatingBlocks(compensated, withoutTrailingSpaceAfter)
          : compensated;
      const children =
        startsWithPageBreak[index] && blocks[0] instanceof Paragraph
          ? [
              Paragraph.clone(blocks[0], { pageBreakBefore: true }),
              ...blocks.slice(1),
            ]
          : blocks;
      currentSections.push({
        properties: {
          titlePage: true,
          type:
            index > 0 && (continuous || startsWithPageBreak[index])
              ? SectionType.CONTINUOUS
              : undefined,
          page: toPageProperties(size, margin),
          ...(columnCount > 1 && {
            column: {
              count: columnCount,
              space: toWholeTwip(columnGap),
              separate: false, // adds visual separator
              equalWidth: true,
            },
          }),
        },
        headers: {
          first:
            layouts.first.header instanceof Header
              ? layouts.first.header
              : undefined,
          default:
            layouts.subsequent.header instanceof Header
              ? layouts.subsequent.header
              : undefined,
        },
        footers: {
          first:
            layouts.first.footer instanceof Footer
              ? layouts.first.footer
              : undefined,
          default:
            layouts.subsequent.footer instanceof Footer
              ? layouts.subsequent.footer
              : undefined,
        },
        children,
      } satisfies ISectionOptions);

      // Word balances columns only when they end at a continuous section
      // break. Before a stack that starts a page of its own, that break needs
      // a paragraph to hold it, unless the next stack's first paragraph takes
      // it (`page-break-before`). An empty `children` becomes a carrier that
      // `patchPackedDocx` cuts to one point (`minimal`); an empty paragraph
      // stays an ordinary line (`line`). Masonry columns end where the
      // layout ended them, with explicit breaks, and are not balanced again.
      if (
        columnCount > 1 &&
        fill !== 'masonry' &&
        rules.columns.fill !== 'sequential' &&
        !stacks[index + 1]?.continuous &&
        !startsWithPageBreak[index + 1]
      ) {
        currentSections.push({
          properties: {
            titlePage: true,
            type: SectionType.CONTINUOUS,
            page: toPageProperties(size, margin),
          },
          // An empty run keeps the paragraph an ordinary one once the break
          // is merged into it, rather than a bare carrier.
          children:
            rules.columns.endBeforePage === 'minimal'
              ? []
              : [new Paragraph({ children: [new TextRun('')] })],
        } satisfies ISectionOptions);
      }
      return currentSections;
    },
  );
};

/**
 * Rules a DOCX cannot state: Word applies its own space-before at the top of
 * a page and balances only the last page of columns. The PDF follows the
 * rules exactly, so the two targets differ where these are set.
 */
export const warnUnwritableRules = ({
  margins,
  columns,
  lines,
}: FragmentationRules) => {
  // Word's widow control is one switch: two lines at the bottom and at the top
  // of a page, or no rule at all. `style` stands for CSS's initial value, two.
  const counts = [lines.orphans, lines.widows].map((count) =>
    count === 'style' ? 2 : count,
  );
  if (
    !counts.every((count) => count === 2) &&
    !counts.every((count) => count <= 1)
  ) {
    console.warn(
      `Word's widow control is two lines at each end of a page or none; the DOCX cannot follow \`lines\` (orphans ${lines.orphans}, widows ${lines.widows}) and uses ${counts.some((count) => count >= 2) ? 'two' : 'none'}.`,
    );
  }
  const { stack, break: afterBreak, natural, column } = margins.keepAtTop;
  if (!stack || afterBreak || natural || column) {
    console.warn(
      'Word keeps space-before only at the start of a section; the DOCX cannot follow `margins.keepAtTop`.',
    );
  }
  if (columns.fill === 'balance-all') {
    console.warn(
      'Word balances only the last page of columns; the DOCX cannot follow `columns.fill: balance-all`.',
    );
  }
};

/** The document's rules as the settings `patchPackedDocx` writes. */
export const toPackedDocxPatches = (
  { lines, margins }: FragmentationRules,
  embeddedFonts: ReadonlyArray<EmbeddedFont>,
): PackedDocxPatches => ({
  // Word's widow control is two lines or nothing. `style` stands for CSS's
  // initial value, which is two.
  widowControl: [lines.orphans, lines.widows].some(
    (count) => count === 'style' || count >= 2,
  ),
  sumAdjacentMargins: margins.adjacent === 'sum',
  embeddedFonts,
});
