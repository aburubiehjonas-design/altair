import type { listMembers } from "@/lib/services/account/members";

export type Member = Awaited<ReturnType<typeof listMembers>>[number];

/** Bouton discret des cartes d'accès. */
export const small =
  "inline-flex h-10 items-center justify-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50";
