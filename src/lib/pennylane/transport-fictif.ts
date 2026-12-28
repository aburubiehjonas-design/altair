/**
 * Pennylane fictif (`ALTAIR_PENNYLANE_TRANSPORT=mock` : essais, parcours automatiques, poste de développement). Aucune requête
 * réseau, données inventées. Sorti de `client.ts` au tour 163 (audit 360°, C12-009), réponses inchangées.
 */
import { D } from "@/lib/finance/decimal";
import type { Fetcher } from "./client";

type Reponse = { status: number; body: unknown };
const ilYA = (jours: number) => new Date(Date.now() - jours * 86_400_000).toISOString().slice(0, 10);

/** Factures d'achat : deux pages, dont une facture archivée. */
function facturesAchat(path: string, params: Record<string, string>): Reponse | null {
  if (path !== "/supplier_invoices") return null;
  if (!params.cursor)
    return {
      status: 200,
      body: {
        has_more: true,
        next_cursor: "page2",
        items: [
          {
            id: 9001,
            invoice_number: "PL-F-001",
            label: "Facture Primeurs Démo - PL-F-001",
            date: ilYA(20),
            deadline: ilYA(-10),
            amount: "432.60",
            currency_amount_before_tax: "410.05",
            remaining_amount_with_tax: "432.60",
            payment_status: "to_be_paid",
            currency: "EUR",
            supplier: { id: 1, url: "https://app.pennylane.com/api/external/v2/suppliers/1" },
            public_file_url: "https://example.invalid/facture-9001.pdf",
            archived_at: null,
            e_invoicing: {
              status: "waiting_for_validation",
              reason: null,
              flow: { id: "0b9c3f0e-1d7a-4a4b-9a55-4a1f5c2f9001" },
              source_file_url: null,
              electronic_billing_address: null,
            },
            reconciled: false,
          },
          {
            id: 9002,
            invoice_number: "PL-F-002",
            label: "Facture Boucherie Démo - PL-F-002",
            date: ilYA(40),
            deadline: ilYA(10),
            amount: "1250.00",
            currency_amount_before_tax: "1000.00",
            remaining_amount_with_tax: "0.00",
            payment_status: "paid",
            currency: "EUR",
            supplier: { id: 2, url: "https://app.pennylane.com/api/external/v2/suppliers/2" },
            archived_at: null,
            e_invoicing: null,
            invoice_lines: { url: "https://app.pennylane.com/api/external/v2/supplier_invoices/9002/invoice_lines" },
          },
          // Facture archivée dans Pennylane : jamais à payer (F-19).
          {
            id: 9004,
            invoice_number: "PL-F-004",
            label: "Facture Boissons Démo - PL-F-004",
            date: ilYA(15),
            deadline: ilYA(-15),
            amount: "96.00",
            currency_amount_before_tax: "80.00",
            remaining_amount_with_tax: "96.00",
            payment_status: "to_be_paid",
            currency: "EUR",
            supplier: { id: 3, url: "https://app.pennylane.com/api/external/v2/suppliers/3" },
            archived_at: `${ilYA(2)}T10:00:00Z`,
            e_invoicing: null,
          },
        ],
      },
    };
  return {
    status: 200,
    body: {
      has_more: false,
      next_cursor: null,
      items: [
        {
          id: 9003,
          invoice_number: "PL-F-003",
          label: "Facture Boissons Démo - PL-F-003",
          date: ilYA(5),
          deadline: ilYA(-25),
          amount: "318.40",
          currency_amount_before_tax: "265.33",
          remaining_amount_with_tax: "318.40",
          payment_status: "upcoming",
          currency: "EUR",
          public_file_url: "https://example.invalid/facture-9003.pdf",
          supplier: { id: 3, url: "https://app.pennylane.com/api/external/v2/suppliers/3" },
          archived_at: null,
          e_invoicing: null,
        },
      ],
    },
  };
}

