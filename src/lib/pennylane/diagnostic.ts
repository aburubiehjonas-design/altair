/**
 * Vérification complète d'un jeton Pennylane (Finance lot 0, 14/12/2026) : chaque donnée dont ALTAIR a besoin est
 * demandée une fois (une seule pièce), et le résultat dit en clair ce qui arrive, ce qui manque et quel droit cocher.
 * Règles pures : la liste des vérifications et l'interprétation d'une réponse. Les appels sont faits par
 * `src/lib/services/finance/pennylane-diagnostic.ts` (GET uniquement, rien n'est écrit dans Pennylane).
 *
 * Chemins, droits et champs lus le 14/12/2026 sur la référence officielle (pennylane.readme.io) : getsupplierinvoices,
 * getsupplierinvoicelines, getsupplierinvoicepayments, getsupplierinvoicematchedtransactions, gettrialbalance, v2-scopes.
 * Les lignes de facture fournisseur documentées n'ont ni quantité ni prix unitaire : leur présence est vérifiée à part.
 */

export type CheckStatus = "ok" | "partial" | "denied" | "empty" | "error";

export interface CheckDef {
  code: string;
  /** Ce que la donnée permet, en clair (affiché). */
  label: string;
  use: string;
  /** Droit à cocher en créant le jeton (null : aucun droit, ou déduit d'une autre réponse). */
  scope: string | null;
  /** Chemin appelé ; `{id}` = première facture fournisseur lue. null : pas d'appel (lu dans la facture). */
  path: string | null;
  needsInvoice?: boolean;
  /** Champs attendus (au moins un nom par groupe). */
  expect: readonly (readonly string[])[];
}

export const CHECKS: readonly CheckDef[] = [
  { code: "me", label: "Accès au compte", use: "Nom de la société", scope: null, path: "/me", expect: [["company"]] },
  {
    code: "supplier_invoices",
    label: "Factures fournisseurs",
    use: "Contrôle des factures, à payer",
    scope: "supplier_invoices:readonly",
    path: "/supplier_invoices",
    expect: [
      ["invoice_number"],
      ["date"],
      ["deadline"],
      ["currency_amount_before_tax"],
      ["amount"],
      ["remaining_amount_with_tax"],
      ["payment_status"],
      ["supplier"],
    ],
  },
  // Le nom du fournisseur n'est pas dans la facture (seulement supplier.id) : GET /suppliers/{id} (audit Finance F-02).
  {
    code: "suppliers",
    label: "Noms des fournisseurs",
    use: "Relier factures et commandes",
    scope: "suppliers:readonly",
    path: "/suppliers/{supplier}",
    needsInvoice: true,
    expect: [["name"]],
  },
  {
    code: "invoice_pdf",
    label: "PDF de la facture",
    use: "Lire quantités et prix",
    scope: "supplier_invoices:readonly",
    path: null,
    needsInvoice: true,
    expect: [["public_file_url", "source_file_url"]],
  },
  {
    code: "invoice_lines",
    label: "Lignes de facture",
    use: "Prix des produits",
    scope: "supplier_invoices:readonly",
    path: "/supplier_invoices/{id}/invoice_lines",
    needsInvoice: true,
    expect: [["label"], ["currency_amount_before_tax", "amount_before_tax"], ["vat_rate"]],
  },
  {
    code: "line_quantities",
    label: "Quantités et prix unitaires",
    use: "Comparer au prix commandé",
    scope: null,
    path: null,
    needsInvoice: true,
    expect: [["quantity"], ["raw_currency_unit_price", "unit_price", "unit_price_before_tax", "currency_unit_price"]],
  },
  {
    code: "payments",
    label: "Paiements des factures",
    use: "Facture payée ou non",
    scope: "supplier_invoices:readonly",
    path: "/supplier_invoices/{id}/payments",
    needsInvoice: true,
    expect: [["currency_amount"], ["status"]],
  },
  {
    code: "matched_transactions",
    label: "Rapprochement bancaire",
    use: "Date du paiement",
    scope: "supplier_invoices:readonly",
    path: "/supplier_invoices/{id}/matched_transactions",
    needsInvoice: true,
    expect: [["amount"], ["date"]],
  },
  {
    code: "categories",
    label: "Catégories",
    use: "Postes de dépenses",
    scope: "categories:readonly",
    path: "/supplier_invoices/{id}/categories",
    needsInvoice: true,
    expect: [["label"], ["weight"]],
  },
  {
    code: "e_invoicing",
    label: "Facture électronique",
    use: "Contester une facture",
    scope: "supplier_invoices:readonly",
    path: null,
    needsInvoice: true,
    expect: [["e_invoicing"]],
  },
  {
    code: "customer_invoices",
    label: "Factures clients",
    use: "Argent à recevoir",
    scope: "customer_invoices:readonly",
    path: "/customer_invoices",
    expect: [["amount"], ["deadline"]],
  },
  {
    code: "transactions",
    label: "Opérations bancaires",
    use: "Trésorerie",
    scope: "transactions:readonly",
    path: "/transactions",
    expect: [["date"], ["label"], ["amount"]],
  },
  {
    code: "bank_accounts",
    label: "Comptes et soldes",
    use: "Solde en banque",
    scope: "bank_accounts:readonly",
    path: "/bank_accounts",
    expect: [["name"], ["balance"]],
  },
  {
    code: "trial_balance",
    label: "Balance comptable",
    use: "Vrais chiffres du comptable",
    scope: "trial_balance:readonly",
    path: "/trial_balance",
    expect: [["number"], ["debits"], ["credits"]],
  },
  {
    code: "fiscal_years",
    label: "Exercices comptables",
    use: "Dates de l'exercice",
    scope: "fiscal_years:readonly",
    path: "/fiscal_years",
    expect: [
      ["start", "start_date", "starts_on"],
      ["finish", "end", "end_date", "finish_date", "ends_on"],
    ],
  },
];

