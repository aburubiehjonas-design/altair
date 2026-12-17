/**
 * Flux entre sociétés liées (v0.161) : règles pures, sans base de données.
 * Montants en chaînes décimales, calculs en Decimal (src/lib/finance), jamais en flottant.
 *
 * Élimination des opérations internes : indicative, pour préparer un échange avec l'expert-comptable. ALTAIR ne produit
 * pas de comptes consolidés ; tout chiffre affiché ici est « à valider par l'expert-comptable ».
 */
import { Money } from "@/lib/finance";

/** Nature comptable d'un flux : résultat (charge chez la payeuse, produit chez la bénéficiaire), dividende, prêt, compte courant. */
export type FlowNature = "resultat" | "dividende" | "pret" | "compte_courant" | "autre";

export const FLOW_KINDS = [
  { code: "refacturation", label: "Refacturation de frais (personnel, achats…)", nature: "resultat", sign: 1 },
  { code: "management_fees", label: "Prestations de direction (management fees)", nature: "resultat", sign: 1 },
  { code: "loyer", label: "Loyer (bail entre sociétés)", nature: "resultat", sign: 1 },
  { code: "vente", label: "Vente de marchandises ou de repas", nature: "resultat", sign: 1 },
  { code: "interets", label: "Intérêts d'un prêt ou d'un compte courant", nature: "resultat", sign: 1 },
  { code: "dividendes", label: "Dividendes versés", nature: "dividende", sign: 1 },
  { code: "pret", label: "Prêt accordé (versement du prêteur)", nature: "pret", sign: 1 },
  { code: "remboursement_pret", label: "Remboursement de prêt (à l'ordre du prêteur)", nature: "pret", sign: -1 },
  { code: "apport_compte_courant", label: "Apport en compte courant d'associé", nature: "compte_courant", sign: 1 },
  {
    code: "remboursement_compte_courant",
    label: "Remboursement de compte courant",
    nature: "compte_courant",
    sign: -1,
  },
  { code: "autre", label: "Autre flux", nature: "autre", sign: 1 },
] as const;
export type FlowKind = (typeof FLOW_KINDS)[number]["code"];
export const isFlowKind = (v: unknown): v is FlowKind => FLOW_KINDS.some((k) => k.code === v);
export const flowKindLabel = (c: string) => FLOW_KINDS.find((k) => k.code === c)?.label ?? c;

export const ELIMINATION_NOTE =
  "Élimination indicative des opérations internes au groupe, à valider par l'expert-comptable : ALTAIR ne produit pas de comptes consolidés.";

export interface FlowForCalc {
  kind: string;
  payerCompanyId: string;
  payeeCompanyId: string;
  amountHt: string;
  flowDate: string;
}

/**
 * Montants à éliminer sur une période :
 * - « resultat » : la charge de la payeuse et le produit de la bénéficiaire s'annulent (effet nul sur le résultat d'ensemble,
 *   mais chiffre d'affaires et charges cumulés sont gonflés d'autant) ;
 * - « dividende » : le produit financier de la bénéficiaire est éliminé (effet : − montant sur la somme des résultats) ;
 * - prêts et comptes courants : bilan seulement (voir `internalBalances`).
 */
export function eliminations(flows: readonly FlowForCalc[]) {
  const byKind = new Map<string, Money>();
  for (const f of flows) byKind.set(f.kind, (byKind.get(f.kind) ?? Money.zero()).add(Money.of(f.amountHt)));
  const sumNature = (n: FlowNature) =>
    Money.sum(FLOW_KINDS.filter((k) => k.nature === n).map((k) => byKind.get(k.code) ?? Money.zero()));
  const resultat = sumNature("resultat"),
    dividende = sumNature("dividende");
  return {
    byKind: FLOW_KINDS.filter((k) => byKind.has(k.code)).map((k) => ({
      kind: k.code,
      label: k.label,
      nature: k.nature,
      amount: byKind.get(k.code)!.toFixed(),
    })),
    /** Chiffre d'affaires et charges internes à retirer chacun (s'annulent). */
    internalRevenueAndCharges: resultat.toFixed(),
    /** Dividendes internes : à retirer des produits ; effet sur la somme des résultats. */
    internalDividends: dividende.toFixed(),
    resultImpact: dividende.negate().toFixed(),
    count: flows.length,
  };
}

