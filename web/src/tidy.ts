/**
 * Sent with a card's id by the button on the strip, to tidy that card's body; with a record too, to write the body
 * from it instead, as the page of what came of a board. Apart from the editor, so that asking needs no editor loaded.
 */
export const TIDY_EVENT = 'mira:tidy-body';
export type Tidy = { cardId: number; record?: string };
/** Asked for while the body was not shown: it is tidied once its editor opens. */
let pendingTidy: Tidy | null = null;
export const tidyBody = (cardId: number, record?: string) => {
  const isTaken = !dispatchEvent(new CustomEvent<Tidy>(TIDY_EVENT, { detail: { cardId, record }, cancelable: true }));
  pendingTidy = isTaken ? null : { cardId, record };
};
/** What was asked for this card while its body was not shown, once. */
export const takePendingTidy = (cardId: number | undefined) => {
  if (!pendingTidy || pendingTidy.cardId !== cardId) return null;
  const was = pendingTidy;
  pendingTidy = null;
  return was;
};
