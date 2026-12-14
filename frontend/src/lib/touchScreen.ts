/**
 * A phone or a tablet: its main pointer is a finger, and a focused field brings up the on-screen
 * keyboard. Without `matchMedia` (tests) it counts as a computer.
 */
export function isTouchScreen(): boolean {
  return Boolean(window.matchMedia?.("(pointer: coarse)").matches);
}
