/** Écarts de stock : dates, quantités et montants, avec « Donnée manquante » quand rien n'est connu (voir `page.tsx`). */
import { unitCount } from "@/lib/format/quantite";
import { formatEUR, type D, type Money } from "@/lib/finance";
import { theoreticalGap } from "@/lib/services/purchasing/theoretical-stock";

export type Ecarts = Awaited<ReturnType<typeof theoreticalGap>>;
export const day = (d: string) => d.split("-").reverse().join("/");
export const missing = <span className="text-xs text-muted">Donnée manquante</span>;
export const q = (d: D | null, unit: string) => (d === null ? missing : unitCount(d, unit));
export const eur = (m: Money | null) => (m === null ? missing : formatEUR(m));
/**
 * Lignes par page (audit Achats du 21/12/2026, ACH100-02) : 900 produits faisaient une page de 2,8 Mo et bloquaient un
 * téléphone lent 0,7 s. Les plus gros écarts restent en tête (tri par écart valorisé) ; « Tout afficher » garde la liste entière.
 */
export const GAP_PAGE = 30;
