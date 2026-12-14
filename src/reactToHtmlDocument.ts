import type { FontsConfig } from './entities';
import { reactToHtml, type DocumentRootComponent } from './lib/reactToHtml';
import { resolveDocumentFonts } from './lib/documentFonts';
import { htmlToScript } from './parsers/script';

export type ReactToHtmlDocumentOptions = {
  /** Overrides the fonts declared on the document, as in every target. */
  fonts?: FontsConfig;
  /**
   * Where the font files are read from for their metrics, as the PDF target
   * reads them; the page itself loads them from the same `src`.
   */
  publicDirectory?: string;
};

/**
 * A standalone HTML file that paginates itself in the browser.
 *
 * The markup appears twice: once inside the inlined script, which is the copy
 * `htmlToDom` parses, and once in the hidden `#raw` container. The container is
 * kept deliberately — it is the only way to read the `data-matti-docs*`
 * annotations of a rendered document in devtools or in a diff, and the tests
 * assert the pipeline's front half against it. Its cost is that the document
 * carries the markup twice; removing that duplication means teaching
 * `htmlToScript` to read the markup out of `#raw` instead of embedding a second
 * copy of it.
 *
 * The copy also repeats every `id` a `Bookmark` declared, so `#raw` has to stay
 * *after* `#rendered`: pages are rendered in the light DOM and an anchor is
 * resolved to the first element in tree order carrying the id, which has to be
 * the rendered one for an internal link to land on the right page.
 */
export const reactToHtmlDocument = async (
  DocumentRoot: DocumentRootComponent,
  { fonts, publicDirectory }: ReactToHtmlDocumentOptions = {},
) => {
  const html = reactToHtml(DocumentRoot, 'pdf');
  const script = htmlToScript(html, {
    pageClassName: 'page',
    targetQuery: '#rendered',
    fonts: await resolveDocumentFonts(html, { fonts, publicDirectory }),
  });
  return `
<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    .page {
      position: relative;
      margin-left: auto;
      margin-right: auto;
      box-shadow: rgba(0, 0, 0, 0.24) 0px 3px 8px;
      margin-bottom: 2rem;
    }
    /* Chrome's default 8px body margin would shift printed pages off the sheet. */
    @media print {
      html, body {
        margin: 0;
        padding: 0;
      }
    }
  </style>
</head>
<body>
<div id="rendered"></div>
<div id="raw" style="display: none;">${html}</div>
<script>
${script}
</script>
</body>
</html>
  `;
};
