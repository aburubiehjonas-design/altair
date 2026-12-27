import { pluriel } from "@/lib/format/pluriel";

/** Ce qu'un fournisseur a encore en cours au moment de l'archiver. */
export type SupplierUsage = {
  /** Commandes envoyées, pas encore reçues. */
  pending: number;
  /** Bons en brouillon : ils ne pourront plus partir. */
  drafts: number;
  /** Commandes récurrentes actives : elles ne seront plus préparées. */
  recurring: number;
  /** Produits actifs que seul ce fournisseur propose. */
  onlyHere: number;
};

/** Question avant d'archiver un fournisseur encore utilisé (audit de l'appli Commande, tour 48) ; `null` si rien n'est en cours. */
export function supplierArchiveWarning(name: string, u: SupplierUsage): string | null {
  const facts = [
    u.pending &&
      `${pluriel(u.pending, "commande attendue", "commandes attendues")} (${u.pending > 1 ? "elles pourront" : "elle pourra"} encore être ${u.pending > 1 ? "reçues" : "reçue"})`,
    u.drafts && `${pluriel(u.drafts, "brouillon")} qui ne ${u.drafts > 1 ? "pourront" : "pourra"} plus partir`,
    u.recurring &&
      `${pluriel(u.recurring, "commande récurrente", "commandes récurrentes")} qui ne ${u.recurring > 1 ? "seront" : "sera"} plus ${u.recurring > 1 ? "préparées" : "préparée"}`,
    u.onlyHere && `${pluriel(u.onlyHere, "produit")} que lui seul propose et que vous ne pourrez plus commander`,
  ].filter(Boolean);
  if (!facts.length) return null;
  const list = facts.length > 1 ? `${facts.slice(0, -1).join(", ")} et ${facts.at(-1)}` : facts[0];
  return `Archiver « ${name} » ? Il a encore ${list}. Vous pourrez le réactiver à tout moment.`;
}

/** Commandes en cours qui contiennent un produit qu'on archive ou supprime ; `null` si aucune. */
export function itemOrdersText({ pending, drafts }: { pending: number; drafts: number }): string | null {
  const facts = [
    pending && pluriel(pending, "commande attendue", "commandes attendues"),
    drafts && `${pluriel(drafts, "brouillon")} (${drafts > 1 ? "ils partiront" : "il partira"} sans lui)`,
  ].filter(Boolean);
  return facts.length ? `Il est encore sur ${facts.join(" et ")}.` : null;
}
