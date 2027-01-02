/**
 * Catégories Pennylane → postes ALTAIR (v0.139, docs/regles/FINANCIAL_RULES.md §22, FIN-PENNY-001 à 003). Fonctions pures.
 *
 * Documentation lue le 01/12/2026 (pennylane.readme.io, API v2) :
 * - GET /supplier_invoices/{id}/categories et GET /transactions/{id}/categories → `items` : `id`, `label`, `weight`
 *   (chaîne décimale, part de la pièce), `category_group` {`id`}, `analytical_code`, `ledger_account` ;
 * - les transactions de GET /transactions embarquent `categories` (mêmes champs sans `ledger_account`) ; les factures
 *   fournisseurs ne donnent qu'une URL (`categories.url`), d'où une lecture par facture.
 * Aucun appel réel n'a encore été fait (jeton du restaurant pilote à venir) : lecture tolérante, pièce brute conservée.
 */
import { groupBy, memoize } from "@/lib/cache/memo";
import { D, Money, allocate, EXPENSE_CATEGORIES, type ExpenseCategory } from "@/lib/finance";

export interface PennylaneCategoryLink {
  id: string;
  label: string;
  weight: string | null;
  groupId: string | null;
}

/** Cible d'une catégorie Pennylane : un poste de charges ALTAIR, ou « ignorer » (encaissement, TVA, virement interne…). */
export type CategoryTarget = ExpenseCategory | "ignore";
export const CATEGORY_TARGETS: { code: CategoryTarget; label: string }[] = [
  ...EXPENSE_CATEGORIES.map((c) => ({ code: c.code as CategoryTarget, label: c.label })),
  { code: "ignore", label: "Ne pas compter dans le résultat (encaissement, TVA, virement interne, emprunt…)" },
];
export const isCategoryTarget = (v: unknown): v is CategoryTarget => CATEGORY_TARGETS.some((t) => t.code === v);

const text = (v: unknown, max = 200) =>
  typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, max) || null : null;

/** Lecture tolérante d'une liste de catégories (items d'un endpoint ou tableau embarqué). */
export function parseCategoryLinks(items: unknown): PennylaneCategoryLink[] {
  if (!Array.isArray(items)) return [];
  const out: PennylaneCategoryLink[] = [];
  for (const o of items) {
    if (!o || typeof o !== "object") continue;
    const r = o as Record<string, unknown>;
    const id = text(r.id, 60);
    const label = text(r.label ?? r.name);
    if (!id || !label) continue;
    let weight = text(r.weight, 30);
    if (weight !== null) {
      try {
        const w = new D(weight.replace(",", "."));
        weight = w.isNegative() ? null : w.toString();
      } catch {
        weight = null;
      }
    }
    const g = r.category_group as Record<string, unknown> | undefined;
    out.push({ id, label, weight, groupId: g && typeof g === "object" ? text(g.id, 60) : null });
  }
  return out;
}

/** Catégories embarquées dans une transaction (GET /transactions) ; null si absentes. */
export function embeddedCategories(raw: Record<string, unknown>): PennylaneCategoryLink[] | null {
  return Array.isArray(raw.categories) ? parseCategoryLinks(raw.categories) : null;
}

