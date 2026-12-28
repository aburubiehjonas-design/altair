/** Import des ventes, format v2 : colonnes, documentation, types et lecture d'une cellule (voir `sales-csv-v2.ts`). */
import Papa from "papaparse";
import { MAX_IMPORT_COLUMNS } from "@/lib/imports/csv-records";
import { D, Money, fromTTC, normalizeLabelKey, FinancialInputError } from "@/lib/finance";
import { HEADER_ALIASES, normalizeHeader, parseDate, type ImportIssue, type ParsedSaleRow } from "./sales-csv";
import { montantsDuFichier } from "@/lib/format/milliers";
import { parisDate, parisHHMM } from "@/lib/team/clock";
import { valeurDe } from "@/lib/format/dictionnaire";

export const SALES_CHANNELS = ["sur_place", "emporter", "livraison", "click_collect", "autre"] as const;
export type SalesChannel = (typeof SALES_CHANNELS)[number];

/** Colonnes propres au format v2. Seule `type_ligne` déclenche la détection automatique du v2 (`sales-format.ts`). */
export const V2_ONLY_COLUMNS = [
  "type_ligne",
  "ligne",
  "heure",
  "service",
  "produit",
  "code_article",
  "quantite",
  "serveur",
  "table",
  "canal",
  "remise_ttc",
  "offert_ttc",
] as const;
export type V2Column = (typeof V2_ONLY_COLUMNS)[number];

export const V2_HEADER_ALIASES: Record<string, V2Column> = {
  type_ligne: "type_ligne",
  type_de_ligne: "type_ligne",
  ligne: "ligne",
  numero_ligne: "ligne",
  id_ligne: "ligne",
  ligne_ticket: "ligne",
  heure: "heure",
  heure_vente: "heure",
  horaire: "heure",
  service: "service",
  produit: "produit",
  article: "produit",
  designation: "produit",
  libelle_produit: "produit",
  code_article: "code_article",
  code_produit: "code_article",
  ref_article: "code_article",
  reference_article: "code_article",
  sku: "code_article",
  plu: "code_article",
  quantite: "quantite",
  qte: "quantite",
  qty: "quantite",
  serveur: "serveur",
  vendeur: "serveur",
  table: "table",
  numero_table: "table",
  n_table: "table",
  canal: "canal",
  canal_vente: "canal",
  mode_vente: "canal",
  remise_ttc: "remise_ttc",
  remise: "remise_ttc",
  offert_ttc: "offert_ttc",
  offert: "offert_ttc",
  offerts: "offert_ttc",
};

export interface SalesColumnDoc {
  name: string;
  required: "oui" | "non" | "article" | "paiement";
  description: string;
  example: string;
}

/** Documentation des colonnes v2 : sert au modèle téléchargeable ET au tableau de la page Ventes. */
export const SALES_V2_COLUMNS: readonly SalesColumnDoc[] = [
  {
    name: "type_ligne",
    required: "non",
    description:
      "« article » (par défaut si vide) ou « paiement ». Une ligne de paiement indique comment le ticket a été réglé ; elle n'ajoute rien au chiffre d'affaires. Sa présence fait reconnaître le fichier comme v2 en détection automatique.",
    example: "article",
  },
  {
    name: "date",
    required: "oui",
    description:
      "Date de service AAAA-MM-JJ ou JJ/MM/AAAA, éventuellement suivie de l'heure (« 2026-11-02 12:31 »). Une vente à 00:30 reste sur la journée de la veille si la caisse l'exporte ainsi.",
    example: "2026-11-02",
  },
  {
    name: "heure",
    required: "non",
    description: "Heure de la vente : 12:31, 9:05, 12:31:40 ou 12h31 (0 à 23 h).",
    example: "12:31",
  },
  {
    name: "reference",
    required: "oui",
    description:
      "Numéro de ticket (le même sur toutes les lignes du ticket). Sert au nombre de tickets et au ticket moyen.",
    example: "T-000123",
  },
  {
    name: "ligne",
    required: "non",
    description: "Identifiant de la ligne dans le ticket : permet deux articles identiques sur le même ticket.",
    example: "1",
  },
  {
    name: "service",
    required: "non",
    description:
      "Service tel que noté par la caisse (Midi, Soir, Brunch…). Si absent, ALTAIR le déduit de l'heure selon les horaires réglés dans Réglages › Modules, « Familles et services ».",
    example: "Midi",
  },
  {
    name: "canal",
    required: "non",
    description: "Sur place, à emporter, livraison, click and collect ou autre.",
    example: "sur place",
  },
  {
    name: "serveur",
    required: "non",
    description: "Prénom ou code du serveur (donnée personnelle : visible avec le droit Équipe).",
    example: "Julie",
  },
  { name: "table", required: "non", description: "Numéro ou nom de la table.", example: "12" },
  {
    name: "categorie",
    required: "non",
    description:
      "Catégorie de la caisse (Cuisine, Boissons…). Les familles de reporting se règlent dans Réglages › Modules, « Familles et services ».",
    example: "Cuisine",
  },
  {
    name: "produit",
    required: "non",
    description: "Nom de l'article vendu (120 caractères max.).",
    example: "Plat du jour",
  },
  {
    name: "code_article",
    required: "non",
    description:
      "Code de l'article dans la caisse (60 caractères max.). Facultatif : il garde l'association à la fiche technique même si le libellé change en caisse.",
    example: "PLT-012",
  },
  {
    name: "quantite",
    required: "non",
    description: "Quantité vendue, 3 décimales au plus, différente de 0 (négative pour un retour).",
    example: "2",
  },
  {
    name: "montant_ttc",
    required: "oui",
    description:
      "Montant encaissé TTC de la ligne, NET de remise et d'offert. Sur une ligne de paiement : montant réglé avec ce moyen.",
    example: "29,00",
  },
  {
    name: "taux_tva",
    required: "article",
    description: "Taux de TVA de l'article (20, 10, 5,5, 2,1 ou 0). Interdit sur une ligne de paiement.",
    example: "10",
  },
  {
    name: "montant_ht",
    required: "non",
    description: "Contrôle de cohérence : HT recalculé depuis le TTC, à 1 centime près.",
    example: "26,36",
  },
  {
    name: "remise_ttc",
    required: "non",
    description:
      "Remise accordée sur la ligne (≥ 0), en information : elle est déjà déduite de montant_ttc. Cellule vide = aucune remise.",
    example: "2,00",
  },
  {
    name: "offert_ttc",
    required: "non",
    description:
      "Valeur offerte au prix de la carte (≥ 0) ; montant_ttc vaut alors en général 0. Cellule vide = rien d'offert.",
    example: "6,50",
  },
  {
    name: "couverts",
    required: "non",
    description:
      "Couverts du ticket : à répéter sur chaque ligne ou à porter sur une seule. Deux valeurs différentes sur un même ticket sont refusées.",
    example: "2",
  },
  {
    name: "mode_paiement",
    required: "paiement",
    description:
      "Moyen de paiement. Obligatoire sur une ligne de paiement ; sur un article, ignoré si le ticket a des lignes de paiement.",
    example: "CB",
  },
];

