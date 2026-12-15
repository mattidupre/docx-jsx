import { useEnvironment } from './useEnvironment';
import { InternalElement } from './InternalElement';

type PageCounterProps = {
  elementType: 'pagenumber' | 'pagecount';
  /** The component's name, for the warning on the web target. */
  name: string;
};

/** The page number or page count, which only a paginated target can fill in. */
export function PageCounter({ elementType, name }: PageCounterProps) {
  if (useEnvironment({ disableAssert: true }).documentType === 'web') {
    console.warn(`${name} will be ignored in web output.`);
  }

  return (
    <InternalElement
      tagName="span"
      elementType={elementType}
      elementOptions={{}}
    />
  );
}
