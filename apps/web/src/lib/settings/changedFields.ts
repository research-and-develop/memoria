/**
 * The top-level fields of a settings object that a save changes (plan p04 D4.12: audited by field
 * name, never by value). Nested values (a size, a logo) compare by their JSON. Pure.
 */
export function changedFields<T extends object>(before: T, after: T): string[] {
  const a = before as Record<string, unknown>;
  const b = after as Record<string, unknown>;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((field) => JSON.stringify(a[field]) !== JSON.stringify(b[field])).sort();
}
