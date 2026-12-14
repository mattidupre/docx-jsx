import { InternalElement } from './InternalElement';
import type { PresentationProps, SplitSideProps } from './entities';
import { Typography } from './Typography';

export type SplitProps = PresentationProps &
  SplitSideProps & {
    as?: 'div';
  };

export function Split({
  as = 'div',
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
}: SplitProps) {
  return (
    <InternalElement
      tagName={as}
      elementType="split"
      variant={variant}
      className={className}
      style={{
        width: '100%',
        display: 'flex',
        columnGap: '0.0625rem',
        justifyContent: 'space-between',
        ...style,
      }}
      typography={contentOptions}
    >
      <Typography as="div" className={classNameLeft} style={styleLeft}>
        {left}
      </Typography>
      <Typography
        as="div"
        className={classNameRight}
        style={styleRight}
        textAlign="right"
      >
        {right}
      </Typography>
    </InternalElement>
  );
}
