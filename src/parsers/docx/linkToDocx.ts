import { createHash } from 'node:crypto';
import {
  Bookmark,
  ExternalHyperlink,
  InternalHyperlink,
  type ParagraphChild,
} from 'docx';
import type { HtmlElementNode } from '../../lib/mapHtmlToDocument';
import { isBlockChild } from './paragraphToDocx';

/**
 * An `href` that begins with this points at a `Bookmark` in this document
 * rather than at a URL, which is the one distinction Word draws between its two
 * kinds of hyperlink.
 */
const INTERNAL_HREF_PREFIX = '#';

const BOOKMARK_NAME_ESCAPE = 'U';

const BOOKMARK_NAME_ESCAPED_EXP = new RegExp(
  `[^0-9A-Za-z_]|${BOOKMARK_NAME_ESCAPE}`,
  'g',
);

const BOOKMARK_NAME_MAX_LENGTH = 40;

const BOOKMARK_NAME_HASH_LENGTH = 8;

/**
 * ECMA-376 bookmark names are single tokens: they begin with a letter or an
 * underscore, hold only letters, digits and underscores, and Word keeps at most
 * 40 characters of one. Every other character is escaped as `U` plus its four
 * hex digit code unit -- and a literal `U` as `UU` -- the same reversible
 * scheme the variant style ids use, so two ids never collide and an id never
 * shifts when another one is added. A name longer than Word keeps is cut
 * short and ends in a hash of the whole id instead, which keeps it unique.
 *
 * @example
 * toBookmarkName('cetology'); // 'cetology'
 * toBookmarkName('chapter one'); // 'chapterU0020one'
 * toBookmarkName('1841'); // '_1841'
 */
const toBookmarkName = (id: string): string => {
  const escaped = id.replace(BOOKMARK_NAME_ESCAPED_EXP, (character) =>
    character === BOOKMARK_NAME_ESCAPE
      ? `${BOOKMARK_NAME_ESCAPE}${BOOKMARK_NAME_ESCAPE}`
      : `${BOOKMARK_NAME_ESCAPE}${character
          .charCodeAt(0)
          .toString(16)
          .toUpperCase()
          .padStart(4, '0')}`,
  );
  // A name that starts with a digit is not a valid token, so it is prefixed
  // rather than escaped, which would push the readable part out of the 40
  // characters Word keeps.
  const named = /^[0-9]/.test(escaped) ? `_${escaped}` : escaped;
  if (named.length <= BOOKMARK_NAME_MAX_LENGTH) {
    return named;
  }
  const hash = createHash('sha256')
    .update(id)
    .digest('hex')
    .slice(0, BOOKMARK_NAME_HASH_LENGTH);
  return `${named.slice(0, BOOKMARK_NAME_MAX_LENGTH - BOOKMARK_NAME_HASH_LENGTH - 1)}_${hash}`;
};

/** An `<a>`: a hyperlink to its `href`, marked as a bookmark by its `id`. */
export const linkToDocx = (node: HtmlElementNode) => {
  if (node.children.flat(Infinity).some(isBlockChild)) {
    // A `w:hyperlink` holds runs only, inside a paragraph.
    throw new TypeError(
      'An <a> cannot hold a block (a paragraph, table, Divider, Spacer or Split) in a DOCX.',
    );
  }
  const { href, id } = node.properties;
  // Run properties reach the link through the runs inside it; a
  // hyperlink carries nothing but its target.
  const children = node.children as ParagraphChild[];
  const link = !href
    ? children
    : href.startsWith(INTERNAL_HREF_PREFIX)
      ? new InternalHyperlink({
          children,
          anchor: toBookmarkName(href.slice(INTERNAL_HREF_PREFIX.length)),
        })
      : new ExternalHyperlink({ children, link: href });
  // An `<a id>` names a place in the document, which Word records as a
  // pair of marks around the runs rather than as a property of them.
  return id
    ? new Bookmark({
        id: toBookmarkName(id),
        children: Array.isArray(link) ? link : [link],
      })
    : link;
};