export const SALES_V2_TEMPLATE_EXAMPLE =
  "type_ligne;date;heure;reference;ligne;service;canal;serveur;table;categorie;produit;code_article;quantite;montant_ttc;taux_tva;montant_ht;remise_ttc;offert_ttc;couverts;mode_paiement\n" +
  "article;2026-11-02;12:31;T-000123;1;Midi;sur place;Julie;12;Cuisine;Plat du jour;PLT-012;2;29,00;10;26,36;0;0;2;\n" +
  "article;2026-11-02;12:31;T-000123;2;Midi;sur place;Julie;12;Boissons;Verre de vin;;2;10,00;20;8,33;2,00;0;;\n" +
  "article;2026-11-02;12:31;T-000123;3;Midi;sur place;Julie;12;Desserts;Café gourmand;;1;0,00;10;0,00;0;6,50;;\n" +
  "paiement;2026-11-02;;T-000123;;;;;;;;;;30,00;;;;;;CB\n" +
  "paiement;2026-11-02;;T-000123;;;;;;;;;;9,00;;;;;;Espèces\n" +
  "article;2026-11-02;19:05;T-000124;1;Soir;à emporter;Marc;;Cuisine;Burger;;1;14,50;10;13,18;;;1;CB\n";

export interface ParsedSaleRowV2 extends ParsedSaleRow {
  formatVersion: 2;
  lineRef: string | null;
  /** « HH:MM:SS » ou null */
  soldTime: string | null;
  service: string | null;
  product: string | null;
  /** Code article de la caisse (K-117) ou null. */
  productCode: string | null;
  /** décimal à 3 décimales ou null */
  quantity: string | null;
  serverName: string | null;
  tableLabel: string | null;
  channel: SalesChannel | null;
  discountTtc: string | null;
  compTtc: string | null;
}

export interface ParsedPaymentRow {
  line: number;
  businessDate: string;
  ticketRef: string;
  method: string;
  amountTtc: string;
  rowHash: string;
}

export interface ParseResultV2 {
  rows: ParsedSaleRowV2[];
  payments: ParsedPaymentRow[];
  errors: ImportIssue[];
  warnings: ImportIssue[];
  fileSha256: string;
  delimiter: string;
  totals: { ht: string; ttc: string; vat: string; rows: number };
  /** Colonnes v2 présentes dans le fichier (inscrites au journal d'audit). */
  enrichedColumns: string[];
}

const CHANNEL_ALIASES: Record<string, SalesChannel> = {
  "sur place": "sur_place",
  sp: "sur_place",
  salle: "sur_place",
  "en salle": "sur_place",
  "dine in": "sur_place",
  "a emporter": "emporter",
  emporter: "emporter",
  "take away": "emporter",
  takeaway: "emporter",
  "vente a emporter": "emporter",
  livraison: "livraison",
  delivery: "livraison",
  "click and collect": "click_collect",
  "click & collect": "click_collect",
  "click collect": "click_collect",
  "click n collect": "click_collect",
  autre: "autre",
};

