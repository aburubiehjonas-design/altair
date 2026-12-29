import { readFileSync } from "node:fs";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import * as schema from "@/lib/db/schema";

/**
 * Tour 181 (C12-360) : plusieurs gestes énumèrent à la main les tables rattachées à une fiche (« a-t-elle déjà servi ? »,
 * réunion de deux clients, suppression d'un fournisseur ou d'un matériel). Une table ajoutée au schéma doit y entrer, ou être
 * écartée ici avec la raison ; sinon le geste l'oublie sans rien dire. Même principe que `textes-libres-effaces.test.ts`.
 */
const TABLES = Object.values(schema as Record<string, unknown>).filter((v): v is PgTable => v instanceof PgTable);
const camel = (s: string) => s.replace(/_(\w)/g, (_, c: string) => c.toUpperCase());

/** Tables qui désignent `parent`. */
const liees = (parent: string) =>
  TABLES.map((t) => getTableConfig(t))
    .filter((c) => c.foreignKeys.some((k) => getTableConfig(k.reference().foreignTable).name === parent))
    .map((c) => c.name)
    .filter((n) => n !== parent)
    .sort();

/** Corps d'une fonction ou d'une liste : du début donné jusqu'à la première ligne qui ferme au bord. */
function corps(fichier: string, debut: string): string {
  const code = readFileSync(`src/lib/services/${fichier}`, "utf8");
  const i = code.indexOf(debut);
  expect(i, `${fichier} : « ${debut} » introuvable`).toBeGreaterThanOrEqual(0);
  return code.slice(i, code.indexOf("\n}", i));
}

type Liste = { geste: string; parent: string; code: () => string; ecartees: Record<string, string> };
const DONNEES_FOURNISSEUR = {
  supplier_offers: "sa mercuriale : effacée avec lui, ou regardée à part",
  catalog_price_changes: "historique de ses prix, part avec la mercuriale",
  supplier_logos: "son logo, part avec lui",
  supplier_customer_refs: "numéros client, partent avec lui",
  supplier_payment_notices: "garde le nom du fournisseur en toutes lettres",
  price_list_mail_results: "trace de lecture d'un e-mail, sans donnée du restaurant",
  credit_request_receipts: "suit une demande d'avoir, déjà comptée",
};
const LISTES: Liste[] = [
  {
    geste: "réunir deux fiches client",
    parent: "customers",
    code: () =>
      corps("reservations/customers-doublons.ts", "export async function mergeCustomers") +
      corps("reservations/customers-doublons.ts", "async function moveLoyaltyCards"),
    ecartees: {},
  },
  {
    geste: "supprimer un fournisseur",
    parent: "suppliers",
    code: () => readFileSync("src/lib/services/purchasing/supplier-deletion.ts", "utf8"),
    ecartees: {
      supplier_payment_notices: DONNEES_FOURNISSEUR.supplier_payment_notices,
      price_list_mail_results: DONNEES_FOURNISSEUR.price_list_mail_results,
      credit_request_receipts: DONNEES_FOURNISSEUR.credit_request_receipts,
    },
  },
  {
    geste: "le fournisseur a-t-il déjà servi",
    parent: "suppliers",
    code: () => corps("purchasing/deja-servi.ts", "export async function supplierHasHistory"),
    ecartees: {
      ...DONNEES_FOURNISSEUR,
      purchase_items: "fournisseur principal d'un produit, posé par le catalogue lui-même",
      purchase_order_groups: "regroupe des commandes, déjà comptées",
    },
  },
  {
    geste: "le produit a-t-il déjà servi",
    parent: "purchase_items",
    code: () => corps("purchasing/deja-servi.ts", "export async function itemHasHistory"),
    ecartees: {
      supplier_offers: "ses prix : regardés à part par chaque appelant",
      catalog_price_changes: "historique de prix écrit par le catalogue lui-même",
      invoice_label_links: "correspondance de libellé, sans ligne de facture",
      pennylane_item_prices: "copie d'un prix lu dans Pennylane",
      media_assets: "photo du produit",
    },
  },
  {
    geste: "prévenir avant de changer l'unité d'un produit",
    parent: "purchase_items",
    code: () => corps("purchasing/products.ts", "async function usageCount"),
    ecartees: {
      invoice_label_links: "aucune quantité",
      pennylane_item_prices: "copie d'un prix lu dans Pennylane, relue à chaque passage",
      media_assets: "photo du produit",
      order_template_lines: "nombre de colis, remis au bon colis à l'enregistrement",
      trace_labels: "aucune quantité dans l'unité du produit",
      kitchen_labels: "aucune quantité dans l'unité du produit",
    },
  },
  {
    geste: "retirer un matériel",
    parent: "equipment",
    code: () => readFileSync("src/lib/services/haccp/haccp-materiel.ts", "utf8"),
    ecartees: {},
  },
];

describe("listes de tables écrites à la main", () => {
  it.each(LISTES)("$geste : aucune table oubliée", ({ geste, parent, code, ecartees }) => {
    const noms = liees(parent);
    expect(noms.length).toBeGreaterThan(5);
    const source = code();
    const nommee = (t: string) => new RegExp(`\\b(${t}|schema\\.${camel(t)})\\b`).test(source);
    expect(
      noms.filter((t) => !nommee(t) && !(t in ecartees)),
      `${geste} : à ajouter au geste, ou à écarter ici avec la raison`,
    ).toEqual([]);
    // Une exception qui ne sert plus (table disparue ou désormais nommée) est retirée.
    expect(Object.keys(ecartees).filter((t) => !noms.includes(t) || nommee(t))).toEqual([]);
  });
});
