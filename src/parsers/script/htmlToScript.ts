import type { FragmentationLayout } from '../../fragmenter/model';
import type { DocumentDom, HtmlToDomOptions } from '../dom';
import htmlToDomCodeCjs from '../dom?source';

export type HtmlToScriptOptions = Omit<
  HtmlToDomOptions,
  'onDocument' | 'onLayout' | 'documentStyles'
> & {
  targetQuery?: string;
  functionName?: string;
};

/**
 * What Node reads of the script's result. The script resolves to the
 * document's options, as `htmlToDom` hands them to `onDocument`, with the
 * layout of its pages; its DOM nodes do not survive the way out of the page.
 */
export type ScriptResult = Pick<DocumentDom, 'size'> & {
  layout: FragmentationLayout;
};

/**
 * Serializes a value as a JavaScript literal. `<` is escaped so that the
 * generated script stays safe to embed inside an HTML `<script>` element (see
 * reactToHtmlDocument).
 */
const toScriptLiteral = (value: unknown) =>
  JSON.stringify(value).replace(/</g, '\\u003c');

export const htmlToScript = (
  html: string,
  { targetQuery = 'body', functionName, ...options }: HtmlToScriptOptions = {},
) => {
  const script = `
    {
      const rootElement = document.querySelector(${toScriptLiteral(
        targetQuery,
      )});
      const html = ${toScriptLiteral(html)};
      const options = ${toScriptLiteral(options)};
      let result;
      let layout;
      options.onDocument = (documentObject) => {
        result = documentObject;
      };
      options.onLayout = (value) => {
        layout = value;
      };
      const exports = {};
      {
        ${htmlToDomCodeCjs};
      }
      return exports.htmlToDom(html, options).then((element) => {
        rootElement.appendChild(element);
        return Object.assign({}, result, { layout });
      });
    }
  `;
  return functionName ? `${functionName}() ${script};` : `(() => ${script})();`;
};
