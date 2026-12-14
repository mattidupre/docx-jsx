import {
  Document,
  Packer,
  TextRun,
  PageNumber,
  type ParagraphChild,
  type IParagraphOptions,
  type IParagraphPropertiesOptions,
  HeadingLevel,
  ImageRun,
  BorderStyle,
  PageBreak,
  ColumnBreak,
  LineRuleType,
  TabStopType,
} from 'docx';
import { isValueInArray } from '../../utils/array';
import {
  INTRINSIC_TAG_TYPOGRAPHY_OPTIONS,
  MONOSPACE_DOCX_FONT_NAME,
  PARAGRAPH_TAG_NAMES,
  assignTypographyOptions,
  isChildOfTagName,
  isMasonryUnit,
  resolveBlockTypography,
  resolveFragmentationRules,
  resolveLineBox,
  resolveLineBoxFont,
  typographyOptionsToFlat,
} from '../../entities';
import { resolveDocumentFontFiles } from '../../lib/documentFonts';
import {
  type HtmlNode,
  type HtmlTextNode,
  mapHtmlToDocument,
} from '../../lib/mapHtmlToDocument';
import { isObject } from '../../utils/utilities';
import { isKeyOf } from '../../utils/object';
import type { FragmentationLayout } from '../../fragmenter/model';
import type {
  ElementType,
  FontsConfig,
  FragmentationRules,
  TagName,
  UnitsSize,
  VariantName,
  INTRINSIC_VARIANT_TAG_NAMES,
} from '../../entities';
import {
  createRepeaterFactory,
  RepeatingBlock,
  createRepeaterHeader,
  createRepeaterFooter,
  transformRepeatingBlocks,
} from './repeaterToDocx';
import {
  parseTextRunOptions,
  parseParagraphOptions,
} from './typographyOptionsToDocx';
import {
  parseVariants,
  variantNameToCharacterStyleId,
  variantNameToParagraphStyleId,
} from './variantsToDocx';
import { toBorderWidthEighths, toTwip, toWholeTwip } from './entities';
import { toDocxColor } from './toDocxColor';
import { MAX_LIST_LEVEL, createListNumbering } from './numberingToDocx';
import { resolveDocumentImages, toImageTransformation } from './documentImages';
import { DOCX_TABLE_ALIGNMENT, tableToDocx } from './tableToDocx';
import { patchPackedDocx } from './patchPackedDocx';
import { type EmbeddedFont, resolveDocxFonts } from './fontsToDocx';
import {
  MISSING_MASONRY_LAYOUT_MESSAGE,
  MasonryContent,
  MasonryUnit,
  createMasonryBreak,
  packMasonryUnits,
} from './masonryToDocx';
import {
  PARAGRAPH_OPTIONS_KEY,
  Paragraph,
  TabRun,
  hasImageRun,
  isBlockChild,
  toBlockChildren,
  toTabStops,
  withLineSpacing,
} from './paragraphToDocx';
import { linkToDocx } from './linkToDocx';
import { gridToDocx, splitToDocx } from './gridToDocx';
import {
  type DocxContent,
  stacksToSections,
  toContentWidthTwip,
  toPackedDocxPatches,
  warnUnwritableRules,
} from './sectionsToDocx';

const DOCX_HEADING = {
  h1: HeadingLevel.HEADING_1,
  h2: HeadingLevel.HEADING_2,
  h3: HeadingLevel.HEADING_3,
  h4: HeadingLevel.HEADING_4,
  h5: HeadingLevel.HEADING_5,
  h6: HeadingLevel.HEADING_6,
} as const;

/**
 * Tags whose children are blocks in CSS. Word has no inline content outside a
 * paragraph, so runs collected inside one of these are gathered into a
 * paragraph of their own instead of escaping to the section.
 */
const BLOCK_TAG_NAMES = [
  'div',
  'ul',
  'ol',
] as const satisfies ReadonlyArray<TagName>;

