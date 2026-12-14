import ColorJs from 'colorjs.io';
import type { Color } from '../../entities';

// TODO: Use lighter submodule of ColorJS.

export const toDocxColor = (
  color: Color | undefined | 'currentColor',
): undefined | string => {
  if (!color || color === 'currentColor') {
    return undefined;
  }
  const hex = new ColorJs(color)
    .to('srgb')
    .display({ format: 'hex', collapse: false });
  if (hex.startsWith('#')) {
    const hexBase = hex.slice(1);
    if (hexBase.length === 6) {
      return hexBase;
    }
    if (hexBase.length === 8) {
      console.warn(`Transparency value ignored for color ${color}`);
      return hexBase.slice(0, 6);
    }
  }
  throw new TypeError(`Invalid color ${color}`);
};