/** Lignes et catégories des factures d'achat, fournisseurs. */
function achats(path: string): Reponse | null {
  // Lignes telles que documentées (lu le 15/12/2026) : ni quantité ni prix unitaire ; ALTAIR les lit dans le PDF.
  if (path === "/supplier_invoices/9001/invoice_lines")
    return {
      status: 200,
      body: {
        has_more: false,
        next_cursor: null,
        items: [
          {
            id: 1,
            label: "Tomates grappe cat. 1",
            description: null,
            amount: "30.60",
            currency_amount: "30.60",
            currency_amount_before_tax: "29.00",
            currency_tax: "1.60",
            tax: "1.60",
            vat_rate: "FR_55",
            ledger_account: { id: 601, number: "601000", url: "" },
            imputation_dates: null,
            performance_period: null,
          },
          {
            id: 2,
            label: "Salade batavia",
            description: null,
            amount: "12.03",
            currency_amount: "12.03",
            currency_amount_before_tax: "11.40",
            currency_tax: "0.63",
            tax: "0.63",
            vat_rate: "FR_55",
            ledger_account: { id: 601, number: "601000", url: "" },
            imputation_dates: null,
            performance_period: null,
          },
        ],
      },
    };
  if (path === "/suppliers")
    return {
      status: 200,
      body: {
        has_more: false,
        next_cursor: null,
        items: [
          { id: 1, name: "Primeurs Démo" },
          { id: 2, name: "Boucherie Démo" },
          { id: 3, name: "Boissons Démo" },
        ],
      },
    };
  if (path === "/categories")
    return {
      status: 200,
      body: {
        has_more: false,
        next_cursor: null,
        items: [
          { id: 500, label: "Non catégorisé", category_group: { id: 50 }, direction: null },
          { id: 501, label: "Food", category_group: { id: 50 }, direction: null },
          { id: 502, label: "Beverage", category_group: { id: 50 }, direction: null },
          { id: 503, label: "Entretien", category_group: { id: 50 }, direction: null },
        ],
      },
    };
  if (/^\/suppliers\/\d+$/.test(path)) {
    const names: Record<string, string> = { "1": "Primeurs Démo", "2": "Boucherie Démo", "3": "Boissons Démo" };
    const id = path.split("/")[2]!;
    return names[id]
      ? { status: 200, body: { id: Number(id), name: names[id], establishment_no: null, reg_no: null, emails: [] } }
      : { status: 404, body: {} };
  }
  if (/^\/supplier_invoices\/\d+\/invoice_lines$/.test(path))
    return { status: 200, body: { has_more: false, next_cursor: null, items: [] } };
  // Catégories (forme documentée le 01/12/2026) : Food 100 % ; Food 70 % + Non catégorisé 30 % ; Beverage.
  if (path === "/supplier_invoices/9001/categories")
    return {
      status: 200,
      body: {
        has_more: false,
        next_cursor: null,
        items: [
          {
            id: 501,
            label: "Food",
            weight: "1",
            category_group: { id: 50 },
            analytical_code: null,
            ledger_account: null,
          },
        ],
      },
    };
  if (path === "/supplier_invoices/9002/categories")
    return {
      status: 200,
      body: {
        has_more: false,
        next_cursor: null,
        items: [
          {
            id: 501,
            label: "Food",
            weight: "0.7",
            category_group: { id: 50 },
            analytical_code: null,
            ledger_account: null,
          },
          {
            id: 500,
            label: "Non catégorisé",
            weight: "0.3",
            category_group: { id: 50 },
            analytical_code: null,
            ledger_account: null,
          },
        ],
      },
    };
  if (path === "/supplier_invoices/9003/categories")
    return {
      status: 200,
      body: {
        has_more: false,
        next_cursor: null,
        items: [
          {
            id: 502,
            label: "Beverage",
            weight: "1",
            category_group: { id: 50 },
            analytical_code: null,
            ledger_account: null,
          },
        ],
      },
    };
  return null;
}