/**
 * Elements whose children are read structurally -- one entry per grid item, one
 * entry per split side -- and so must reach their branch exactly as mapped.
 */
const STRUCTURAL_CHILDREN_ELEMENT_TYPES = [
  'repeater',
  'gridContainer',
  'split',
] as const satisfies ReadonlyArray<ElementType>;

/**
 * The variant CSS applies to every `<a>`; Word styles a hyperlink the same way,
 * through a character style on the runs inside it.
 */
const HYPERLINK_VARIANT_NAME =
  'hyperlink' satisfies keyof typeof INTRINSIC_VARIANT_TAG_NAMES;

/**
 * The variant whose character style a run takes. CSS styles every `a[href]`
 * with the `hyperlink` variant, so a run takes it when a link is nearer to it
 * than any element with a variant of its own.
 */
const toRunVariant = ({ data }: HtmlTextNode): undefined | VariantName => {
  // A text node carries the data of the element around it, `element` included.
  for (const ancestor of [...data.parentData, data].reverse()) {
    if (
      'element' in ancestor &&
      isObject(ancestor.element) &&
      ancestor.element.variant !== undefined
    ) {
      return data.elementsContext.variant;
    }
    if (
      ancestor.parentTagNames.at(-1) === 'a' &&
      ancestor.elementsContext.isInsideHyperlink
    ) {
      return HYPERLINK_VARIANT_NAME;
    }
  }
  return data.elementsContext.variant;
};

const NO_BREAK_SPACE = '\u00a0';

const WHITESPACE_EXP = /\s/g;

/** The white space CSS collapses, which leaves out the no-break space. */
const COLLAPSIBLE_WHITESPACE_EXP = /[ \t\r\n\f]+/g;

/**
 * The tags CSS sets in a monospaced font. Word resolves no generic family, so
 * their runs name the fixed pitch font every Word installation ships.
 */
const MONOSPACE_TAG_NAMES = [
  'pre',
  'code',
] as const satisfies ReadonlyArray<TagName>;

/**
 * `white-space: pre` keeps the newlines of the source, and Word ends a line
 * inside a paragraph with a break rather than with a character.
 */
const NEW_LINE_EXP = /\r\n|\r|\n/;

/**
 * The intrinsic margins of a `pre` and the margins and inset of a
 * `blockquote`, in the twips Word reads, from the one table `lib/styles.ts`
 * builds their CSS rules from. No font configuration is needed: a paragraph
 * property is a length, never a face.
 */
const PRE_PARAGRAPH_OPTIONS = parseParagraphOptions(
  {},
  INTRINSIC_TAG_TYPOGRAPHY_OPTIONS.pre,
);

const BLOCKQUOTE_PARAGRAPH_OPTIONS = parseParagraphOptions(
  {},
  INTRINSIC_TAG_TYPOGRAPHY_OPTIONS.blockquote,
);

/**
 * `w:line` is a whole number of twips under `lineRule="exact"`, and a paragraph
 * with no height at all is not a paragraph, so an empty block always measures at
 * least one twip.
 */
const toExactLineTwip = (value: UnitsSize): number =>
  Math.max(toWholeTwip(value), 1);

const DIVIDER_FULL_WIDTH_PERCENT = 100;

/** `create`, called at most once and only when first asked for. */
const once = <TValue>(create: () => TValue): (() => TValue) => {
  let value: undefined | { current: TValue } = undefined;
  return () => (value ??= { current: create() }).current;
};

/**
 * A rasterized stand-in for one `Svg`, keyed by the `id` of the `<svg>` element.
 * Word cannot draw an SVG that was written as markup, so the only way to keep
 * the graphic is to hand the DOCX target a bitmap of it.
 */
export type SvgImage = {
  /** The bytes of a PNG rendering of the SVG. */
  data: Uint8Array | string;
  /** Rendered size in pixels, matching the `width`/`height` of the `<svg>`. */
  width: number;
  height: number;
};

