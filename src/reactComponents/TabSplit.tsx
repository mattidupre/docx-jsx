import { InternalElement } from './InternalElement';
import type { PresentationProps, SplitSideProps } from './entities';
import { Typography } from './Typography';
import { useEnvironment } from './useEnvironment';

export type TabSplitProps = PresentationProps &
  SplitSideProps & {
    as?: 'p' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
  };

export function TabSplit({
  as = 'p',
  variant,
  className,
  style,
  left,
  classNameLeft,
  styleLeft,
  right,
  classNameRight,
  styleRight,
  ...contentOptions
}: TabSplitProps) {
  const { documentType } = useEnvironment({ disableAssert: true });
  const sep = documentType === 'docx' && (
    <InternalElement
      tagName="span"
      elementType="positionalTab"
      elementOptions={{ alignment: 'right' }}
    />
  );
  return (
    <InternalElement
      tagName={as}
      elementType="htmltag"
      variant={variant}
      className={className}
      style={{
        width: '100%',
        display: 'flex',
        columnGap: '0.0625rem',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        ...style,
      }}
      typography={contentOptions}
    >
      <Typography as="span" className={classNameLeft} style={styleLeft}>
        {left}
      </Typography>
      {sep}
      <Typography
        as="span"
        className={classNameRight}
        style={styleRight}
        textAlign="right"
      >
        {right}
      </Typography>
    </InternalElement>
  );
}