/** Paiements et rapprochements des factures d'achat. */
function reglements(path: string): Reponse | null {
  // Paiements, rapprochements, balance et exercices (formes lues le 14/12/2026 sur la référence officielle).
  if (/^\/supplier_invoices\/\d+\/payments$/.test(path))
    return {
      status: 200,
      body: {
        has_more: false,
        next_cursor: null,
        items: path.includes("9002")
          ? [
              {
                id: 801,
                label: "Virement Boucherie Démo",
                currency: "EUR",
                currency_amount: "1250.00",
                status: "found",
                created_at: `${ilYA(30)}T09:00:00Z`,
                updated_at: `${ilYA(30)}T09:00:00Z`,
              },
            ]
          : [],
      },
    };
  if (/^\/supplier_invoices\/\d+\/matched_transactions$/.test(path))
    return {
      status: 200,
      body: {
        has_more: false,
        next_cursor: null,
        items: path.includes("9002")
          ? [
              {
                id: 5002,
                label: "PRLV SEPA BOUCHERIE DEMO",
                date: ilYA(8),
                amount: "-1250.00",
                currency: "EUR",
                currency_amount: "-1250.00",
              },
            ]
          : [],
      },
    };
  return null;
}

/** Balance, exercices, journaux et écritures. */
function comptabilite(path: string, params: Record<string, string>): Reponse | null {
  const now = new Date();
  if (path === "/trial_balance") {
    // Années précédentes un peu plus basses (démo) : chaque montant × 0,92 par année d'écart, en centimes entiers.
    const back = Math.max(
      0,
      now.getUTCFullYear() - Number((params.period_start ?? "").slice(0, 4) || now.getUTCFullYear()),
    );
    const scale = (v: string) =>
      back ? new D(v).times(new D("0.92").pow(back)).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2) : v;
    const items: { number: string; formatted_number: string; label: string; debits: string; credits: string }[] = [
      {
        number: "601000",
        formatted_number: "601000",
        label: "Achats de matières premières",
        debits: "18450.00",
        credits: "0.00",
      },
      {
        number: "607000",
        formatted_number: "607000",
        label: "Achats de marchandises (boissons)",
        debits: "4120.00",
        credits: "0.00",
      },
      {
        number: "613200",
        formatted_number: "613200",
        label: "Locations immobilières",
        debits: "6200.00",
        credits: "0.00",
      },
      {
        number: "606100",
        formatted_number: "606100",
        label: "Fournitures non stockables (énergie)",
        debits: "1830.00",
        credits: "0.00",
      },
      { number: "622600", formatted_number: "622600", label: "Honoraires", debits: "900.00", credits: "0.00" },
      {
        number: "635110",
        formatted_number: "635110",
        label: "Cotisation foncière des entreprises",
        debits: "410.00",
        credits: "0.00",
      },
      {
        number: "641000",
        formatted_number: "641000",
        label: "Rémunérations du personnel",
        debits: "15800.00",
        credits: "0.00",
      },
      {
        number: "645100",
        formatted_number: "645100",
        label: "Cotisations à l'URSSAF",
        debits: "4950.00",
        credits: "0.00",
      },
      {
        number: "661160",
        formatted_number: "661160",
        label: "Intérêts des emprunts",
        debits: "320.00",
        credits: "0.00",
      },
      {
        number: "706000",
        formatted_number: "706000",
        label: "Prestations de services (restauration)",
        debits: "0.00",
        credits: "52300.00",
      },
      {
        number: "707000",
        formatted_number: "707000",
        label: "Ventes de marchandises (boissons)",
        debits: "0.00",
        credits: "13100.00",
      },
      { number: "512000", formatted_number: "512000", label: "Banque", debits: "61200.00", credits: "48780.00" },
    ];
    return {
      status: 200,
      body: {
        has_more: false,
        next_cursor: null,
        items: items.map((x) => ({ ...x, debits: scale(x.debits), credits: scale(x.credits) })),
      },
    };
  }
  if (path === "/fiscal_years")
    return {
      status: 200,
      body: {
        has_more: false,
        next_cursor: null,
        items: [
          { id: 1, start: `${now.getUTCFullYear()}-01-01`, finish: `${now.getUTCFullYear()}-12-31`, status: "open" },
        ],
      },
    };
  if (path === "/journals")
    return {
      status: 200,
      body: {
        has_more: false,
        next_cursor: null,
        items: [
          { id: 11, code: "HA", label: "Achats", type: "purchase" },
          { id: 12, code: "VT", label: "Ventes", type: "sale" },
          { id: 13, code: "BQ", label: "Banque", type: "bank" },
        ],
      },
    };
  if (path === "/ledger_entries")
    return {
      status: 200,
      body: {
        has_more: false,
        next_cursor: null,
        items: [
          {
            id: 9501,
            date: ilYA(2),
            label: "Boucherie Démo - PL-F-002",
            piece_number: "PL-F-002",
            journal: { id: 11 },
          },
          { id: 9502, date: ilYA(3), label: "Remise CB du jour", piece_number: null, journal: { id: 13 } },
          {
            id: 9503,
            date: ilYA(12),
            label: "Privatisation démo - PL-C-001",
            piece_number: "PL-C-001",
            journal: { id: 12 },
          },
        ],
      },
    };
  if (/^\/ledger_entries\/\d+\/ledger_entry_lines$/.test(path))
    return {
      status: 200,
      body: {
        has_more: false,
        next_cursor: null,
        items: [
          { id: 1, label: "Viandes", debit: "1136.36", credit: "0.00", ledger_account: { id: 1, number: "601000" } },
          {
            id: 2,
            label: "TVA déductible",
            debit: "113.64",
            credit: "0.00",
            ledger_account: { id: 2, number: "445660" },
          },
          {
            id: 3,
            label: "Boucherie Démo",
            debit: "0.00",
            credit: "1250.00",
            ledger_account: { id: 3, number: "401BOUCH" },
          },
        ],
      },
    };
  if (/^\/exports\/(fecs|general_ledgers)\/\d+$/.test(path))
    return {
      status: 200,
      body: { id: 8801, status: "ready", file_url: "https://files.pennylane.example/export-demo.txt" },
    };
  return null;
}

