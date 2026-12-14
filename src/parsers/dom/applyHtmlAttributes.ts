import type { HtmlAttributes } from '../../entities';

export const applyHtmlAttributes = (
  element: SVGElement | HTMLElement,
  attributes: HtmlAttributes,
) => {
  for (const [attributeName, attributeValue] of Object.entries(attributes)) {
    element.setAttribute(attributeName, attributeValue);
  }
};
