export interface Neighbors {
  afterId?: number | null;
  beforeId?: number | null;
}

/**
 * Places `id` next to a neighbor instead of at a numeric index, so a drop stays
 * correct when a filter hides cards or someone else has just changed the column.
 */
export function placeNextTo(ids: number[], id: number, { afterId, beforeId }: Neighbors): number[] {
  const rest = ids.filter((x) => x !== id);
  const after = afterId == null ? -1 : rest.indexOf(afterId);
  const before = beforeId == null ? -1 : rest.indexOf(beforeId);
  const at = after >= 0 ? after + 1 : before >= 0 ? before : rest.length;
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}
