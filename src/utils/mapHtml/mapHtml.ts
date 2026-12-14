import { fromHtmlIsomorphic } from 'hast-util-from-html-isomorphic';
import { pick } from 'lodash';
import type { TagName } from '../../entities';

type Context = Record<string | number | symbol, unknown>;

export type MapElement = {
  type: 'element';
  tagName: TagName;
  properties: Record<string, string>;
  children?: Array<MapElement | MapText>;
};

export type MapText = {
  type: 'text';
  value: string;
};

export type MapHtmlElementBeforeChildren<TContext extends Context> = {
  htmlElement: MapElement;
  parentContext: undefined | TContext;
};

export type MapTextBeforeChildren<TContext extends Context> = {
  text: string;
  parentContext: TContext;
};

export type MapHtmlElementAfterChildren<
  TContext extends Context,
  TMappedNode,
> = {
  childContext: TContext;
  parentContext: undefined | TContext;
  children: Array<TMappedNode>;
};

type Options<TContext extends Context, TMappedNode> = {
  onElementBeforeChildren: (
    data: MapHtmlElementBeforeChildren<TContext>,
  ) => TContext;

  onText: (
    data: MapTextBeforeChildren<TContext>,
  ) => TMappedNode | ReadonlyArray<TMappedNode>;

  onElementAfterChildren: (
    data: MapHtmlElementAfterChildren<TContext, TMappedNode>,
  ) => TMappedNode | ReadonlyArray<TMappedNode>;
};

/** A node of the tree `fromHtmlIsomorphic` parses. */
type HastNode = ReturnType<typeof fromHtmlIsomorphic>['children'][number];

const mapHast = <TMappedNode>(
  nodes: ReadonlyArray<HastNode>,
  parentContext: unknown,
  options: Options<any, any>,
): TMappedNode[] => {
  // TODO: Constructor root from return instead of just returning flattened
  // array.

  return nodes.flatMap((node) => {
    if (node.type === 'text') {
      const mappedText = options.onText({
        text: node.value,
        parentContext,
      });

      if (!mappedText) {
        return [];
      }

      return mappedText;
    }
    if (node.type === 'element') {
      const childContext = options.onElementBeforeChildren({
        htmlElement: pick(node, [
          'type',
          'properties',
          'tagName',
        ]) as MapElement,
        parentContext,
      });

      const children = mapHast(node.children, childContext, options).flat();

      const mappedElement = options.onElementAfterChildren({
        parentContext,
        childContext,
        children,
      });

      return mappedElement;
    }
    return [];
  });
};

export const mapHtml = <TContext extends Context, TNode>(
  html: string,
  options: Options<TContext, TNode>,
): TNode[] => {
  const hast = fromHtmlIsomorphic(html, { fragment: true });
  return mapHast<TNode>(hast.children, undefined, options);
};
