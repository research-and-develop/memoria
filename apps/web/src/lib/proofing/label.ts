/**
 * The visitor's label everywhere in the studio (plan p07 D7.23: the Proofing card, the emails' body,
 * Phase 8): the name, else the email, else *Guest N*. Pure and import-free (emails and the edge may use it).
 */
export function visitorLabel(visitor: { name: string | null; email: string | null; guestNo: number | null }): string {
  return visitor.name ?? visitor.email ?? `Guest ${visitor.guestNo ?? 1}`;
}
