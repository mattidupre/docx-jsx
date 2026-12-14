import { useEffect } from 'react';
import { createDocumentStyles } from '../parsers/dom/documentStyles';

export const useInjectStyleSheets = (styleSheets: ReadonlyArray<string>) => {
  useEffect(() => {
    if (styleSheets.length === 0) {
      return;
    }
    const styles = createDocumentStyles(document);
    for (const css of styleSheets) {
      styles.adopt(css);
    }
    return () => styles.dispose();
  }, [styleSheets]);
};