/** Clé de rapprochement d'un libellé : minuscules, sans accents ni ponctuation. */
export function categoryKey(label: string): string {
  return label
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** « Non catégorisé » ou équivalent : jamais rangé automatiquement, toujours signalé. */
export function isUncategorized(label: string): boolean {
  return /^(non categorise|a categoriser|sans categorie|uncategori[sz]ed|divers a classer|attente)/.test(
    categoryKey(label),
  );
}

/** Règles de correspondance par nom (premier motif trouvé), à partir des catégories courantes en restauration. */
const RULES: { re: RegExp; target: CategoryTarget }[] = [
  // C19-093 : singulier et pluriel. « Achats alimentaires et boissons » : les deux ensemble, côté nourriture.
  { re: /\b(aliment\w*|nourriture)\b.*\bboissons?\b|\bboissons?\b.*\b(aliment\w*|nourriture)\b/, target: "food" },
  // C12-409 : noms que leur mot principal rangeait ailleurs. « Cotisation UMIH » était un salaire, « Jus de fruits » un aliment.
  { re: /\bcotisations? (syndicales?|professionnelles?|umih|gni|cci)\b|\bumih\b/, target: "fees" },
  { re: /\b(sacem|spre)\b/, target: "other" },
  { re: /\bhuiles? (alimentaires? )?usagees?\b/, target: "cleaning_maintenance" },
  {
    re: /\bjus (de|d) (fruits?|orange|pomme|raisin)\b|^jus$|^thes?$|^eaux$|\bthes et\b|\binfusions?\b/,
    target: "beverage",
  },
  {
    re: /\bfrais (de )?(cartes? bancaires?|cartes?|cb)\b|\binterets? debiteurs?\b/,
    target: "bank_fees",
  },
  {
    re: /\b(boissons?|beverages?|vins?|bieres?|champagnes?|alcools?|spiritueux|caves?|softs?|sodas?|sirops?|cafes?|thes|eaux? minerales?)\b/,
    target: "beverage",
  },
  {
    re: /\b(food|aliment|alimentaire|nourriture|matiere premiere|matieres premieres|marchandise|marchandises|viande|poisson|legume|fruits?|epicerie|cremerie|boucherie|boulangerie|patisserie|primeur|surgele|fromage|volaille|pains?\b|produits? laitiers?|laitages?|o?eufs?\b|ufs\b|glaces?\b|sorbets?|charcuterie|crustaces|coquillages|huiles?\b|vinaigres?|condiments?|epices?\b|farines?\b|traiteur)/,
    target: "food",
  },
  { re: /\bcotisations? (bancaires?|cartes?)\b/, target: "bank_fees" },
  {
    re: /\b(rh|salaire|salaires|paie|personnel|urssaf|cotisation|cotisations|charges sociales|interims?|mutuelles?|prevoyance|retraite|medecine du travail|extras?|formations?|recrutements?|stagiaires?|indemnites? de stage)\b/,
    target: "payroll",
  },
  // Un crédit-bail finance du matériel, pas le local : laissé à ranger.
  { re: /^(?!.*\bcredits? bails?\b).*\b(loyer|loyers|bail|charges locatives|copropriete)\b/, target: "rent" },
  { re: /\b(energies?|electricite|gaz|eau|edf|engie|chauffage)\b/, target: "energy" },
  { re: /\b(assurance|assurances)\b/, target: "insurance" },
  {
    re: /\b(logiciel|logiciels|abonnement|abonnements|ptt|telecoms?|telephones?|telephonie|internet|hebergement|saas|informatique|licences?|caisses? enregistreuses?|materiel de caisse)\b/,
    target: "telecom_software",
  },
  {
    re: /\b(maintenances?|entretiens?|reparations?|nettoyages?|menage|petits? materiels?|petits? equipements?|vaisselle|verrerie|emballages?|consommable|consommables|blanchisserie|hygiene|linges?|deratisations?|nuisibles|dechets|ordures|extincteurs?)\b/,
    target: "cleaning_maintenance",
  },
  {
    re: /\b(comptables?|comptabilite|experts? comptables?|juridiques?|avocats?|honoraire|honoraires|prestataire|prestataires|conseils?|notaires?)\b/,
    target: "fees",
  },
  {
    re: /\b(uber ?eats|deliveroo|just ?eat|thefork|the fork|lafourchette|zenchef|opentable|plateforme|plateformes|livraison commission)\b/,
    target: "platform_commissions",
  },
  {
    re: /\b(franchise|franchiseur|redevances?(?! (de |d |du )?(terrasses?|voirie|occupation|domaine|audiovisuelle|tv))|royalties|royalty|droit d entree)\b/,
    target: "franchise_royalties",
  },
  { re: /\b(frais bancaires|banque|commission|commissions|tpe|terminal de paiement|agios)\b/, target: "bank_fees" },
  { re: /\b(marketing|publicites?|communications?|pub|reseaux sociaux|imprimerie)\b/, target: "marketing" },
  { re: /\b(impot|impots|taxe|taxes|cfe|cvae)\b/, target: "taxes" },
  {
    re: /\b(amendes?|penalites?|(?:remboursements?|notes?) de frais|deplacements?|carburants?|essence|parkings?|peages?|taxis?|frais de ports?|divers|autre|autres)\b/,
    target: "other",
  },
  {
    re: /\b(vente|ventes|chiffre d affaires|encaissements?|recettes?|tva|virements? internes?|apports?|emprunts?|remboursements?|capital|dividendes?|caisse)\b/,
    target: "ignore",
  },
];

/** Poste ALTAIR proposé pour un libellé Pennylane ; null si aucun motif ne correspond (à ranger à la main). */
export function suggestTarget(label: string): CategoryTarget | null {
  if (isUncategorized(label)) return null;
  const k = categoryKey(label);
  return RULES.find((r) => r.re.test(k))?.target ?? null;
}

/** Montant HT d'une facture fournisseur Pennylane (champs v2 tolérants) ; null si introuvable (jamais le TTC à la place). */
export function supplierInvoiceHt(raw: Record<string, unknown>): string | null {
  const read = (k: string) => {
    const v = raw[k];
    if (typeof v !== "string" && typeof v !== "number") return null;
    try {
      return Money.of(String(v));
    } catch {
      return null;
    }
  };
  const before = read("currency_amount_before_tax") ?? read("amount_before_tax") ?? read("amount_without_tax");
  if (before) return before.toFixed();
  const total = read("amount") ?? read("currency_amount");
  const tax = read("currency_tax") ?? read("tax");
  return total && tax ? total.sub(tax).toFixed() : null;
}

export interface CategorizedPart {
  target: CategoryTarget;
  amountHt: Money;
  label: string;
}
export interface UncategorizedPart {
  amountHt: Money;
  label: string;
  reason: "uncategorized" | "unmapped" | "no_category";
}

/**
 * Ventile le HT d'une pièce entre ses catégories au prorata des poids (plus fort reste, au centime). Poids absents :
 * parts égales. Une catégorie « Non catégorisé », sans correspondance, ou une pièce sans catégorie part en « à ranger ».
 */
export function splitByCategories(
  amountHt: Money,
  links: readonly PennylaneCategoryLink[],
  mapping: ReadonlyMap<string, CategoryTarget | null>,
): { parts: CategorizedPart[]; unsorted: UncategorizedPart[] } {
  if (!links.length) return { parts: [], unsorted: [{ amountHt, label: "Aucune catégorie", reason: "no_category" }] };
  const weights = links.map((l) => (l.weight ? new D(l.weight) : new D(1)));
  const shares = weights.some((w) => !w.isZero())
    ? allocate(amountHt, weights)
    : allocate(
        amountHt,
        links.map(() => 1),
      );
  const parts: CategorizedPart[] = [],
    unsorted: UncategorizedPart[] = [];
  links.forEach((l, i) => {
    const share = shares[i]!;
    if (share.isZero()) return;
    if (isUncategorized(l.label)) {
      unsorted.push({ amountHt: share, label: l.label, reason: "uncategorized" });
      return;
    }
    const key = categoryKey(l.label);
    const target = mapping.has(key) ? mapping.get(key)! : suggestTarget(l.label);
    if (!target) unsorted.push({ amountHt: share, label: l.label, reason: "unmapped" });
    else parts.push({ target, amountHt: share, label: l.label });
  });
  return { parts, unsorted };
}

/* ───────────── Charges du résultat (FIN-PENNY-002) ───────────── */

export interface PennylaneInvoiceInput {
  id: string;
  establishmentId: string;
  date: string;
  number: string | null;
  thirdParty: string | null;
  raw: Record<string, unknown>;
  categories: readonly PennylaneCategoryLink[] | null;
}

export interface PennylaneChargeLine {
  id: string;
  recordId: string;
  establishmentId: string;
  category: ExpenseCategory;
  date: string;
  /** Période imputée : un mois civil (la pièce est étalée en parts mensuelles égales selon la catégorie, 1 mois par défaut). */
  periodStart: string;
  periodEnd: string;
  amountHt: string;
  label: string;
  supplier: string | null;
}

/** Achat de marchandises lu dans Pennylane et absent des factures d'achat ALTAIR : il entre dans le coût des marchandises. */
export interface PennylanePurchase {
  invoiceId: string;
  establishmentId: string;
  category: ExpenseCategory;
  date: string;
  amountHt: string;
  supplier: string | null;
}

/** Facture d'achat ALTAIR (en-tête) servant au rapprochement pièce à pièce avec Pennylane. */
export interface AltairPurchaseDoc {
  invoiceId: string;
  establishmentId: string;
  date: string;
  supplier: string | null;
  number: string | null;
  totalHt: string | null;
}

export const SPREAD_MONTHS = [1, 3, 6, 12] as const;
export const spreadLabel = (m: number) =>
  m === 1 ? "Mois de la facture" : m === 3 ? "Trimestre (3 mois)" : m === 6 ? "Semestre (6 mois)" : "Année (12 mois)";

const monthStart = (d: string) => `${d.slice(0, 7)}-01`;
const addMonths = (first: string, n: number) => {
  const [y, m] = first.split("-").map(Number) as [number, number];
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return t.toISOString().slice(0, 10);
};
const monthOf = (d: string) => {
  const [y, m] = d.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { periodStart: `${d.slice(0, 7)}-01`, periodEnd: `${d.slice(0, 7)}-${String(last).padStart(2, "0")}` };
};

export interface PennylaneSkipped {
  recordId: string;
  establishmentId: string;
  date: string;
  amountHt: string;
  label: string;
  reason:
    "uncategorized" | "unmapped" | "no_category" | "no_ht" | "payroll" | "altair_purchases" | "to_confirm" | "ignored";
  matchedInvoiceId?: string;
  /** Dernier jour que la pièce aurait couvert une fois étalée (NEW-003) : le signalement vaut pour chacun de ces mois. */
  until?: string;
  supplier?: string | null;
  /** Relevé mensuel (NEW-006) : factures d'achat ALTAIR (livraisons) qu'il récapitule. */
  statementOf?: string[];
  /** Décision « même pièce » devenue caduque (une livraison couverte a disparu d'ALTAIR) : la pièce est de nouveau à trancher. */
  staleDecision?: boolean;
}

const refKey = memoize((v: string): string =>
  v
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .replace(/^0+/, ""),
);
const normRef = (v: string | null | undefined) => (v ? refKey(v) : "");
/** Jour « AAAA-MM-JJ » en millisecondes UTC (les mêmes jours reviennent pour des milliers de factures). */
const dayMs = memoize((day: string): number => Date.parse(`${day}T00:00:00Z`));
const LEGAL = /\b(sas|sasu|sarl|eurl|sa|snc|sci|ets|etablissements|societe|ste|groupe|france)\b/g;
const nameKey = memoize((v: string): string =>
  v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(LEGAL, " ")
    .replace(/\s+/g, " ")
    .trim(),
);
const normName = (v: string | null | undefined) => (v ? nameKey(v) : "");
export const sameSupplier = (a: string | null, b: string | null) => {
  const x = normName(a),
    y = normName(b);
  return !!x && !!y && (x === y || (Math.min(x.length, y.length) >= 4 && (x.includes(y) || y.includes(x))));
};
const dayGap = (a: string, b: string) =>
  Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;
/** Montants signés (un avoir ne correspond jamais à une facture du même montant). */
const sameAmount = (a: string | null, b: string) => a !== null && new D(a).minus(new D(b)).abs().lte("0.01");
/** Montant proche : écart d'au plus 1 € ou 2 %, même signe. */
const closeAmount = (a: string | null, b: string) => {
  if (a === null) return false;
  const x = new D(a),
    y = new D(b);
  if (x.isNegative() !== y.isNegative()) return false;
  const tol = D.max(new D(1), y.abs().times("0.02"));
  return x.minus(y).abs().lte(tol);
};

/** Montant à `pct` près (même signe), pour reconnaître un relevé dont la somme des livraisons est proche. */
const closeAmountPct = (a: string, b: string, pct: string) => {
  const x = new D(a),
    y = new D(b);
  return x.isNegative() === y.isNegative() && !y.isZero() && x.minus(y).abs().lte(y.abs().times(pct));
};

/** Pièce que Pennylane dit être un avoir (champs v2 tolérants). */
const flaggedCreditNote = (raw: Record<string, unknown>) =>
  raw.is_credit_note === true ||
  raw.credit_note === true ||
  /credit/i.test(String(raw.document_type ?? raw.invoice_type ?? raw.type ?? ""));

/** Avoir, fournisseur ou client : dit par Pennylane, ou montant négatif. */
export const isCreditNote = (raw: Record<string, unknown>, amount: string) =>
  flaggedCreditNote(raw) || new D(amount).isNegative();

/** Avoir Pennylane : HT signé négativement pour le rapprochement (champs v2 tolérants). */
export function signedSupplierHt(raw: Record<string, unknown>, ht: string): string {
  const v = new D(ht);
  return flaggedCreditNote(raw) && v.isPositive() ? v.negated().toFixed(2) : ht;
}

type InvRef = { establishmentId: string; date: string; number: string | null; thirdParty: string | null };
function matchByNumber(inv: InvRef, ht: string, docs: readonly AltairPurchaseDoc[]) {
  const ref = normRef(inv.number);
  return ref.length < 3
    ? null
    : (docs.find(
        (d) =>
          d.establishmentId === inv.establishmentId &&
          normRef(d.number) === ref &&
          (sameSupplier(d.supplier, inv.thirdParty) || sameAmount(d.totalHt, ht)),
      ) ?? null);
}
function matchByAmount(inv: InvRef, ht: string, docs: readonly AltairPurchaseDoc[]) {
  return (
    docs
      .filter(
        (d) =>
          d.establishmentId === inv.establishmentId &&
          sameSupplier(d.supplier, inv.thirdParty) &&
          sameAmount(d.totalHt, ht) &&
          dayGap(d.date, inv.date) <= 3,
      )
      .sort((a, b) => dayGap(a.date, inv.date) - dayGap(b.date, inv.date))[0] ?? null
  );
}

/**
 * Quasi-jumelle (FIN-001, resserrée par NEW-002) : une facture ALTAIR qui ressemble à la pièce Pennylane sans la reconnaître
 * avec certitude : même numéro avec le même fournisseur ou un montant proche ; même fournisseur, montant à 1 € ou 2 % près,
 * à 5 jours près ; même montant au centime, à 1 jour près, sous un autre nom de fournisseur. Un numéro seul (numérotations
 * de fournisseurs différents qui se croisent) ou un montant seul à plusieurs jours ne suffisent plus. La pièce n'est pas
 * comptée tant que ce n'est pas tranché (décision gardée par pièce) : un achat compté deux fois doublerait la consommation.
 */
export function nearAltairPurchase(
  inv: InvRef,
  ht: string,
  docs: readonly AltairPurchaseDoc[],
): AltairPurchaseDoc | null {
  const ref = normRef(inv.number);
  const mine = docs.filter((d) => d.establishmentId === inv.establishmentId);
  const byDate = (xs: AltairPurchaseDoc[]) =>
    xs.sort((a, b) => dayGap(a.date, inv.date) - dayGap(b.date, inv.date))[0] ?? null;
  return (
    byDate(
      mine.filter(
        (d) =>
          ref.length >= 3 &&
          normRef(d.number) === ref &&
          (sameSupplier(d.supplier, inv.thirdParty) || closeAmount(d.totalHt, ht)),
      ),
    ) ??
    byDate(
      mine.filter(
        (d) => sameSupplier(d.supplier, inv.thirdParty) && closeAmount(d.totalHt, ht) && dayGap(d.date, inv.date) <= 5,
      ),
    ) ??
    byDate(mine.filter((d) => sameAmount(d.totalHt, ht) && dayGap(d.date, inv.date) <= 1))
  );
}

/**
 * Jumelles de toutes les pièces, une facture ALTAIR au plus par pièce Pennylane (et inversement) : d'abord les numéros
 * communs, puis fournisseur + montant. Une facture ALTAIR déjà prise n'écarte pas une seconde pièce Pennylane.
 */
export function pairAltairPurchases(
  invs: readonly (InvRef & { id: string; signedHt: string; exclude?: string | null })[],
  docs: readonly AltairPurchaseDoc[],
): Map<string, AltairPurchaseDoc> {
  const used = new Set<string>(),
    out = new Map<string, AltairPurchaseDoc>();
  const idx = new DocIndex(docs);
  const passes = [(inv: InvRef) => idx.ref(inv), (inv: InvRef) => idx.around(inv, 3)] as const;
  [matchByNumber, matchByAmount].forEach((pass, k) => {
    for (const inv of invs) {
      if (out.has(inv.id)) continue;
      const d = pass(
        inv,
        inv.signedHt,
        passes[k]!(inv).filter((x) => !used.has(x.invoiceId) && x.invoiceId !== inv.exclude),
      );
      if (d) {
        out.set(inv.id, d);
        used.add(d.invoiceId);
      }
    }
  });
  return out;
}

/**
 * Index des factures ALTAIR (NEW-001) : par établissement et numéro, et par établissement trié par date. Chaque pièce
 * Pennylane ne regarde que les factures de même numéro ou à quelques jours d'elle : le coût ne croît plus comme
 * (pièces × achats).
 */
class DocIndex {
  private byRef = new Map<string, AltairPurchaseDoc[]>();
  private byEst = new Map<string, { t: number; d: AltairPurchaseDoc }[]>();
  constructor(docs: readonly AltairPurchaseDoc[]) {
    for (const d of docs) {
      const ref = normRef(d.number);
      if (ref.length >= 3) {
        const k = `${d.establishmentId}|${ref}`;
        const xs = this.byRef.get(k);
        if (xs) xs.push(d);
        else this.byRef.set(k, [d]);
      }
      const xs = this.byEst.get(d.establishmentId);
      const e = { t: dayMs(d.date), d };
      if (xs) xs.push(e);
      else this.byEst.set(d.establishmentId, [e]);
    }
    for (const xs of this.byEst.values()) xs.sort((a, b) => a.t - b.t);
  }
  ref(inv: InvRef): AltairPurchaseDoc[] {
    const ref = normRef(inv.number);
    return ref.length >= 3 ? (this.byRef.get(`${inv.establishmentId}|${ref}`) ?? []) : [];
  }
  around(inv: InvRef, days: number): AltairPurchaseDoc[] {
    const xs = this.byEst.get(inv.establishmentId);
    if (!xs) return [];
    const t = dayMs(inv.date),
      lo = t - days * 86_400_000,
      hi = t + days * 86_400_000;
    let a = 0,
      b = xs.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (xs[m]!.t < lo) a = m + 1;
      else b = m;
    }
    const out: AltairPurchaseDoc[] = [];
    for (let i = a; i < xs.length && xs[i]!.t <= hi; i++) out.push(xs[i]!.d);
    return out;
  }
  /** Candidats d'une quasi-jumelle : même numéro (toute date) ou à 5 jours près. */
  nearCandidates(inv: InvRef): AltairPurchaseDoc[] {
    return [...new Set([...this.ref(inv), ...this.around(inv, 5)])];
  }
}