/** Clients et factures de vente. */
function ventes(path: string): Reponse | null {
  if (path === "/customers")
    return {
      status: 200,
      body: {
        has_more: false,
        next_cursor: null,
        items: [
          { id: 1, name: "Société Événements Démo", customer_type: "company", emails: ["compta@evenements.example"] },
          { id: 2, name: "Marie Démo", customer_type: "individual", emails: [] },
        ],
      },
    };
  if (path === "/customer_invoices")
    return {
      status: 200,
      body: {
        has_more: false,
        next_cursor: null,
        items: [
          {
            id: 7001,
            invoice_number: "PL-C-001",
            label: "Privatisation démo",
            date: ilYA(12),
            deadline: ilYA(-18),
            amount: "2400.00",
            currency_amount_before_tax: "2000.00",
            remaining_amount_with_tax: "2400.00",
            status: "upcoming",
            paid: false,
            currency: "EUR",
            customer: { id: 1 },
          },
        ],
      },
    };
  return null;
}

/** Comptes bancaires et mouvements. */
function banque(path: string): Reponse | null {
  if (path === "/transactions")
    return {
      status: 200,
      body: {
        has_more: false,
        next_cursor: null,
        items: [
          {
            id: 5001,
            date: ilYA(3),
            label: "REMISE CARTE CB DEMO",
            amount: "1845.30",
            bank_account: { id: 31 },
            categories: [],
          },
          {
            id: 5002,
            date: ilYA(8),
            label: "PRLV SEPA BOUCHERIE DEMO",
            amount: "-1250.00",
            attachment_required: true,
            bank_account: { id: 31 },
            supplier: { id: 2 },
            categories: [],
          },
          {
            id: 5003,
            date: ilYA(10),
            label: "PRLV URSSAF",
            amount: "-2310.00",
            bank_account: { id: 31 },
            categories: [{ id: 1, label: "Charges sociales" }],
          },
          {
            id: 5004,
            date: ilYA(12),
            label: "VIR LOYER SCI DEMO",
            amount: "-3200.00",
            attachment_required: true,
            bank_account: { id: 31 },
            categories: [],
          },
        ],
      },
    };
  if (/^\/transactions\/\d+\/matched_invoices$/.test(path))
    return { status: 200, body: { has_more: false, next_cursor: null, items: [] } };
  if (path === "/bank_accounts")
    return {
      status: 200,
      body: {
        has_more: false,
        next_cursor: null,
        items: [{ id: 31, name: "Compte courant démo", currency: "EUR", balance: "18450.25" }],
      },
    };
  return null;
}

