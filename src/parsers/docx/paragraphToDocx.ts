import {
  Bookmark,
  ExternalHyperlink,
  FileChild,
  type IInternalHyperlinkOptions,
  ImageRun,
  InternalHyperlink,
  LineRuleType,
  Paragraph as DocxParagraph,
  type IParagraphOptions,
  type IParagraphPropertiesOptions,
  type ParagraphChild,
  Tab,
  type TabStopDefinition,
  TextRun,
} from 'docx';
import type { LineBox } from '../../entities';
import { assignDefined } from '../../utils/object';
import { RepeatingBlock } from './repeaterToDocx';
import { parseLineSpacing } from './typographyOptionsToDocx';

export const PARAGRAPH_OPTIONS_KEY: unique symbol = Symbol('OptionsKey');

export const LINE_BOX_KEY: unique symbol = Symbol('LineBoxKey');

/**
 * What the trim pass needs of a text paragraph: the line box it resolved to,
 * and the margins its typography resolves to (its variant's included), in
 * twips.
 */
type ParagraphLineBox = {
  lineBox: LineBox;
  marginTop: number;
  marginBottom: number;
};

/**
 * Override paragraph class so options can be changed after instantiation.
 */
export class Paragraph extends DocxParagraph {
  public [PARAGRAPH_OPTIONS_KEY]: IParagraphOptions;

  public [LINE_BOX_KEY]: undefined | ParagraphLineBox;

  public static clone(
    paragraph: Paragraph,
    extraOptions: Omit<Partial<IParagraphOptions>, 'children'> = {},
  ) {
    const newOptions = assignDefined(
      {},
      paragraph[PARAGRAPH_OPTIONS_KEY],
      extraOptions,
    );
    return new Paragraph(newOptions, paragraph[LINE_BOX_KEY]);
  }

  constructor(options: IParagraphOptions, lineBox?: ParagraphLineBox) {
    super(options);
    this[PARAGRAPH_OPTIONS_KEY] = options;
    this[LINE_BOX_KEY] = lineBox;
  }
}

/** `paragraphOptions` with the exact (or at least) line of `lineBox`. */
export const withLineSpacing = (
  paragraphOptions: undefined | IParagraphPropertiesOptions,
  lineBox: undefined | LineBox,
  { atLeast = false }: { atLeast?: boolean } = {},
): undefined | IParagraphPropertiesOptions =>
  lineBox
    ? {
        ...paragraphOptions,
        spacing: {
          ...paragraphOptions?.spacing,
          ...parseLineSpacing(lineBox, { atLeast }),
        },
      }
    : paragraphOptions;

/**
 * An internal hyperlink that keeps its runs where a paragraph can read them,
 * as `ExternalHyperlink` and `Bookmark` do.
 */
export class InternalHyperlinkRuns extends InternalHyperlink {
  public readonly children: ReadonlyArray<ParagraphChild>;

  constructor(options: IInternalHyperlinkOptions) {
    super(options);
    this.children = options.children;
  }
}

/** The runs of a paragraph, those inside its links and bookmarks included. */
const toRuns = (children: ReadonlyArray<unknown>): Array<unknown> =>
  children
    .flat(Infinity)
    .flatMap((child) =>
      child instanceof Bookmark || child instanceof InternalHyperlinkRuns
        ? toRuns(child.children)
        : child instanceof ExternalHyperlink
          ? toRuns(child.options.children)
          : [child],
    );

/** Whether a paragraph holds a picture, which an exact line would clip. */
export const hasImageRun = (children: ReadonlyArray<unknown>): boolean =>
  toRuns(children).some((child) => child instanceof ImageRun);

/**
 * A `w:tab` run together with the tab stop the paragraph holding it has to
 * declare. A tab with no stop to travel to advances by Word's default half
 * inch, so the two only mean "push the rest of the line to the right margin"
 * when they are written together.
 */
export class TabRun extends TextRun {
  public readonly tabStop: TabStopDefinition;

  constructor(tabStop: TabStopDefinition) {
    super({ children: [new Tab()] });
    this.tabStop = tabStop;
  }
}

export const toTabStops = (
  children: ReadonlyArray<unknown>,
): undefined | ReadonlyArray<TabStopDefinition> => {
  const tabStops = toRuns(children)
    .filter((child): child is TabRun => child instanceof TabRun)
    .map((child) => child.tabStop);
  return tabStops.length > 0 ? tabStops : undefined;
};

export type BlockChild = FileChild;

export const isBlockChild = (value: unknown): value is BlockChild =>
  value instanceof FileChild;

const keepParagraphLines = (child: BlockChild): BlockChild => {
  if (child instanceof RepeatingBlock)
    return child.withChildren(child.children.map(keepParagraphLines));
  return child instanceof Paragraph
    ? Paragraph.clone(child, { keepLines: true })
    : child;
};

/**
 * A section, a table cell and a header all hold blocks, never runs. Runs that
 * end up between blocks -- text in a `Split` side, an `ImageRun` standing in for
 * an `Svg`, the contents of a `Raw` element -- are gathered into a paragraph of
 * their own rather than written at section level, where Word reads them as a
 * corrupt document.
 */
export const toBlockChildren = (
  children: ReadonlyArray<unknown>,
  paragraphOptions?: IParagraphPropertiesOptions,
): Array<BlockChild> => {
  const blocks: Array<BlockChild> = [];
  let runs: Array<ParagraphChild> = [];
  const flushRuns = () => {
    if (runs.length > 0) {
      const spacing = paragraphOptions?.spacing;
      blocks.push(
        new Paragraph({
          ...paragraphOptions,
          // An exact line clips a picture where CSS grows the line box.
          ...(spacing?.lineRule === LineRuleType.EXACT &&
            hasImageRun(runs) && {
              spacing: { ...spacing, lineRule: LineRuleType.AT_LEAST },
            }),
          children: runs,
        }),
      );
      runs = [];
    }
  };
  for (const child of children.flat(Infinity)) {
    if (child === undefined || child === null) {
      continue;
    }
    if (isBlockChild(child)) {
      flushRuns();
      blocks.push(child);
      continue;
    }
    runs.push(child as ParagraphChild);
  }
  flushRuns();
  return blocks;
};

/**
 * A `w:tc` without a block-level child makes the document unreadable, so an
 * empty cell still gets an empty paragraph.
 */
export const toCellChildren = (
  children: ReadonlyArray<unknown>,
  {
    paragraphOptions,
    keepLines,
  }: {
    paragraphOptions?: IParagraphPropertiesOptions;
    keepLines: boolean;
  },
): Array<BlockChild> => {
  const blocks = toBlockChildren(children, paragraphOptions).map((child) =>
    keepLines ? keepParagraphLines(child) : child,
  );
  return blocks.length > 0 ? blocks : [new Paragraph({ children: [] })];
};