/** Décision gardée sur une quasi-jumelle (NEW-002), par pièce Pennylane. */
export interface MatchDecision {
  purchaseInvoiceId: string;
  decision: "same" | "distinct";
  /** Relevé mensuel tranché « même pièce » : toutes les factures ALTAIR qu'il couvre (NEW-006). */
  coveredInvoiceIds?: readonly string[] | null;
}

/** Décisions « même pièce » : la jumelle est imposée (facture ALTAIR encore présente, même établissement). */
function decisionsImposees(
  input: Pick<Parameters<typeof pennylaneChargeLines>[0], "invoices" | "altairPurchases" | "decisions">,
) {
  const docById = new Map(input.altairPurchases.map((d) => [d.invoiceId, d]));
  const forced = new Map<string, AltairPurchaseDoc>();
  // Relevé tranché « même pièce » : toutes les livraisons couvertes sont consommées, pas seulement la première.
  const forcedStatements = new Map<string, AltairPurchaseDoc[]>();
  // Relevé tranché dont une livraison couverte a disparu : décision caduque, la pièce redevient « à confirmer » face aux
  // livraisons restantes (jamais comptée en entier d'office, jamais retirée sur une décision qui ne tient plus).
  const staleStatements = new Map<string, AltairPurchaseDoc[]>();
  const forcedDocs = new Set<string>();
  for (const inv of input.invoices) {
    const dec = input.decisions?.get(inv.id);
    if (dec?.decision !== "same") continue;
    const ids = dec.coveredInvoiceIds?.length
      ? [...new Set(dec.coveredInvoiceIds.map((x) => x.toLowerCase()))]
      : [dec.purchaseInvoiceId.toLowerCase()];
    const usable = (d: AltairPurchaseDoc | undefined): d is AltairPurchaseDoc =>
      !!d && d.establishmentId === inv.establishmentId && !forcedDocs.has(d.invoiceId);
    const docs = ids.map((id) => docById.get(id));
    if (docs.every(usable)) {
      for (const d of docs) forcedDocs.add(d.invoiceId);
      if (ids.length > 1) forcedStatements.set(inv.id, docs);
      else forced.set(inv.id, docs[0]!);
      continue;
    }
    // Une pièce simple dont la facture ALTAIR a disparu reprend le chemin normal (plus rien à compter deux fois).
    const remaining = docs.filter(usable);
    if (ids.length > 1 && remaining.length) {
      for (const d of remaining) forcedDocs.add(d.invoiceId);
      staleStatements.set(inv.id, remaining);
    }
  }
  return { forced, forcedStatements, staleStatements, forcedDocs };
}