function lire(path: string, token: string, params: Record<string, string>): Reponse {
  const one = /^\/supplier_invoices\/(\d+)$/.exec(path);
  if (one) {
    const page = (cursor?: string) =>
      (lire("/supplier_invoices", token, cursor ? { cursor } : {}).body as { items?: Record<string, unknown>[] })
        .items ?? [];
    const it = [...page(), ...page("page2")].find((x) => String(x.id) === one[1]);
    return it ? { status: 200, body: it } : { status: 404, body: {} };
  }
  if (token === "refuse") return { status: 401, body: { error: "unauthorized" } };
  if (path === "/me")
    return {
      status: 200,
      body: {
        user: { id: 1, first_name: "Démo", last_name: "ALTAIR", locale: "fr" },
        company: { id: 4242, name: "Société de démonstration" },
      },
    };
  return (
    facturesAchat(path, params) ??
    achats(path) ??
    reglements(path) ??
    comptabilite(path, params) ??
    ventes(path) ??
    banque(path) ?? { status: 404, body: {} }
  );
}

export const fetcherFictif: Fetcher = async (url, init) => {
  const u = new URL(url);
  // Écritures en mode fictif : jamais de réseau, acceptées telles quelles.
  if (init.method === "PUT" || init.method === "POST" || init.method === "DELETE") {
    const path = u.pathname;
    const empty =
      init.method === "DELETE" ||
      /\/(payment_status|linked_purchase_requests|matched_transactions|send_by_email|mark_as_paid)$/.test(path);
    const today = new Date().toISOString().slice(0, 10);
    const body = /\/file_attachments$/.test(path)
      ? { id: 7001, filename: "bon.pdf" }
      : /\/purchase_requests\/imports$/.test(path)
        ? { id: 8001, status: "approved", linked_invoices: [] }
        : /\/supplier_invoices\/import$/.test(path)
          ? {
              id: 9101,
              invoice_number: "DEPOT-1",
              label: "Facture déposée depuis ALTAIR",
              date: today,
              deadline: today,
              currency: "EUR",
              amount: "120.00",
              currency_amount_before_tax: "100.00",
              payment_status: "to_be_paid",
              remaining_amount_with_tax: "120.00",
              accounting_status: "draft",
              supplier: { id: 1 },
            }
          : /\/suppliers$/.test(path)
            ? { id: 601, name: "Nouveau fournisseur" }
            : /\/customers$/.test(path)
              ? { id: 651, name: "Nouveau client" }
              : /\/customer_invoices$/.test(path)
                ? { id: 7101, invoice_number: null, status: "draft", draft: true, date: today, deadline: today }
                : /\/exports\/(fecs|general_ledgers)$/.test(path)
                  ? { id: 8801, status: "pending" }
                  : /\/customer_invoices\/\d+\/finalize$/.test(path)
                    ? { id: 7101, invoice_number: "F-DEMO-0002", status: "upcoming", draft: false }
                    : /\/categories$/.test(path)
                      ? []
                      : {};
    return {
      status: empty
        ? 204
        : /\/(file_attachments|imports|import|suppliers|customers|customer_invoices)$/.test(path)
          ? 201
          : 200,
      headers: { get: () => null },
      text: async () => (empty ? "" : JSON.stringify(body)),
    };
  }
  const { status, body } = lire(
    u.pathname.replace(/^.*\/api\/external\/v2/, ""),
    init.headers.Authorization!.replace(/^Bearer /, ""),
    Object.fromEntries(u.searchParams),
  );
  return { status, headers: { get: () => null }, text: async () => JSON.stringify(body) };
};
