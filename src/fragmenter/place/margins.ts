import {
  convertUnits,
  toUnits,
  wordSpaceAboveCapHeight,
  wordSpaceBelowBaseline,
} from '../../entities';
import { unitCountOf, type MeasuredBlock, type Placement } from '../model';
import type { FragmentationProfile } from '../profile';

const pxToPt = (value: number) => convertUnits(toUnits(value, 'px'), 'pt');

const ptToPx = (value: number) => convertUnits(toUnits(value, 'pt'), 'px');

/**
 * Where Word draws the capitals of a trimmed block's first line, below the
 * top of a box, when the profile places trimmed lines as Word does.
 */
export const trimInsetOf = (
  profile: FragmentationProfile,
  block: MeasuredBlock,
): number =>
  profile.trim.insetAtTop && block.trim
    ? ptToPx(
        wordSpaceAboveCapHeight({
          lineHeight: pxToPt(block.trim.lineHeight),
          capHeight: pxToPt(block.trim.capHeight),
        }),
      )
    : 0;

/**
 * The room below the baseline of a trimmed block's last line that Word's
 * line still needs, when the profile fits trimmed lines as Word does.
 */
export const trimReserveOf = (
  profile: FragmentationProfile,
  block: MeasuredBlock,
): number =>
  profile.trim.reserveAtBottom && block.trim
    ? ptToPx(
        wordSpaceBelowBaseline({ lineHeight: pxToPt(block.trim.lineHeight) }),
      )
    : 0;

/** CSS margin collapsing: the largest positive and the most negative add. */
export const collapseMargins = (a: number, b: number): number =>
  Math.max(a, b, 0) + Math.min(a, b, 0);

export const combineMargins = (
  profile: FragmentationProfile,
  bottom: number,
  top: number,
): number =>
  profile.margins.adjacent === 'sum'
    ? bottom + top
    : collapseMargins(bottom, top);

/** The margin a column's last placement leaves below it inside the column. */
export const marginBelowOf = (placements: ReadonlyArray<Placement>): number => {
  const last = placements.at(-1);
  return last && last.to === unitCountOf(last.block)
    ? last.block.marginBottom
    : 0;
};