/** Droits de lecture utiles, dans l'ordre de la page Pennylane. */
export const READ_SCOPES: readonly string[] = [...new Set(CHECKS.map((c) => c.scope).filter((s): s is string => !!s))];
/** Droit d'écriture sur les factures fournisseurs : contester, refuser, marquer payée (sur un clic dans ALTAIR). */
export const WRITE_SCOPE = "supplier_invoices:all";
/** Droits à cocher en créant le jeton (audit Finance F-04) : la lecture, et l'écriture des factures fournisseurs. */
export const TOKEN_SCOPES: readonly string[] = READ_SCOPES.map((x) =>
  x === "supplier_invoices:readonly" ? WRITE_SCOPE : x,
);

/**
 * Guide du token, choisi par Jonas le 17/12/2026 (captures de la page Pennylane « Générez un nouveau
 * Token API », API V2, en français), dans l'ordre où Pennylane affiche les cases.
 * ALTAIR n'écrit que sur un clic : factures fournisseurs, et commande envoyée comme demande d'achat (v0.540).
 */
export const TOKEN_GUIDE_FR = {
  /** Cases carrées (une seule colonne). */
  // v0.544 : exports FEC et grand livre (Finance › Exports) ; libellés exacts à relire sur l'écran Pennylane.
  checkboxes: ["Fichiers", "Balance générale", "Exercices fiscaux", "Export FEC", "Export grand livre"],
  readOnly: [
    "Abonnements de facturation",
    "Comptes bancaires",
    "Comptes comptables",
    "Devis",
    "Documents commerciaux",
    "Écritures comptables",
    "Journaux",
    "Mandats clients",
    "Produits",
  ],
  // v0.540 : « Demandes d'achat » et « Fichiers » en écriture, pour relier une commande à sa facture dans Pennylane.
  // v0.544 : « Transactions » et « Factures client » en écriture (banque, ventes) ; « Clients » pour créer un client.
  // Audit Finance FI-11 (v0.601) : ces familles sont en « Lecture seule » par défaut (un jeton volé ne peut rien écrire
  // dans la comptabilité du restaurant) ; « Lecture et écriture » seulement en option, pour agir depuis ALTAIR.
  readWrite: [
    "Catégories",
    "Clients",
    "Demandes d'achat",
    "Factures client",
    "Factures fournisseurs",
    "Fournisseurs",
    "Transactions",
  ],
  afnorReadOnly: ["AFNOR Flows"],
} as const;

/** Libellé de la case Pennylane pour chaque droit technique utilisé par ALTAIR. */
export const SCOPE_LABELS_FR: Readonly<Record<string, string>> = {
  "trial_balance:readonly": "Balance générale",
  "fiscal_years:readonly": "Exercices fiscaux",
  "categories:readonly": "Catégories",
  "bank_accounts:readonly": "Comptes bancaires",
  "customer_invoices:readonly": "Factures client",
  "suppliers:readonly": "Fournisseurs",
  "transactions:readonly": "Transactions",
  "supplier_invoices:readonly": "Factures fournisseurs",
  [WRITE_SCOPE]: "Factures fournisseurs",
};
/** Case et colonne à cocher pour un droit manquant, selon le guide. */
export function scopeHintFr(scope: string): string {
  const label = SCOPE_LABELS_FR[scope] ?? scope;
  const g = TOKEN_GUIDE_FR;
  const col =
    scope === WRITE_SCOPE
      ? " (Lecture et écriture)"
      : [...g.readOnly, ...g.readWrite].includes(label as never)
        ? " (Lecture seule)"
        : "";
  return `« ${label} »${col}`;
}