/** Relevé mensuel déjà tranché : retiré du calcul, ou « à confirmer » si une livraison couverte a disparu. */
function releveTranche(
  inv: PennylaneInvoiceInput,
  amountHt: string,
  until: string,
  statement: AltairPurchaseDoc[] | undefined,
  stale: AltairPurchaseDoc[] | undefined,
) {
  const docs = statement ?? stale;
  if (!docs) return null;
  return {
    amountHt,
    label: `Relevé ${inv.number ?? ""}`.trim(),
    reason: statement ? ("altair_purchases" as const) : ("to_confirm" as const),
    until,
    supplier: inv.thirdParty,
    matchedInvoiceId: docs[0]!.invoiceId,
    statementOf: docs.map((d) => d.invoiceId),
    ...(statement ? {} : { staleDecision: true }),
  };
}

/**
 * Factures fournisseurs Pennylane catégorisées → charges HT par poste ALTAIR.
 * - « ignorer » : rien ; « Non catégorisé », sans correspondance, sans catégorie lue ou sans HT : signalé, non compté.
 * - Personnel (« payroll ») : signalé, non compté (la masse salariale vient du planning, des pointages et des contrats).
 * - Même pièce qu'une facture d'achat ALTAIR (rapprochement pièce à pièce, une pour une) : non comptée, signalée.
 * - Quasi-jumelle d'une facture ALTAIR : « à confirmer », non comptée et signalée (jamais deux fois la même marchandise).
 * - Marchandises (food, beverage) : achats datés du jour de la facture, qui entrent dans le coût des marchandises
 *   (avec ou sans inventaire), à côté des factures d'achat ALTAIR.
 * - Autres postes : étalés en parts mensuelles égales selon la catégorie (loyer trimestriel, assurance annuelle…).
 */
