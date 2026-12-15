/** Get an element's size including scrollbars and margins */
export const getElementOuterSize = (element: HTMLElement) => {
  if (!element.isConnected) {
    return;
  }
  const { offsetWidth, offsetHeight } = element;
  const { marginTop, marginRight, marginBottom, marginLeft } =
    window.getComputedStyle(element);
  return {
    width:
      offsetWidth +
      Number.parseFloat(marginLeft) +
      Number.parseFloat(marginRight),
    height:
      offsetHeight +
      Number.parseFloat(marginTop) +
      Number.parseFloat(marginBottom),
  };
};

/** Get an element's inner size excluding padding. */
export const getElementInnerSize = (element: HTMLElement) => {
  if (!element.isConnected) {
    return
  }
  const { clientWidth, clientHeight } = element;
  const { paddingTop, paddingRight, paddingLeft, paddingBottom } =
    window.getComputedStyle(element);
  return {
    width:
      clientWidth -
      Number.parseFloat(paddingLeft) -
      Number.parseFloat(paddingRight),
    height:
      clientHeight -
      Number.parseFloat(paddingTop) -
      Number.parseFloat(paddingBottom),
  };
};
