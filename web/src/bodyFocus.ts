/**
 * Going from a card's title to its body, as Enter in the title does. The editor of the body is loaded apart, and the
 * first time it may not be there yet: then it takes the cursor as soon as it is.
 */
let isWanted = false;
export const focusBody = (within: HTMLElement | null) => {
  const body = within?.querySelector<HTMLElement>('.tiptap');
  isWanted = !body;
  body?.focus();
};
/** Whether the body editor, just come, should take the cursor. Once. */
export const takeBodyFocus = () => {
  const was = isWanted;
  isWanted = false;
  return was;
};