export type HtmlToDocxOptions = {
  /**
   * Optional: a document that declares its fonts on `DocumentProvider` carries
   * them on its document element, and this overrides those when given.
   */
  fonts?: FontsConfig;
  svgImages?: Readonly<Record<string, SvgImage>>;
  /**
   * The directory an `Image` whose `src` is not a `data:` URL is read from, the
   * same way the PDF target serves it to Chrome. Word embeds the bytes rather
   * than referring to the file, so they are read here with `node:fs/promises`
   * before the document is mapped.
   */
  publicDirectory?: string;
  /**
   * Whether the DOCX embeds the font file of every face without a `docx`
   * source that the document uses, so Word lays text out in the same font as
   * the PDF. Defaults to true. Off, the DOCX still names those fonts, which
   * Word uses when they are installed. A font whose licence forbids embedding
   * is never embedded.
   */
  embedFonts?: boolean;
  /**
   * The layout a browser run made of the same document, or a function that
   * makes it, called only when the document has masonry columns: their
   * packed order comes from it. `reactToDocx` makes it with its `browser`.
   */
  layout?: FragmentationLayout | (() => Promise<FragmentationLayout>);
};

const createDocx = async (
  html: string,
  {
    fonts: fontsOption,
    svgImages,
    publicDirectory,
    embedFonts = true,
    layout: layoutOption,
  }: HtmlToDocxOptions,
): Promise<{
  document: Document;
  rules: FragmentationRules;
  embeddedFonts: ReadonlyArray<EmbeddedFont>;
}> => {
  // Mapping is synchronous and reading an image is not, so every `Image` source
  // in the document is resolved to bytes before the mapping starts.
  const images = await resolveDocumentImages(html, { publicDirectory });

  // The font files are read up front, for the same reason: a line box needs
  // their metrics, and a run names a face by the family its file names
  // itself. A call-level config overrides the document's.
  const { fonts, embeddedFonts } = resolveDocxFonts(
    (await resolveDocumentFontFiles(html, {
      fonts: fontsOption,
      publicDirectory,
    })) ?? { fonts: {}, fontFiles: new Map() },
    { embedFonts },
  );

  // Every list declares the numbering it needs while it is mapped, so the
  // document ships exactly the definitions its paragraphs point at.
  const listNumbering = createListNumbering();
  const repeaters = createRepeaterFactory();

  const parseNode = (node: HtmlNode) => {
    const elementsContext = node.data.elementsContext;
    const { contentOptions } = elementsContext;

    // What a run inherits from its style and the document's defaults, which
    // a `capHeight` of its own is measured in. Inside a paragraph tag that is
    // everything the tag gives its text, as in CSS: a heading's weight picks
    // the face of a run in it.
    const blockTagName = node.data.parentTagNames.findLast((tagName) =>
      isValueInArray(tagName, PARAGRAPH_TAG_NAMES),
    );
    const inheritedTypography =
      blockTagName === undefined
        ? assignTypographyOptions(
            {},
            elementsContext.document.defaultTypography,
            elementsContext.variant === undefined
              ? undefined
              : elementsContext.document.variants[elementsContext.variant],
          )
        : resolveBlockTypography({
            defaultTypography: elementsContext.document.defaultTypography,
            variants: elementsContext.document.variants,
            tagName: blockTagName,
            variant: elementsContext.variant,
            contentOptions: undefined,
          });

    /**
     * The line box of the paragraphs an element makes, resolved from the same
     * typography the CSS targets resolve it from. Only a paragraph tag trims:
     * the paragraph a container gathers loose runs into is an anonymous box in
     * CSS, which is not trimmed.
     */
    const resolveElementLineBox = (tagName: TagName) => {
      const { variants, defaultTypography } = elementsContext.document;
      const typography = resolveBlockTypography({
        defaultTypography,
        variants,
        tagName,
        variant: elementsContext.variant,
        contentOptions,
      });
      const lineTypography = isValueInArray(tagName, PARAGRAPH_TAG_NAMES)
        ? typography
        : { ...typography, textBoxTrim: 'none' as const };
      const lineBox = resolveLineBox(
        lineTypography,
        resolveLineBoxFont(fonts, lineTypography),
      );
      const { marginTop, marginBottom } = typographyOptionsToFlat(typography);
      return {
        lineBox,
        paragraphLineBox: lineBox && {
          lineBox,
          marginTop: marginTop === undefined ? 0 : toTwip(marginTop),
          marginBottom: marginBottom === undefined ? 0 : toTwip(marginBottom),
        },
      };
    };

    if (node.type === 'text') {
      const { whiteSpace } = contentOptions;
      const { value } = node;
      const { parentTagNames } = node.data;
      const runOptions = {
        // A `code` or `pre` names its font on the run, because Word has no
        // stylesheet to read the tag from. It is spread first so an author who
        // asked for a family of their own still wins.
        ...(isChildOfTagName(parentTagNames, MONOSPACE_TAG_NAMES) && {
          font: MONOSPACE_DOCX_FONT_NAME,
        }),
        ...parseTextRunOptions(fonts, contentOptions, inheritedTypography),
        style: variantNameToCharacterStyleId(toRunVariant(node)),
      };

      // Word has no run-level "do not wrap": non-breaking spaces are what
      // keeps a phrase on one line, and unlike a `w:sym` word joiner they
      // exist in every font.
      const toPreservedText = (text: string) =>
        text.replace(WHITESPACE_EXP, NO_BREAK_SPACE);

      if (whiteSpace === 'pre' || isChildOfTagName(parentTagNames, 'pre')) {
        // Preformatted text keeps its spaces and its line breaks. A `w:br` is
        // how Word ends a line inside a paragraph, so every newline becomes one
        // and the runs between them are flattened into the paragraph.
        return value
          .split(NEW_LINE_EXP)
          .flatMap((line, index) => [
            ...(index > 0 ? [new TextRun({ break: 1 })] : []),
            new TextRun({ ...runOptions, text: toPreservedText(line) }),
          ]);
      }

      // Any other text collapses each run of spaces, tabs and newlines to
      // one space, as CSS does.
      const text = value.replace(COLLAPSIBLE_WHITESPACE_EXP, ' ');
      return new TextRun({
        ...runOptions,
        text: whiteSpace === 'nowrap' ? toPreservedText(text) : text,
      });
    }

    const {
      data: { element },
    } = node;

    if (node.type === 'element') {
      const {
        contentOptions: { breakInside, breakAfter },
      } = element;

      // Only the branches that make paragraphs resolve a line box: an inline
      // element's would never be written, and may need metrics its font has
      // not got.
      const elementLineBox = once(() => resolveElementLineBox(node.tagName));

      const blockParagraphOptions = once(() =>
        withLineSpacing(
          parseParagraphOptions(fonts, contentOptions),
          elementLineBox().lineBox,
        ),
      );

      // The element that carries the break rule may itself be the paragraph,
      // as in `<Typography as="h2" breakAfter="avoid">`. The loop below only
      // reaches the paragraphs a wrapper holds.
      const ownKeepOptions = {
        ...(breakInside === 'avoid' && { keepLines: true }),
        ...(breakAfter === 'avoid' && { keepNext: true }),
      };

      /**
       * A text paragraph of `paragraphOptions`, its own keep rules and its
       * variant's style, which `extraOptions` can override. Its line box goes
       * with it to the trim pass, and a picture among its runs makes its line
       * `atLeast`.
       */
      const createTextParagraph = (
        paragraphOptions: undefined | IParagraphPropertiesOptions,
        extraOptions?: Omit<IParagraphOptions, 'children'>,
      ) => {
        if (node.children.flat(Infinity).some(isBlockChild)) {
          // A `w:p` holding a `w:p` or a `w:tbl` makes the document unreadable.
          throw new TypeError(
            `A <${node.tagName}> cannot hold a block (a paragraph, table, Divider, Spacer or Split) in a DOCX.`,
          );
        }
        const { lineBox, paragraphLineBox } = elementLineBox();
        const options: IParagraphOptions = {
          ...paragraphOptions,
          ...ownKeepOptions,
          style: variantNameToParagraphStyleId(elementsContext.variant),
          ...extraOptions,
          tabStops: toTabStops(node.children),
          children: node.children as ParagraphChild[],
        };
        return new Paragraph(
          hasImageRun(node.children)
            ? {
                ...options,
                ...withLineSpacing(options, lineBox, { atLeast: true }),
              }
            : options,
          paragraphLineBox,
        );
      };

      // `breakInside` accumulates down the context, so a table built inside a
      // `BreakAvoid` knows to keep its own rows and paragraphs together.
      const keepChildrenTogether = contentOptions.breakInside === 'avoid';

      if (
        !elementsContext.isInsideParagraph &&
        isValueInArray(node.tagName, BLOCK_TAG_NAMES) &&
        !isValueInArray(element.elementType, STRUCTURAL_CHILDREN_ELEMENT_TYPES)
      ) {
        node.children = toBlockChildren(node.children, blockParagraphOptions());
      }

      if (breakInside === 'avoid' || breakAfter === 'avoid') {
        node.children = transformRepeatingBlocks(node.children, (children) =>
          children.map((child, index) => {
            if (child instanceof Paragraph) {
              const isLast = index === children.length - 1;
              // Only rules that hold are written: a `false` would override
              // the keep rules of the paragraph's own style. `break-inside`
              // keeps every paragraph but the last with the next one, and
              // `break-after` keeps only the last with what follows.
              return Paragraph.clone(child, {
                ...(breakInside === 'avoid' && { keepLines: true }),
                ...(((breakInside === 'avoid' && !isLast) ||
                  (breakAfter === 'avoid' && isLast)) && { keepNext: true }),
              });
            }
            // A Table keeps itself together through `cantSplit` on its rows.
            return child;
          }),
        );
      }

      if (element.elementType === 'repeaterItem') {
        const children = toBlockChildren(
          node.children,
          blockParagraphOptions(),
        );
        if (children.length === 0) {
          throw new TypeError(
            'Repeater items must render content; use an explicit emptyItem for a starter.',
          );
        }
        return repeaters.block(children);
      }
      if (element.elementType === 'repeater') {
        const items = node.children.flat(Infinity);
        if (!items.every((item) => item instanceof RepeatingBlock)) {
          throw new TypeError('Repeater must contain repeating items.');
        }
        return repeaters.block(items, element.elementOptions);
      }

      if (element.elementType === 'positionalTab') {
        const {
          elementOptions: { alignment },
        } = element;
        // A `w:ptab` is the exact construct this needs, and Word draws it, but
        // docx-preview and most other readers ignore it and run the two sides
        // together. An ordinary tab stop at the text width is understood
        // everywhere and lands in the same place.
        const contentWidth = toContentWidthTwip(elementsContext);
        return new TabRun(
          alignment === 'center'
            ? {
                type: TabStopType.CENTER,
                position: Math.round(contentWidth / 2),
              }
            : alignment === 'left'
              ? { type: TabStopType.LEFT, position: 0 }
              : { type: TabStopType.RIGHT, position: contentWidth },
        );
      }

      if (element.elementType === 'image') {
        const {
          elementOptions: { src, width, height, alt, align },
        } = element;
        const image = images.get(src);
        if (!image) {
          throw new Error(`No image data was resolved for "${src}".`);
        }
        const imageRun = new ImageRun({
          type: image.type,
          data: image.data,
          // Word reads the alt text off the drawing's document properties, which
          // is where a screen reader and "Edit Alt Text" both look.
          altText: { name: alt, title: alt, description: alt },
          transformation: toImageTransformation(src, image, { width, height }),
        });
        // Inside a paragraph the picture is one run among the text, exactly as
        // an inline `<img>` is, and the paragraph it sits in owns the alignment.
        return elementsContext.isInsideParagraph
          ? imageRun
          : new Paragraph({
              ...withLineSpacing(
                blockParagraphOptions(),
                elementLineBox().lineBox,
                { atLeast: true },
              ),
              ...(align && { alignment: DOCX_TABLE_ALIGNMENT[align] }),
              children: [imageRun],
            });
      }

      if (element.elementType === 'divider') {
        const {
          elementOptions: { color, thickness, spaceBefore, spaceAfter, width },
        } = element;
        const contentWidthTwip = toContentWidthTwip(elementsContext);

        return new Paragraph({
          border: {
            bottom: {
              style: BorderStyle.SINGLE,
              size: toBorderWidthEighths(thickness),
              color: toDocxColor(color),
            },
          },
          spacing: {
            before: toWholeTwip(spaceBefore),
            after: toWholeTwip(spaceAfter),
            // An empty paragraph is a full line of body text in Word and a block
            // of zero content height in CSS. Pinning the line to the thickness
            // of the rule makes the two occupy the same height.
            line: toExactLineTwip(thickness),
            lineRule: LineRuleType.EXACT,
          },
          // A paragraph border always runs the full width between the indents,
          // so a narrower rule is an indent rather than a width.
          ...(width !== undefined &&
            width < DIVIDER_FULL_WIDTH_PERCENT && {
              indent: {
                right: Math.round(
                  (contentWidthTwip * (DIVIDER_FULL_WIDTH_PERCENT - width)) /
                    DIVIDER_FULL_WIDTH_PERCENT,
                ),
              },
            }),
          children: [],
        });
      }

      if (element.elementType === 'spacer') {
        const {
          elementOptions: { height },
        } = element;
        return new Paragraph({
          spacing: {
            before: 0,
            after: 0,
            // Exact line spacing is the only paragraph height Word does not
            // adjust for the font, so the gap measures the same twips as the
            // CSS height.
            line: toExactLineTwip(height),
            lineRule: LineRuleType.EXACT,
          },
          children: [],
        });
      }

      if (element.elementType === 'gridContainer') {
        return gridToDocx(node, element.elementOptions, {
          keepChildrenTogether,
        });
      }

      if (element.elementType === 'gridItem') {
        // Handled by gridContainer
        return node;
      }

      if (element.elementType === 'table') {
        return tableToDocx(node, element.elementOptions, {
          tableRules: resolveFragmentationRules(
            elementsContext.document?.fragmentation,
          ).tables,
          contentWidthTwip: toContentWidthTwip(elementsContext),
          keepChildrenTogether,
          repeaters,
        });
      }

      if (element.elementType === 'tableCell') {
        // Bare text in a cell is gathered into a paragraph of its own. A
        // cell's own typography -- and the row's, which it inherits --
        // reaches Word as the properties of that paragraph, its line included.
        node.children = toBlockChildren(node.children, blockParagraphOptions());
      }

      if (
        element.elementType === 'tableRow' ||
        element.elementType === 'tableCell'
      ) {
        // Handled by table, which reads the rows and cells structurally.
        return node;
      }

      if (element.elementType === 'break') {
        const docxBreak = elementsContext.isInsideColumn
          ? new ColumnBreak()
          : new PageBreak();
        if (elementsContext.isInsideParagraph) {
          return docxBreak;
        }
        // Inside a masonry unit, Word breaks where the layout broke the unit,
        // with the breaks the packing writes. A Break between units is none:
        // the packing writes the break it made there.
        return elementsContext.stack.columns.fill === 'masonry'
          ? createMasonryBreak(
              elementsContext.isInsideColumn
                ? { kind: 'column', count: 1 }
                : { kind: 'page' },
            )
          : new Paragraph({ children: [docxBreak] });
      }

      if (element.elementType === 'pagenumber') {
        return new TextRun({
          ...parseTextRunOptions(fonts, contentOptions, inheritedTypography),
          style: variantNameToCharacterStyleId(elementsContext.variant),
          children: [PageNumber.CURRENT],
        });
      }

      if (element.elementType === 'pagecount') {
        return new TextRun({
          ...parseTextRunOptions(fonts, contentOptions, inheritedTypography),
          style: variantNameToCharacterStyleId(elementsContext.variant),
          children: [PageNumber.TOTAL_PAGES],
        });
      }

      if (element.elementType === 'split') {
        return splitToDocx(node, {
          paragraphOptions: blockParagraphOptions(),
          keepChildrenTogether,
        });
      }

      if (node.tagName === 'svg') {
        const svgId = node.properties.id;
        const svgImage = svgId ? svgImages?.[svgId] : undefined;
        if (!svgImage) {
          // Never silently: an SVG that reaches Word as markup is not a
          // picture, and its labels are not paragraphs.
          console.warn(
            `Inline SVG ${
              svgId ? `"#${svgId}"` : '<svg>'
            } cannot be rendered in DOCX. Pass a rasterized image for it through the "svgImages" option.`,
          );
          return [];
        }
        return new ImageRun({
          type: 'png',
          data: svgImage.data,
          transformation: {
            width: svgImage.width,
            height: svgImage.height,
          },
        });
      }

      if (node.tagName === 'li') {
        const { list } = elementsContext;
        return createTextParagraph(blockParagraphOptions(), {
          // The declared numbering, rather than `bullet`: `bullet` always
          // writes Word's own `ListParagraph` style, and `w:pPr` holds at most
          // one `w:pStyle`, so an item could never keep its variant's style.
          numbering: {
            reference: listNumbering.useList(list),
            level: Math.min(Math.max(list.level, 0), MAX_LIST_LEVEL),
            instance: Math.max(list.instance, 0),
          },
        });
      }

      if (node.tagName === 'br') {
        return new TextRun({ break: 1 });
      }

      if (node.tagName === 'p') {
        return createTextParagraph(blockParagraphOptions());
      }

      if (node.tagName === 'pre') {
        return createTextParagraph({
          // A `pre` is one paragraph holding the line breaks its text carried,
          // so the intrinsic margins are its own. An author's options are
          // assigned after them and still win.
          ...PRE_PARAGRAPH_OPTIONS,
          ...blockParagraphOptions(),
          spacing: {
            ...PRE_PARAGRAPH_OPTIONS.spacing,
            ...blockParagraphOptions()?.spacing,
          },
        });
      }

      if (node.tagName === 'blockquote') {
        const quoteIndent = BLOCKQUOTE_PARAGRAPH_OPTIONS.indent;
        const quoteSpacing = BLOCKQUOTE_PARAGRAPH_OPTIONS.spacing;
        const blocks = toBlockChildren(node.children, blockParagraphOptions());
        return transformRepeatingBlocks(blocks, (children) =>
          children.map((child, index) => {
            // A `w:tbl` inside a quote carries its own indent and is left alone.
            if (!(child instanceof Paragraph)) {
              return child;
            }
            const { indent, spacing } = child[PARAGRAPH_OPTIONS_KEY];
            return Paragraph.clone(child, {
              // Word indents paragraphs rather than the box around them, so the
              // quote's inset is applied to every block it holds.
              indent: { ...indent, ...quoteIndent },
              // CSS gives the quote one margin box, not one per paragraph inside
              // it, so its vertical margins go on the outermost blocks only.
              spacing: {
                ...spacing,
                ...(index === 0 ? { before: quoteSpacing?.before } : {}),
                ...(index === children.length - 1
                  ? { after: quoteSpacing?.after }
                  : {}),
              },
            });
          }),
        );
      }

      if (isKeyOf(node.tagName, DOCX_HEADING)) {
        return createTextParagraph(blockParagraphOptions(), {
          // `heading` is only a shorthand for a built-in style id and `w:pPr`
          // holds at most one `w:pStyle`: an explicit variant wins over the tag.
          style:
            variantNameToParagraphStyleId(elementsContext.variant) ??
            DOCX_HEADING[node.tagName],
        });
      }

      if (node.tagName === 'a') {
        return linkToDocx(node);
      }
    }

    if (node.type === 'root') {
      const rootParagraphOptions = withLineSpacing(
        parseParagraphOptions(fonts, contentOptions),
        resolveElementLineBox(node.tagName).lineBox,
      );

      if (
        element.elementType === 'content' &&
        elementsContext.stack.columns.fill === 'masonry'
      ) {
        return new MasonryContent(
          node.children
            .flat(Infinity)
            .filter((child) => child instanceof MasonryUnit)
            .map((unit) =>
              toBlockChildren(unit.children, rootParagraphOptions),
            ),
        );
      }

      const rootChildren = toBlockChildren(node.children, rootParagraphOptions);

      if (element.elementType === 'header') {
        return createRepeaterHeader(rootChildren);
      }

      if (element.elementType === 'content') {
        return rootChildren;
      }

      if (element.elementType === 'footer') {
        return createRepeaterFooter(rootChildren);
      }
    }

    return node.children;
  };

  const mappedDocument = mapHtmlToDocument<DocxContent>(html, (node) => {
    const parsed = parseNode(node);
    // Every unit child of a masonry stack is one unit the packing moves; any
    // other child (a Break) is left out of the stack's content.
    return node.type === 'element' &&
      node.data.elementsContext.stack.columns.fill === 'masonry' &&
      node.data.parentElementTypes.at(-2) === 'content' &&
      isMasonryUnit({
        tagName: node.tagName,
        elementType: node.data.element.elementType,
      })
      ? new MasonryUnit([parsed])
      : parsed;
  });

  const { size, variants } = mappedDocument;

  // A masonry stack's units go in the order a layout run packed them.
  const needsLayout = mappedDocument.stacks.some(
    ({ content }) => content instanceof MasonryContent,
  );
  const layout = !needsLayout
    ? undefined
    : typeof layoutOption === 'function'
      ? await layoutOption()
      : layoutOption;
  const stacks = mappedDocument.stacks.map((stack, stackIndex) => {
    if (!(stack.content instanceof MasonryContent)) {
      return stack;
    }
    if (layout === undefined) {
      throw new Error(MISSING_MASONRY_LAYOUT_MESSAGE);
    }
    return {
      ...stack,
      content: packMasonryUnits(stack.content.units, {
        stackIndex,
        stackCount: mappedDocument.stacks.length,
        layout,
      }),
    };
  });

  const rules = resolveFragmentationRules(mappedDocument.fragmentation);
  warnUnwritableRules(rules);

  const sections = stacksToSections(stacks, { size, rules });

  const styles = parseVariants(
    fonts,
    variants,
    mappedDocument.defaultTypography,
  );

  return {
    document: new Document({
      evenAndOddHeaderAndFooters: false,
      sections,
      styles,
      numbering: listNumbering.toNumberingOptions(),
    }),
    rules,
    embeddedFonts,
  };
};

export type HtmlToPackedDocxOptions = HtmlToDocxOptions & {
  /** Package as a document (the default) or a macro-free Word template. */
  fileType?: 'docx' | 'dotx';
};

/**
 * The packed DOCX or DOTX for `html`, with the settings `docx` cannot write patched
 * in from the document's fragmentation rules, and its fonts embedded.
 */
export const htmlToPackedDocx = async (
  html: string,
  { fileType = 'docx', ...options }: HtmlToPackedDocxOptions,
): Promise<Buffer> => {
  const { document, rules, embeddedFonts } = await createDocx(html, options);
  return patchPackedDocx(await Packer.toBuffer(document), {
    ...toPackedDocxPatches(rules, embeddedFonts),
    fileType,
  });
};