export interface CheckResult {
  code: string;
  status: CheckStatus;
  /** Phrase courte affichée sous la ligne. */
  detail: string;
  /** Champs attendus absents (noms techniques). */
  missing: string[];
  /** Noms des champs reçus sur la première pièce (jamais leurs valeurs). */
  fields: string[];
}

export interface Diagnostic {
  at: string;
  checks: CheckResult[];
}

const keysOf = (o: unknown): string[] =>
  o && typeof o === "object" && !Array.isArray(o)
    ? Object.keys(o as object)
        .sort()
        .slice(0, 80)
    : [];

/** Première pièce d'une réponse : liste paginée (`items`) ou objet seul. */
export function firstItem(body: unknown): Record<string, unknown> | null {
  if (!body || typeof body !== "object") return null;
  const items = (body as { items?: unknown }).items;
  if (Array.isArray(items))
    return (items.find((x) => x && typeof x === "object") as Record<string, unknown> | undefined) ?? null;
  return body as Record<string, unknown>;
}

/** Champs d'un groupe absents de la pièce (valeur null ou vide acceptée : le champ existe). */
export function missingFields(item: Record<string, unknown>, expect: CheckDef["expect"]): string[] {
  return expect.filter((g) => !g.some((k) => k in item)).map((g) => g.join(" ou "));
}

/** Interprète une pièce reçue (null = liste vide). */
export function evaluate(def: CheckDef, item: Record<string, unknown> | null): CheckResult {
  if (!item)
    return { code: def.code, status: "empty", detail: "Aucune pièce à lire pour l'instant.", missing: [], fields: [] };
  const missing = missingFields(item, def.expect);
  const fields = keysOf(item);
  if (def.code === "line_quantities") {
    return missing.length
      ? {
          code: def.code,
          status: "partial",
          detail: "Pennylane ne donne pas les quantités : ALTAIR les lira dans le PDF.",
          missing,
          fields,
        }
      : { code: def.code, status: "ok", detail: "Quantités et prix unitaires reçus.", missing, fields };
  }
  if (!missing.length) return { code: def.code, status: "ok", detail: "Reçu.", missing, fields };
  return {
    code: def.code,
    status: missing.length === def.expect.length ? "error" : "partial",
    detail: `Reçu, mais il manque : ${missing.join(", ")}.`,
    missing,
    fields,
  };
}

/** Résultat d'un refus ou d'une erreur Pennylane (code HTTP connu ou non). */
export function failure(def: CheckDef, status: number | null, message: string): CheckResult {
  if (status === 403)
    return {
      code: def.code,
      status: "denied",
      detail: def.scope ? `Case à cocher sur la clé d'accès Pennylane : ${scopeHintFr(def.scope)}.` : message,
      missing: [],
      fields: [],
    };
  return { code: def.code, status: "error", detail: message, missing: [], fields: [] };
}

/** Résultat quand aucune facture fournisseur n'a pu être lue (les vérifications d'une facture ne peuvent pas se faire). */
export const noInvoice = (def: CheckDef): CheckResult => ({
  code: def.code,
  status: "empty",
  detail: "Pas encore de facture fournisseur pour vérifier.",
  missing: [],
  fields: [],
});

/** Bilan en une phrase : combien de données arrivent. */
export function summarize(d: Diagnostic): { ok: number; total: number; blocking: boolean } {
  const ok = d.checks.filter((c) => c.status === "ok" || c.status === "partial").length;
  const inv = d.checks.find((c) => c.code === "supplier_invoices");
  return { ok, total: d.checks.length, blocking: !inv || inv.status === "denied" || inv.status === "error" };
}

/** Lecture tolérante d'un diagnostic gardé dans la configuration publique de la connexion. */
export function parseDiagnostic(v: unknown): Diagnostic | null {
  if (!v || typeof v !== "object") return null;
  const d = v as { at?: unknown; checks?: unknown };
  if (typeof d.at !== "string" || !Array.isArray(d.checks)) return null;
  const checks = d.checks.filter(
    (c): c is CheckResult =>
      !!c &&
      typeof c === "object" &&
      typeof (c as CheckResult).code === "string" &&
      typeof (c as CheckResult).status === "string",
  );
  return { at: d.at, checks };
}