export function parseChannel(raw: string): SalesChannel {
  const c = valeurDe(CHANNEL_ALIASES, normalizeLabelKey(raw));
  if (!c)
    throw new FinancialInputError(
      `canal inconnu « ${raw} » (valeurs acceptées : sur place, à emporter, livraison, click and collect, autre)`,
    );
  return c;
}

/** Heure d'horloge → « HH:MM:SS ». Accepte H:MM, HH:MM, HH:MM:SS et 12h30. */
export function parseClockTime(raw: string): string {
  const m = /^(\d{1,2})(?::|h|H)(\d{2})(?::(\d{2}))?$/.exec(raw.trim());
  if (!m) throw new FinancialInputError(`heure invalide « ${raw} » (attendu HH:MM, ex. 12:30 ou 12h30)`);
  const [h, mi, se] = [Number(m[1]), Number(m[2]), m[3] === undefined ? 0 : Number(m[3])];
  if (h > 23 || mi > 59 || se > 59) throw new FinancialInputError(`heure inexistante « ${raw} » (0:00 à 23:59)`);
  return `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}:${String(se).padStart(2, "0")}`;
}

/**
 * Date éventuellement suivie d'une heure (« 2026-11-02 12:31 », « 02/11/2026 12h31 », « 2026-11-02T12:31:00 »). Un horodatage
 * international (« 2026-11-02T11:31:00.000Z », « …+01:00 ») est ramené à l'heure de Paris (C19-083) ; les fractions de
 * seconde sont ignorées.
 */
export function parseDateTime(raw: string): { date: string; time: string | null } {
  const s = raw.trim().slice(0, 60);
  const m = /^(\S+?)(?:[ T]+(\S+))?$/.exec(s);
  if (!m || !m[2]) return { date: parseDate(s), time: null };
  const iso = /^(\d{2}:\d{2}(?::\d{2})?)(?:\.\d{1,9})?(Z|[+-]\d{2}:?\d{2})?$/i.exec(m[2]);
  const date = parseDate(m[1]!);
  const time = parseClockTime(iso ? iso[1]! : m[2]);
  const zone = iso?.[2];
  if (!zone) return { date, time };
  const offset = /^z$/i.test(zone) ? "Z" : `${zone.slice(0, 3)}:${zone.slice(-2)}`;
  const at = new Date(`${date}T${time}${offset}`);
  if (Number.isNaN(at.getTime())) throw new FinancialInputError(`décalage horaire invalide « ${raw} »`);
  return { date: parisDate(at), time: `${parisHHMM(at)}:${time.slice(6)}` };
}

export const euro = (m: Money) => `${m.toFixed().replace(".", ",")} €`;

export const V2_HEADERS: Record<string, string> = { ...HEADER_ALIASES, ...V2_HEADER_ALIASES };

/** Colonnes d'en-tête (normalisées et ramenées aux noms canoniques), pour la détection de format. */
export function canonicalHeaders(content: string): string[] {
  const text = content.replace(/^﻿/, "");
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const parsed = Papa.parse<string[]>(firstLine, { delimitersToGuess: [";", ",", "\t"] });
  return (parsed.data[0] ?? [])
    .slice(0, MAX_IMPORT_COLUMNS)
    .map((h) => valeurDe(V2_HEADERS, normalizeHeader(h)) ?? normalizeHeader(h));
}

export const LIMITS: Partial<Record<V2Column, number>> = {
  ligne: 40,
  service: 40,
  produit: 120,
  code_article: 60,
  serveur: 80,
  table: 20,
};

export interface Draft {
  line: number;
  kind: "article" | "payment";
  businessDate: string;
  ticketRef: string;
  // article
  category: string | null;
  breakdown: ReturnType<typeof fromTTC> | null;
  coversRaw: number | null;
  paymentMethod: string | null;
  lineRef: string | null;
  soldTime: string | null;
  service: string | null;
  product: string | null;
  productCode: string | null;
  quantity: D | null;
  serverName: string | null;
  tableLabel: string | null;
  channel: SalesChannel | null;
  discount: Money | null;
  comp: Money | null;
  // paiement
  amount: Money | null;
}

/** Ce que la lecture d'un fichier garde d'une ligne à l'autre. */
export interface Lecture {
  opts: { today?: string; mappedExport?: boolean };
  errors: ImportIssue[];
  warnings: ImportIssue[];
  drafts: Draft[];
  /** Tickets dont une ligne est refusée : le contrôle des paiements y serait faux (ligne manquante), il est sauté. */
  failedTickets: Set<string>;
  has: (colonne: string) => boolean;
  /** Montant du fichier, séparateur de milliers compris. */
  montant: ReturnType<typeof montantsDuFichier>;
}
