// Drawing a list from its markup, only when that has changed and never under a
// drag: redrawing swallows a click that is half way through, drops the focus,
// and leaves a drag holding a row that is no longer on the page.
const Drawn = new WeakMap<Element, string>();

/**
 * Put Html in Container. Force draws it even when it is what was last drawn
 * (a drag moved the rows, and that was not kept). Returns whether it drew.
 */
export function DrawList(Container: Element | null, Html: string, Force = false): boolean {
  if (!Container || Container.querySelector('.dragging')) return false;
  if (!Force && Drawn.get(Container) === Html) return false;
  Drawn.set(Container, Html);
  Container.innerHTML = Html;
  return true;
}
