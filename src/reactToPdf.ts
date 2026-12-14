import { type HtmlToPdfOptions, htmlToPdf } from './parsers/pdf';
import { reactToHtml, type DocumentRootComponent } from './lib/reactToHtml';

export type ReactToPdfOptions = HtmlToPdfOptions;

export const reactToPdf = async (
  DocumentRoot: DocumentRootComponent,
  options: ReactToPdfOptions,
) => {
  let html: string;
  try {
    html = reactToHtml(DocumentRoot, 'pdf');
  } catch (error) {
    if (options.closeBrowser) {
      try {
        await options.browser.close();
      } catch (closeError) {
        console.error('Cannot close browser', closeError);
      }
    }
    return { error };
  }
  return htmlToPdf(html, options);
};
