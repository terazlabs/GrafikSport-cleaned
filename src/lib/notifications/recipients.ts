/**
 * The distinct person ids across the lists, in the order each first appears.
 * Empty lists add nothing.
 */
export function uniqueRecipients(...lists: readonly (readonly string[])[]): string[] {
  return [...new Set(lists.flat())];
}
