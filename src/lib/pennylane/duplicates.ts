/** Factures fournisseurs reçues deux fois : une seule règle pour Factures, À payer, la trésorerie et le résultat (C19-116). */
import { labelSimilarity, normalizeLabel } from "@/lib/finance";

export interface NumberedInvoice {
  id: string;
  establishmentId: string;
  number: string | null;
  supplier: string | null;
  date: string | null;
  /** Déjà payée dans Pennylane : c'est elle l'originale d'un doublon, même plus récente (C19-091). */
  paid?: boolean;
}

export const numberKey = (s: string | null) => normalizeLabel(s ?? "").replace(/ /g, "");
const sameSupplier = (a: string | null, b: string | null) =>
  !!a && !!b && (numberKey(a) === numberKey(b) || labelSimilarity(a, b) >= 0.8);

/** Un même numéro au-delà de cette distance est une numérotation qui recommence (chaque année), pas un doublon. */
export const DUPLICATE_DAYS = 300;
const tooFar = (a: NumberedInvoice, b: NumberedInvoice) =>
  !!a.date && !!b.date && Math.abs(Date.parse(a.date) - Date.parse(b.date)) > DUPLICATE_DAYS * 86_400_000;

/** Doublons possibles : pour chaque facture signalée, l'id de l'originale (celle déjà payée, sinon la plus ancienne). Pure. */
export function findDuplicates(invoices: readonly NumberedInvoice[]): Map<string, string> {
  const out = new Map<string, string>();
  const sorted = [...invoices].sort(
    (a, b) =>
      Number(b.paid ?? false) - Number(a.paid ?? false) ||
      (a.date ?? "").localeCompare(b.date ?? "") ||
      a.id.localeCompare(b.id),
  );
  // Audit Finance F-05 : seul le même numéro fait un doublon. Un même montant revient chaque jour chez le boulanger ou pour
  // un abonnement : il ne bloque jamais une facture. Regroupées par numéro : la ressemblance des noms de fournisseur, lente,
  // n'est calculée qu'entre factures de même numéro. Un numéro sans lettre ni chiffre (« - ») n'est pas un numéro.
  const originals = new Map<string, NumberedInvoice[]>();
  for (const b of sorted) {
    const number = numberKey(b.number);
    if (!number) continue;
    const id = `${b.establishmentId}|${number}`;
    const same = originals.get(id) ?? [];
    // « À payer » compare toutes les factures ouvertes, parfois sur deux ans : la distance se vérifie ici aussi (C19-113).
    const first = same.find((a) => !tooFar(a, b) && sameSupplier(a.supplier, b.supplier));
    if (first) out.set(b.id, first.id);
    else originals.set(id, [...same, b]);
  }
  return out;
}