export function pennylaneChargeLines(input: {
  invoices: readonly PennylaneInvoiceInput[];
  mapping: ReadonlyMap<string, CategoryTarget | null>;
  /** Factures d'achat ALTAIR des établissements (en-têtes), pour le rapprochement pièce à pièce. */
  altairPurchases: readonly AltairPurchaseDoc[];
  /** Étalement par clé de catégorie (mois), 1 par défaut. */
  spreads?: ReadonlyMap<string, number>;
  /** Décisions « même pièce / distincte » par pièce Pennylane (NEW-002). */
  decisions?: ReadonlyMap<string, MatchDecision>;
}): { lines: PennylaneChargeLine[]; purchases: PennylanePurchase[]; skipped: PennylaneSkipped[] } {
  const lines: PennylaneChargeLine[] = [],
    purchases: PennylanePurchase[] = [],
    skipped: PennylaneSkipped[] = [];
  // Sans pièce Pennylane, rien à rapprocher : les factures d'achat ne sont pas rangées pour rien.
  if (!input.invoices.length) return { lines, purchases, skipped };
  const signed = new Map(
    input.invoices.map((inv) => {
      const ht = supplierInvoiceHt(inv.raw);
      return [inv.id, ht ? signedSupplierHt(inv.raw, ht) : null] as const;
    }),
  );
  const { forced, forcedStatements, staleStatements, forcedDocs } = decisionsImposees(input);
  const distinctOf = (id: string) =>
    input.decisions?.get(id)?.decision === "distinct" ? input.decisions.get(id)!.purchaseInvoiceId : null;
  const twins = new Map(forced);
  for (const [k, v] of pairAltairPurchases(
    input.invoices
      .filter((i) => !forced.has(i.id) && signed.get(i.id) && i.categories !== null)
      .map((i) => ({ ...i, signedHt: signed.get(i.id)!, exclude: distinctOf(i.id) })),
    input.altairPurchases.filter((d) => !forcedDocs.has(d.invoiceId)),
  ))
    twins.set(k, v);
  const paired = new Set([...twins.values()].map((d) => d.invoiceId).concat([...forcedDocs]));
  // Quasi-jumelles une pour une : une facture ALTAIR ne met « à confirmer » qu'une seule pièce Pennylane.
  const nearPool = new DocIndex(input.altairPurchases.filter((d) => !paired.has(d.invoiceId)));
  const nearUsed = new Set<string>();
  const statementUsed = new Set<string>();
  // Ordre chronologique : un relevé ne reprend que les livraisons postérieures au relevé précédent du même fournisseur
  // (NEW-006). Seul un relevé reconnu ou tranché borne la fenêtre : un avoir, une jumelle ou une pièce illisible ne la coupe pas.
  const ordered = [...input.invoices].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  // Bornes par établissement : relevés reconnus ou tranchés (et pièces tranchées « distinctes »), puis pièces positives lisibles.
  const statements = new Map<string, { supplier: string | null; date: string }[]>();
  const positives = new Map<string, { supplier: string | null; date: string }[]>();
  const pushBound = (m: typeof statements, inv: PennylaneInvoiceInput) => {
    const l = m.get(inv.establishmentId) ?? [];
    l.push({ supplier: inv.thirdParty, date: inv.date });
    m.set(inv.establishmentId, l);
  };
  const latestBefore = (m: typeof statements, inv: PennylaneInvoiceInput) => {
    // Bornes rangées dans l'ordre des dates : la première trouvée en partant de la fin est la plus récente. Tout relire pour
    // chaque pièce figeait le serveur sur un gros historique (C12-115).
    const bounds = m.get(inv.establishmentId) ?? [];
    for (let i = bounds.length - 1; i >= 0; i--)
      if (bounds[i]!.date < inv.date && sameSupplier(bounds[i]!.supplier, inv.thirdParty)) return bounds[i]!.date;
    return null;
  };
  for (const inv of ordered) {
    const ht = supplierInvoiceHt(inv.raw);
    const base = { recordId: inv.id, establishmentId: inv.establishmentId, date: inv.date };
    if (!ht) {
      skipped.push({ ...base, amountHt: "0", label: inv.number ?? "Facture", reason: "no_ht" });
      continue;
    }
    if (inv.categories === null) {
      skipped.push({ ...base, amountHt: ht, label: "Catégories pas encore lues", reason: "no_category" });
      continue;
    }
    // Montant signé : un avoir (drapeau Pennylane) diminue le coût, il n'est jamais compté en charge positive (NEW-005).
    const amount = signed.get(inv.id)!;
    if (new D(amount).isPositive()) pushBound(positives, inv);
    // Étendue que la pièce aurait couverte (étalement le plus long de ses catégories) : jumelle ou « à confirmer » est
    // signalée dans chacun de ces mois, pas seulement celui de la facture (NEW-003).
    const months = Math.max(1, ...inv.categories.map((c) => input.spreads?.get(categoryKey(c.label)) ?? 1));
    const until = monthOf(addMonths(monthStart(inv.date), months - 1)).periodEnd;
    const tranche = releveTranche(inv, amount, until, forcedStatements.get(inv.id), staleStatements.get(inv.id));
    if (tranche) {
      pushBound(statements, inv);
      skipped.push({ ...base, ...tranche });
      continue;
    }
    const twin = twins.get(inv.id);
    if (twin) {
      skipped.push({
        ...base,
        amountHt: amount,
        label: inv.number ?? "Facture",
        reason: "altair_purchases",
        until,
        supplier: inv.thirdParty,
        matchedInvoiceId: twin.invoiceId,
      });
      continue;
    }
    const excluded = distinctOf(inv.id);
    // Une pièce tranchée « distincte » borne la fenêtre du relevé suivant comme un relevé (elle a été vue et décidée).
    if (excluded) pushBound(statements, inv);
    const near = nearAltairPurchase(
      inv,
      amount,
      nearPool.nearCandidates(inv).filter((d) => !nearUsed.has(d.invoiceId) && d.invoiceId !== excluded),
    );
    if (near) {
      nearUsed.add(near.invoiceId);
      skipped.push({
        ...base,
        amountHt: amount,
        label: inv.number ?? "Facture",
        reason: "to_confirm",
        until,
        supplier: inv.thirdParty,
        matchedInvoiceId: near.invoiceId,
      });
      continue;
    }
    // Relevé mensuel (NEW-006) : une pièce Pennylane d'un fournisseur qui récapitule des livraisons déjà saisies une à une
    // dans ALTAIR (au moins deux factures du même fournisseur, même établissement, après la pièce précédente de ce fournisseur,
    // au plus 35 jours avant et 3 jours après). Somme à 25 % près : « à confirmer », jamais exclue automatiquement sur une
    // somme ; seule la décision « même pièce » (qui enregistre toutes les livraisons couvertes) la retire du calcul.
    // Une décision « pièce distincte » sur la pièce l'emporte toujours.
    if (!excluded) {
      const t = dayMs(inv.date);
      const window = nearPool
        .around(inv, 35)
        .filter(
          (d) =>
            !nearUsed.has(d.invoiceId) &&
            !statementUsed.has(d.invoiceId) &&
            d.totalHt !== null &&
            dayMs(d.date) <= t + 3 * 86_400_000 &&
            sameSupplier(d.supplier, inv.thirdParty),
        )
        .sort((a, b) => a.date.localeCompare(b.date) || a.invoiceId.localeCompare(b.invoiceId));
      const matches = (ds: AltairPurchaseDoc[]) => {
        if (ds.length < 2) return false;
        const total = ds.reduce((acc, d) => acc.plus(new D(d.totalHt!)), new D(0)).toFixed(2);
        return closeAmount(total, amount) || closeAmountPct(total, amount, "0.25");
      };
      // Livraisons après le relevé (ou la pièce tranchée) précédent, sinon après la pièce positive précédente du fournisseur,
      // sinon toute la fenêtre de 35 jours : le premier ensemble qui correspond est proposé. C'est toujours « à confirmer » :
      // la personne tranche en voyant les livraisons, aucune exclusion d'office.
      const after = (d: string | null) => (d ? window.filter((x) => x.date > d) : window);
      // Pièces positives du fournisseur dans la fenêtre, de la plus récente à la plus ancienne : une facture ordinaire
      // postérieure au vrai relevé précédent ne masque pas la borne de celui-ci.
      const lo = window[0]?.date ?? inv.date;
      const bounds = window.length < 2 ? [] : (positives.get(inv.establishmentId) ?? []);
      const plain: string[] = [];
      // Même ordre des dates que ci-dessus : on remonte depuis la fin et on s'arrête au bord de la fenêtre.
      for (let i = bounds.length - 1; i >= 0 && bounds[i]!.date >= lo && plain.length < 5; i--)
        if (bounds[i]!.date < inv.date && sameSupplier(bounds[i]!.supplier, inv.thirdParty))
          plain.push(bounds[i]!.date);
      // Un relevé couvre au moins deux livraisons : en dessous, aucun ensemble ne peut correspondre.
      const deliveries =
        window.length < 2
          ? null
          : ([after(latestBefore(statements, inv)), ...plain.map(after), window].find(matches) ?? null);
      if (deliveries) {
        for (const d of deliveries) statementUsed.add(d.invoiceId);
        pushBound(statements, inv);
        skipped.push({
          ...base,
          amountHt: amount,
          label: `Relevé ${inv.number ?? ""}`.trim(),
          reason: "to_confirm",
          until,
          supplier: inv.thirdParty,
          matchedInvoiceId: deliveries[0]!.invoiceId,
          statementOf: deliveries.map((d) => d.invoiceId),
        });
        continue;
      }
    }
    const { parts, unsorted } = splitByCategories(Money.of(amount), inv.categories, input.mapping);
    for (const u of unsorted)
      skipped.push({ ...base, amountHt: u.amountHt.toFixed(), label: u.label, reason: u.reason });
    for (const p of parts) {
      const amountHt = p.amountHt.toFixed();
      if (p.target === "ignore") {
        skipped.push({ ...base, amountHt, label: p.label, reason: "ignored" });
        continue;
      }
      if (p.target === "payroll") {
        skipped.push({ ...base, amountHt, label: p.label, reason: "payroll" });
        continue;
      }
      if (p.target === "food" || p.target === "beverage") {
        purchases.push({
          invoiceId: `pennylane:${inv.id}:${p.target}`,
          establishmentId: inv.establishmentId,
          category: p.target,
          date: inv.date,
          amountHt,
          supplier: inv.thirdParty,
        });
        continue;
      }
      const months = input.spreads?.get(categoryKey(p.label)) ?? 1;
      const shares =
        months > 1
          ? allocate(
              p.amountHt,
              Array.from({ length: months }, () => 1),
            )
          : [p.amountHt];
      shares.forEach((share, i) => {
        const first = addMonths(monthStart(inv.date), i);
        lines.push({
          id: months > 1 ? `pennylane:${inv.id}:${p.target}:${i + 1}` : `pennylane:${inv.id}:${p.target}`,
          recordId: inv.id,
          establishmentId: inv.establishmentId,
          category: p.target as ExpenseCategory,
          date: inv.date,
          ...monthOf(first),
          amountHt: share.toFixed(),
          label: months > 1 ? `${p.label} (${i + 1}/${months})` : p.label,
          supplier: inv.thirdParty,
        });
      });
    }
  }
  return { lines, purchases, skipped };
}

/** Charges saisies à la main remplacées par Pennylane : même établissement, même poste, périodes qui se chevauchent. */
export function replacedByPennylane<
  T extends {
    id: string;
    establishmentId?: string;
    category: string;
    periodStart: string;
    periodEnd: string;
    source?: string;
  },
>(expenses: readonly T[], lines: readonly PennylaneChargeLine[]): { kept: T[]; replaced: T[] } {
  const kept: T[] = [],
    replaced: T[] = [];
  const typed = (e: T) => (e.source === undefined || e.source === "expense") && e.category !== "payroll";
  // Pièces rangées par restaurant et poste : les relire toutes pour chaque charge arrêtait le site (C13-212).
  const shelf = (x: { establishmentId?: string; category: string }) => `${x.establishmentId}|${x.category}`;
  const byShelf = groupBy(expenses.some(typed) ? lines : [], shelf);
  for (const e of expenses) {
    const hit =
      typed(e) && !!byShelf.get(shelf(e))?.some((l) => l.periodStart <= e.periodEnd && l.periodEnd >= e.periodStart);
    (hit ? replaced : kept).push(e);
  }
  return { kept, replaced };
}
