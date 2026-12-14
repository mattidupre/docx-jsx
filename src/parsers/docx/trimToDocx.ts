import type { FileChild } from 'docx';
import {
  type FragmentationRules,
  isTrimmedLineBox,
  wordSpaceAboveCapHeight,
  wordSpaceBelowBaseline,
} from '../../entities';
import { TWIP_PER_PT } from './entities';
import {
  LINE_BOX_KEY,
  PARAGRAPH_OPTIONS_KEY,
  Paragraph,
} from './paragraphToDocx';

/** Rounding noise, well under a twip, is not a spacing Word cannot write. */
const TRIM_SPACING_EPSILON_TWIP = 0.5;

/**
 * Word cannot trim a text box, so the space a trimmed CSS box leaves out
 * (above the capitals of its first line, below the baseline of its last) is
 * taken out of the paragraph spacing instead, pair by pair down a section.
 * Between a box and the next, where either is trimmed, the collapsed CSS
 * margin `g` becomes the next paragraph's space before, less what Word keeps
 * around the lines: `g − (0.2 L₁ − 0.25pt) − (0.8 L₂ + 0.25pt − cap₂)`, with
 * the first paragraph's space after set to 0. For the first paragraph of a
 * section the top of the section's content is the box before it.
 *
 * Spacing cannot be negative: a pair set closer than Word's own lines is
 * written 0 apart, with a warning. At the top of a section that is expected
 * (the PDF places the first line there as Word does, `trim` rules of the
 * `word` profile), so it goes unreported.
 */
export const compensateTrimmedSpacing = (
  blocks: ReadonlyArray<FileChild>,
  adjacent: FragmentationRules['margins']['adjacent'],
): Array<FileChild> => {
  const result = [...blocks];
  const START = { index: undefined, trimmed: false, below: 0, after: 0 };
  let previous: {
    index: undefined | number;
    trimmed: boolean;
    below: number;
    after: number;
  } = START;
  blocks.forEach((block, index) => {
    if (!(block instanceof Paragraph)) {
      previous = START;
      return;
    }
    const { spacing } = block[PARAGRAPH_OPTIONS_KEY];
    const own = block[LINE_BOX_KEY];
    const lineBox = own?.lineBox;
    const before = spacing?.before ?? own?.marginTop ?? 0;
    const after = spacing?.after ?? own?.marginBottom ?? 0;
    const trimmed = isTrimmedLineBox(lineBox);
    if (trimmed || previous.trimmed) {
      const gap =
        adjacent === 'sum'
          ? previous.after + before
          : Math.max(previous.after, before, 0);
      const needed =
        previous.below +
        (isTrimmedLineBox(lineBox)
          ? wordSpaceAboveCapHeight(lineBox) * TWIP_PER_PT
          : 0);
      const compensated = gap - needed;
      if (
        compensated < -TRIM_SPACING_EPSILON_TWIP &&
        previous.index !== undefined
      ) {
        // Only a position differs, not where lines or pages break, so this
        // is a debug note rather than a warning.
        console.debug(
          `A trimmed paragraph is ${gap / TWIP_PER_PT}pt from the paragraph before it, less than the ${needed / TWIP_PER_PT}pt Word keeps around their lines; the DOCX sets them ${-compensated / TWIP_PER_PT}pt further apart than the PDF.`,
        );
      }
      result[index] = Paragraph.clone(block, {
        spacing: { ...spacing, before: Math.max(Math.round(compensated), 0) },
      });
      const previousBlock =
        previous.index === undefined ? undefined : result[previous.index];
      if (previous.index !== undefined && previousBlock instanceof Paragraph) {
        result[previous.index] = Paragraph.clone(previousBlock, {
          spacing: {
            ...previousBlock[PARAGRAPH_OPTIONS_KEY].spacing,
            after: 0,
          },
        });
      }
    }
    previous = {
      index,
      trimmed,
      below:
        lineBox && trimmed ? wordSpaceBelowBaseline(lineBox) * TWIP_PER_PT : 0,
      after,
    };
  });
  return result;
};

/**
 * Word collapses adjacent spacing by taking the previous paragraph's space
 * after off the next paragraph's space before, and it does so across a section
 * break that starts a new page as well: the first paragraph of the next stack
 * would lose its space before. The space after the last paragraph of a stack
 * that ends its page moves nothing on that page, so it is written as 0.
 */
export const withoutTrailingSpaceAfter = (
  blocks: ReadonlyArray<FileChild>,
): Array<FileChild> => {
  const result = [...blocks];
  const last = result.at(-1);
  if (last instanceof Paragraph) {
    result[result.length - 1] = Paragraph.clone(last, {
      spacing: { ...last[PARAGRAPH_OPTIONS_KEY].spacing, after: 0 },
    });
  }
  return result;
};
