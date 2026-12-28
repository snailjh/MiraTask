/** The address of a card beside a board, on which it may be a guest. */
export const cardPath = (boardId: number, number: number, fromId: number = boardId) =>
  `/b/${boardId}/${fromId === boardId ? '' : `${fromId}-`}${number}`;
