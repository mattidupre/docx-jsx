import type { ReactNode } from 'react';
import type { TagName } from '../entities';
import { InternalElement } from './InternalElement';
import type { PresentationProps } from './entities';

export type TypographyProps = PresentationProps & {
  as?: TagName;
  children?: ReactNode;
};

export function Typography({
  as = 'span',
  variant,
  className,
  style,
  children,
  ...contentOptions
}: TypographyProps) {
  return (
    <InternalElement
      tagName={as}
      elementType="htmltag"
      variant={variant}
      className={className}
      style={style}
      elementOptions={{}}
      typography={contentOptions}
    >
      {children}
    </InternalElement>
  );
}
