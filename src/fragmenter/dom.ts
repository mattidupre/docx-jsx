import type { MeasuredStack } from './model';

/**
 * The DOM side of a measured stack, which the measuring step builds and the
 * render step reads: which nodes a unit starts at, which containers wrap a
 * block.
 */

export type StyledElement = HTMLElement | SVGElement;

export const isStyledElement = (node: unknown): node is StyledElement =>
  node instanceof HTMLElement || node instanceof SVGElement;

/** A boundary point in the source content. */
export type DomPosition = { node: Node; offset: number };

export type DomBlock = {
  source: StyledElement;
  /**
   * Where each unit starts in the source content, for text and list blocks;
   * `unitStarts[0]` is the start of the block and left out.
   */
  unitStarts: ReadonlyArray<undefined | DomPosition>;
  /**
   * For a table: the body row each unit starts in, and for a unit that starts
   * inside a row, how many lines of each of its cells come before it.
   */
  tableUnits: ReadonlyArray<TableUnit>;
  /** For a table: where every line of every cell of a split row starts. */
  rowLines: ReadonlyMap<
    HTMLTableRowElement,
    ReadonlyArray<ReadonlyArray<DomPosition>>
  >;
  /** A justified block, whose first piece has to justify its last line. */
  justified: boolean;
  /** The containers between the stack element and the block, outermost first. */
  ancestors: ReadonlyArray<StyledElement>;
  /** The elements whose top margins make up the block's `marginTop`. */
  topMarginElements: ReadonlyArray<StyledElement>;
  /** The elements whose bottom margins make up the block's `marginBottom`. */
  bottomMarginElements: ReadonlyArray<StyledElement>;
};

export type TableUnit = {
  row: HTMLTableRowElement;
  cut: undefined | ReadonlyArray<number>;
};

/** The blocks a container wraps: indexes of its first and last. */
export type ContainerSpan = { first: number; last: number };

export type MeasuredStackDom = {
  stack: MeasuredStack;
  source: HTMLElement;
  blocks: ReadonlyArray<DomBlock>;
  /** Every container that wraps at least one block, the stack included. */
  containers: ReadonlyMap<StyledElement, ContainerSpan>;
  /** The multi-column element of each region, by region id. */
  regions: ReadonlyMap<number, HTMLElement>;
};

export const cloneShallow = (element: StyledElement): StyledElement => {
  const clone = element.cloneNode(false);
  if (!isStyledElement(clone)) {
    throw new TypeError('Expected an element clone.');
  }
  return clone;
};

export const cloneDeep = (element: StyledElement): StyledElement => {
  const clone = element.cloneNode(true);
  if (!isStyledElement(clone)) {
    throw new TypeError('Expected an element clone.');
  }
  return clone;
};

/** Pairs every node of `source` with the node at the same place in `clone`. */
export const pairNodes = (
  source: Node,
  clone: Node,
  pairs: Map<Node, Node>,
): Map<Node, Node> => {
  pairs.set(source, clone);
  const sourceChildren = source.childNodes;
  const cloneChildren = clone.childNodes;
  for (let index = 0; index < sourceChildren.length; index += 1) {
    const cloneChild = cloneChildren[index];
    if (cloneChild) {
      pairNodes(sourceChildren[index], cloneChild, pairs);
    }
  }
  return pairs;
};