/**
 * Encours entre sociétés à une date : prêts et comptes courants (versements − remboursements), par couple créancier → débiteur.
 * Un remboursement est payé par le débiteur au créancier : il réduit l'encours du couple inverse. Seuls les encours non nuls sont rendus.
 */
export function internalBalances(flows: readonly FlowForCalc[], at: string) {
  const bal = new Map<string, Money>();
  for (const f of flows) {
    if (f.flowDate > at) continue;
    const k = FLOW_KINDS.find((x) => x.code === f.kind);
    if (!k || (k.nature !== "pret" && k.nature !== "compte_courant")) continue;
    // Versement : créancier = payeuse. Remboursement : créancier = bénéficiaire (celle qui reçoit le remboursement).
    const [creditor, debtor] = k.sign > 0 ? [f.payerCompanyId, f.payeeCompanyId] : [f.payeeCompanyId, f.payerCompanyId];
    const key = `${k.nature}|${creditor}|${debtor}`;
    const amt = Money.of(f.amountHt);
    bal.set(key, (bal.get(key) ?? Money.zero()).add(k.sign > 0 ? amt : amt.negate()));
  }
  return [...bal]
    .filter(([, v]) => !v.isZero())
    .map(([key, v]) => {
      const [nature, creditorId, debtorId] = key.split("|") as ["pret" | "compte_courant", string, string];
      return { nature, creditorId, debtorId, amount: v.toFixed(), negative: v.isNegative() };
    });
}

/** Formes juridiques et mots vides retirés avant de comparer un nom de fournisseur ou un libellé bancaire à une société du groupe. */
const LEGAL_WORDS = new Set([
  "sas",
  "sasu",
  "sarl",
  "eurl",
  "sa",
  "sci",
  "snc",
  "sca",
  "selarl",
  "societe",
  "ste",
  "et",
  "de",
  "du",
  "des",
  "la",
  "le",
  "les",
  "l",
  "d",
]);

export function normalizeName(v: string): string {
  return v
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w && !LEGAL_WORDS.has(w))
    .join(" ");
}

export interface CompanyRef {
  id: string;
  legalName: string;
  siren: string | null;
  vatNumber: string | null;
}

/**
 * Société du groupe désignée par un tiers (fournisseur : nom, SIRET, n° de TVA ; opération bancaire : libellé).
 * SIREN ou TVA identiques : certain. Sinon nom normalisé identique, ou contenu dans le libellé (nom d'au moins 5 caractères).
 */
export function matchCompany(
  third: { name: string; siret?: string | null; vatNumber?: string | null },
  companies: readonly CompanyRef[],
  excludeId: string | null = null,
): CompanyRef | null {
  const pool = companies.filter((c) => c.id !== excludeId);
  const siren = third.siret?.replace(/\s/g, "").slice(0, 9);
  if (siren && /^\d{9}$/.test(siren)) {
    const c = pool.find((x) => x.siren === siren);
    if (c) return c;
  }
  const vat = third.vatNumber?.replace(/\s/g, "").toUpperCase();
  if (vat) {
    const c = pool.find((x) => x.vatNumber?.replace(/\s/g, "").toUpperCase() === vat);
    if (c) return c;
  }
  const n = ` ${normalizeName(third.name)} `;
  if (n.trim().length === 0) return null;
  const hits = pool.filter((c) => {
    const cn = normalizeName(c.legalName);
    return cn.length > 0 && (n.trim() === cn || (cn.length >= 5 && n.includes(` ${cn} `)));
  });
  return hits.length === 1 ? hits[0]! : null; // deux sociétés possibles : on ne devine pas
}

/** Total des montants (Decimal), pour les totaux d'écran. */
export const totalOf = (flows: readonly { amountHt: string }[]) =>
  Money.sum(flows.map((f) => Money.of(f.amountHt))).toFixed();
