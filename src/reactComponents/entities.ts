import { createContext, type CSSProperties, type ReactNode } from 'react';
import type { Except } from 'type-fest';
import type {
  DocumentConfig,
  StackConfig,
  TableAlign,
  TypographyOptions,
  VariantName,
  Variants,
  DocumentType,
  PrefixesConfig,
} from '../entities';

export type ExtendableProps = {
  className?: string;
  style?: CSSProperties;
};

/** The class, style, typography and variant a styled component accepts. */
export type PresentationProps = ExtendableProps &
  TypographyOptions & {
    variant?: VariantName;
  };

/** The two sides of a `Split` or a `TabSplit`, each with its own class and style. */
export type SplitSideProps = {
  left: ReactNode;
  classNameLeft?: string;
  styleLeft?: CSSProperties;
  right: ReactNode;
  classNameRight?: string;
  styleRight?: CSSProperties;
};

/**
 * The CSS `margin-left`/`margin-right` pair that puts a block narrower than its
 * container on one side of it. `align` has to reach both targets as the same
 * idea: Word aligns a table through `w:jc` on the table itself, and a picture
 * through the paragraph that holds it rather than through the picture.
 */
export const ALIGN_MARGINS = {
  left: { marginLeft: 0, marginRight: 'auto' },
  center: { marginLeft: 'auto', marginRight: 'auto' },
  right: { marginLeft: 'auto', marginRight: 0 },
} as const satisfies Record<TableAlign, Record<string, string | number>>;

export type ReactContentContextValue<T extends Variants = Variants> = {
  variants: T;
  prefixes: PrefixesConfig;
};

export const ReactContentContext = createContext<
  undefined | ReactContentContextValue
>(undefined);

export type ReactEnvironmentContextValue = {
  documentType: DocumentType;
  isPreview?: boolean;
};

export const ReactEnvironmentContext = createContext<
  undefined | ReactEnvironmentContextValue
>(undefined);

export type ReactDocumentContextValue = Except<
  DocumentConfig,
  'variants' | 'prefixes'
>;

export const ReactDocumentContext = createContext<
  undefined | ReactDocumentContextValue
>(undefined);

export const ReactStackContext = createContext<undefined | StackConfig>(
  undefined,
);
