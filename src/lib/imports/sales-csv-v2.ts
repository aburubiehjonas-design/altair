/**
 * Import des ventes — format pivot enrichi ALTAIR v2 (`csv_altair_v2`, v0.83, règle FIN-SALES-002).
 *
 * Une ligne par article vendu, plus des lignes de paiement facultatives (`type_ligne = paiement`). Ce format est un
 * format pivot ALTAIR : il ne décrit PAS l'export natif de Cashpad, qui n'a pas été analysé (K-008, K-113). Cashpad
 * reste la caisse officielle ; ALTAIR n'importe que des copies et ne modifie jamais ses données fiscales.
 *
 * Règles clés :
 *  - `montant_ttc` est l'encaissé NET (après remise et offert) : c'est lui qui fait le chiffre d'affaires ;
 *  - `remise_ttc` et `offert_ttc` sont des informations de gestion, jamais retirées une seconde fois du CA ;
 *  - `reference` est le numéro de ticket au sens strict ; `ligne` distingue deux articles identiques d'un même ticket ;
 *  - `couverts` est une donnée par ticket (stockée une seule fois, sur la première ligne article) ;
 *  - les lignes de paiement sont hors CA et leur somme doit égaler le TTC du ticket au centime près ;
 *  - colonne absente → NULL (« non fourni ») ; cellule vide → NULL, sauf remise et offert (0,00 = aucune remise).
 */
import Papa from "papaparse";
import { MAX_IMPORT_COLUMNS, parseCsvRecords } from "@/lib/imports/csv-records";
import { D, Money, fromTTC, normalizeLabelKey, parseVatRate, FinancialInputError } from "@/lib/finance";
import {
  HEADER_ALIASES,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  montantsEcrits,
  normalizeHeader,
  parseCovers,
  parseDate,
  parseFrenchDecimal,
  sha256,
  v1RowHash,
  type ImportIssue,
  type ParsedSaleRow,
} from "./sales-csv";
import { montantsDuFichier } from "@/lib/format/milliers";
import { parisDate, parisHHMM } from "@/lib/team/clock";
import { valeurDe } from "@/lib/format/dictionnaire";
import { LIGNES_PAR_ETAPE, dUnTrait, type Etapes } from "./par-etapes";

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
type V2Column = (typeof V2_ONLY_COLUMNS)[number];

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
      "Service tel que noté par la caisse (Midi, Soir, Brunch…). Si absent, ALTAIR le déduit de l'heure selon les horaires réglés dans Ventes › Réglages.",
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
      "Catégorie de la caisse (Cuisine, Boissons…). Les familles de reporting se règlent dans Ventes › Réglages.",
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

const euro = (m: Money) => `${m.toFixed().replace(".", ",")} €`;

const V2_HEADERS: Record<string, string> = { ...HEADER_ALIASES, ...V2_HEADER_ALIASES };

/** Colonnes d'en-tête (normalisées et ramenées aux noms canoniques), pour la détection de format. */
export function canonicalHeaders(content: string): string[] {
  const text = content.replace(/^﻿/, "");
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const parsed = Papa.parse<string[]>(firstLine, { delimitersToGuess: [";", ",", "\t"] });
  return (parsed.data[0] ?? [])
    .slice(0, MAX_IMPORT_COLUMNS)
    .map((h) => valeurDe(V2_HEADERS, normalizeHeader(h)) ?? normalizeHeader(h));
}

const LIMITS: Partial<Record<V2Column, number>> = {
  ligne: 40,
  service: 40,
  produit: 120,
  code_article: 60,
  serveur: 80,
  table: 20,
};

interface Draft {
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

export function parseSalesCsvV2(content: string, opts: { today?: string; mappedExport?: boolean } = {}): ParseResultV2 {
  return dUnTrait(etapesSalesCsvV2(content, opts));
}

/** La même lecture, en étapes : voir `par-etapes`. */
export function* etapesSalesCsvV2(
  content: string,
  opts: { today?: string; mappedExport?: boolean } = {},
): Etapes<ParseResultV2> {
  const errors: ImportIssue[] = [];
  const warnings: ImportIssue[] = [];
  const text = content.replace(/^﻿/, "");
  const fileSha256 = sha256(text);
  const zero = { ht: "0.00", ttc: "0.00", vat: "0.00", rows: 0 };
  const empty = (delimiter = ";", enrichedColumns: string[] = []): ParseResultV2 => ({
    rows: [],
    payments: [],
    errors,
    warnings,
    fileSha256,
    delimiter,
    totals: zero,
    enrichedColumns,
  });

  if (Buffer.byteLength(text, "utf8") > MAX_IMPORT_BYTES) {
    errors.push({ line: 0, message: "Fichier trop volumineux (5 Mo maximum)." });
    return empty();
  }
  const parsed = parseCsvRecords(text, errors, {
    delimitersToGuess: [";", ",", "\t"],
    transformHeader: (h) => valeurDe(V2_HEADERS, normalizeHeader(h)) ?? `__unknown__${normalizeHeader(h)}`,
  });
  if (!parsed) return empty();
  const delimiter = parsed.meta.delimiter || ";";
  for (const e of parsed.errors) errors.push({ line: (e.row ?? 0) + 2, message: `Structure CSV : ${e.message}` });

  const fields = parsed.meta.fields ?? [];
  const has = (c: string) => fields.includes(c);
  const enrichedColumns = V2_ONLY_COLUMNS.filter((c) => has(c));
  for (const req of ["date", "reference", "montant_ttc", "taux_tva"] as const) {
    if (!has(req)) errors.push({ line: 1, column: req, message: `Colonne obligatoire absente : ${req}` });
  }
  for (const f of fields)
    if (f.startsWith("__unknown__"))
      warnings.push({ line: 1, column: f.slice(11), message: `Colonne ignorée : ${f.slice(11)}` });
  if (errors.length) return empty(delimiter, enrichedColumns);
  if (parsed.data.length === 0) {
    errors.push({ line: 0, message: "Le fichier ne contient aucune ligne de vente." });
    return empty(delimiter, enrichedColumns);
  }
  if (parsed.data.length > MAX_IMPORT_ROWS) {
    errors.push({ line: 0, message: `Trop de lignes (${parsed.data.length}). Maximum ${MAX_IMPORT_ROWS} par import.` });
    return empty(delimiter, enrichedColumns);
  }

  const drafts: Draft[] = [];
  /** Tickets dont une ligne est refusée : le contrôle des paiements y serait faux (ligne manquante), il est sauté. */
  const failedTickets = new Set<string>();
  const montant = montantsDuFichier(
    montantsEcrits(parsed.data, ["montant_ttc", "montant_ht", "remise_ttc", "offert_ttc"]),
  );
  const lireLigne = (r: (typeof parsed.data)[number], idx: number) => {
    const line = idx + 2;
    const rowErrors: ImportIssue[] = [];
    const err = (column: string | undefined, message: string) =>
      rowErrors.push({ line, ...(column ? { column } : {}), message });
    const get = (k: string) => (r[k] ?? "").toString().trim();
    const text = (k: V2Column): string | null => {
      const v = get(k);
      if (!v) return null;
      const max = LIMITS[k];
      if (max && v.length > max) {
        err(k, `${k} trop long (${max} caractères max.)`);
        return null;
      }
      return v;
    };

    // Type de ligne
    const rawType = normalizeLabelKey(get("type_ligne"));
    let kind: Draft["kind"] = "article";
    if (rawType === "" || rawType === "article" || rawType === "vente") kind = "article";
    else if (rawType === "paiement" || rawType === "reglement") kind = "payment";
    else err("type_ligne", `type de ligne inconnu « ${get("type_ligne")} » (attendu : article ou paiement)`);

    // Date (et éventuellement heure)
    let businessDate = "";
    let timeFromDate: string | null = null;
    try {
      const dt = parseDateTime(get("date"));
      businessDate = dt.date;
      timeFromDate = dt.time;
    } catch (e) {
      err("date", (e as Error).message);
    }
    if (businessDate && opts.today && businessDate > opts.today)
      err("date", `date future « ${businessDate.split("-").reverse().join("/")} »`);
    const ticketRef = get("reference");
    if (!ticketRef) err("reference", "référence (numéro de ticket) obligatoire");
    const markFailed = () => {
      if (businessDate && ticketRef) failedTickets.add(`${businessDate}|${ticketRef}`);
    };
    if (ticketRef.length > 120) err("reference", "référence trop longue (120 caractères max.)");

    if (kind === "payment") {
      for (const c of [
        "taux_tva",
        "montant_ht",
        "produit",
        "code_article",
        "quantite",
        "remise_ttc",
        "offert_ttc",
        "couverts",
      ] as const) {
        if (get(c)) err(c, `colonne « ${c} » interdite sur une ligne de paiement`);
      }
      const method = get("mode_paiement");
      if (!method) err("mode_paiement", "mode de paiement obligatoire sur une ligne de paiement");
      else if (method.length > 40) err("mode_paiement", "mode de paiement trop long (40 caractères max.)");
      let amount: Money | null = null;
      try {
        amount = Money.of(parseFrenchDecimal(montant(get("montant_ttc")))).round();
      } catch (e) {
        err("montant_ttc", (e as Error).message);
      }
      if (rowErrors.length) {
        errors.push(...rowErrors);
        markFailed();
        return;
      }
      drafts.push({
        line,
        kind,
        businessDate,
        ticketRef,
        category: null,
        breakdown: null,
        coversRaw: null,
        paymentMethod: method,
        lineRef: null,
        soldTime: null,
        service: null,
        product: null,
        productCode: null,
        quantity: null,
        serverName: null,
        tableLabel: null,
        channel: null,
        discount: null,
        comp: null,
        amount,
      });
      return;
    }

    // Article
    let breakdown: ReturnType<typeof fromTTC> | null = null;
    let rate: D | null = null;
    let amount: Money | null = null;
    try {
      rate = parseVatRate(get("taux_tva"));
    } catch (e) {
      err("taux_tva", (e as Error).message);
    }
    try {
      amount = Money.of(parseFrenchDecimal(montant(get("montant_ttc"))));
    } catch (e) {
      err("montant_ttc", (e as Error).message);
    }
    if (rate && amount) breakdown = fromTTC(amount, rate);
    if (breakdown && get("montant_ht")) {
      try {
        const declared = Money.of(parseFrenchDecimal(montant(get("montant_ht")))).round();
        const diff = declared.sub(breakdown.ht).amount.abs();
        if (diff.greaterThan(new D("0.01"))) {
          err(
            "montant_ht",
            `incohérence HT/TTC : HT déclaré ${declared.toFixed()} ≠ HT recalculé ${breakdown.ht.toFixed()}`,
          );
        } else if (!diff.isZero()) {
          breakdown = { ...breakdown, ht: declared, vat: breakdown.ttc.sub(declared) };
          warnings.push({
            line,
            column: "montant_ht",
            message: "écart d'arrondi de 0,01 € : HT de la source conservé",
          });
        }
      } catch (e) {
        err("montant_ht", (e as Error).message);
      }
    }
    let coversRaw: number | null = null;
    if (get("couverts")) {
      const c = parseCovers(get("couverts"));
      if (c === null) err("couverts", `nombre de couverts invalide « ${get("couverts")} »`);
      else coversRaw = c;
    }
    let soldTime: string | null = null;
    if (get("heure")) {
      try {
        soldTime = parseClockTime(get("heure"));
      } catch (e) {
        err("heure", (e as Error).message);
      }
      if (soldTime && timeFromDate && soldTime.slice(0, 5) !== timeFromDate.slice(0, 5)) {
        err(
          "heure",
          `heure « ${get("heure")} » différente de l'heure portée par la date (${timeFromDate.slice(0, 5)})`,
        );
      }
    } else soldTime = timeFromDate;

    let quantity: D | null = null;
    if (get("quantite")) {
      try {
        const q = new D(parseFrenchDecimal(get("quantite")));
        if (q.decimalPlaces() > 3) err("quantite", `quantité « ${get("quantite")} » : 3 décimales au plus`);
        else if (q.isZero())
          err("quantite", "quantité nulle interdite (supprimez la ligne ou indiquez la quantité vendue)");
        else if (q.abs().greaterThan(100_000)) err("quantite", "quantité hors limites (100 000 au plus)");
        else quantity = q;
      } catch {
        err("quantite", `quantité invalide « ${get("quantite")} »`);
      }
    }
    const money = (k: "remise_ttc" | "offert_ttc", label: string): Money | null => {
      if (!has(k)) return null; // colonne absente : non fourni
      if (!get(k)) return Money.zero(); // cellule vide : aucune remise / rien d'offert
      try {
        const m = Money.of(parseFrenchDecimal(montant(get(k)))).round();
        if (m.isNegative()) {
          err(k, `${label} négatif « ${get(k)} » (indiquez la valeur accordée, positive)`);
          return null;
        }
        return m;
      } catch (e) {
        err(k, (e as Error).message);
        return null;
      }
    };
    const discount = money("remise_ttc", "montant de remise");
    const comp = money("offert_ttc", "montant offert");
    let channel: SalesChannel | null = null;
    if (get("canal")) {
      try {
        channel = parseChannel(get("canal"));
      } catch (e) {
        err("canal", (e as Error).message);
      }
    }
    const lineRef = text("ligne"),
      service = text("service"),
      product = text("produit"),
      productCode = text("code_article"),
      serverName = text("serveur"),
      tableLabel = text("table");
    const pm = get("mode_paiement");
    if (pm.length > 40) err("mode_paiement", "mode de paiement trop long (40 caractères max.)");

    if (rowErrors.length || !breakdown) {
      errors.push(...rowErrors);
      markFailed();
      return;
    }
    if (quantity && !breakdown.ttc.isZero() && quantity.isNegative() !== breakdown.ttc.isNegative()) {
      warnings.push({
        line,
        column: "quantite",
        message: "signe de la quantité opposé à celui du montant : à vérifier",
      });
    }
    drafts.push({
      line,
      kind,
      businessDate,
      ticketRef,
      category: get("categorie").slice(0, 80) || null,
      breakdown,
      coversRaw,
      paymentMethod: pm || null,
      lineRef,
      soldTime,
      service,
      product,
      productCode,
      quantity,
      serverName,
      tableLabel,
      channel,
      discount,
      comp,
      amount: null,
    });
  };
  for (const [idx, r] of parsed.data.entries()) {
    if (idx % LIGNES_PAR_ETAPE === LIGNES_PAR_ETAPE - 1) yield;
    lireLigne(r, idx);
  }

  // Contrôles par ticket (date de service + numéro de ticket)
  const tickets = new Map<string, { articles: Draft[]; payments: Draft[] }>();
  for (const d of drafts) {
    const k = `${d.businessDate}|${d.ticketRef}`;
    const t = tickets.get(k) ?? { articles: [], payments: [] };
    (d.kind === "article" ? t.articles : t.payments).push(d);
    tickets.set(k, t);
  }
  const coversByLine = new Map<number, number | null>();
  const ignoredMethod = new Set<number>();
  let etape = 0;
  for (const [key, t] of tickets) {
    if (++etape % LIGNES_PAR_ETAPE === 0) yield;
    // Couverts : une valeur par ticket
    const withCovers = t.articles.filter((a) => a.coversRaw !== null);
    const first = withCovers[0];
    const conflict = withCovers.find((a) => a.coversRaw !== first?.coversRaw);
    if (conflict) {
      errors.push({
        line: conflict.line,
        column: "couverts",
        message: `couverts ${conflict.coversRaw} ≠ ${first!.coversRaw} (ligne ${first!.line}) pour le même ticket « ${conflict.ticketRef} » : une seule valeur par ticket`,
      });
    }
    t.articles.forEach((a, i) => coversByLine.set(a.line, first ? (i === 0 ? first.coversRaw : 0) : null));

    // Ligne refusée dans ce ticket : l'import échoue déjà, pas de second message trompeur sur les paiements.
    if (t.payments.length && !failedTickets.has(key)) {
      const p0 = t.payments[0]!;
      if (!t.articles.length) {
        errors.push({
          line: p0.line,
          column: "reference",
          message: `paiement sans article : aucune ligne article pour le ticket « ${p0.ticketRef} » du ${p0.businessDate.split("-").reverse().join("/")} dans ce fichier`,
        });
        continue;
      }
      const paid = Money.sum(t.payments.map((p) => p.amount!));
      const due = Money.sum(t.articles.map((a) => a.breakdown!.ttc));
      if (!paid.round().equals(due.round())) {
        const lines = [...t.articles, ...t.payments].map((d) => d.line);
        errors.push({
          line: p0.line,
          column: "montant_ttc",
          message: `paiements ${euro(paid)} ≠ total du ticket ${euro(due)} (lignes ${Math.min(...lines)} à ${Math.max(...lines)})`,
        });
      }
      const withPm = t.articles.filter((a) => a.paymentMethod);
      if (withPm.length) {
        warnings.push({
          line: withPm[0]!.line,
          column: "mode_paiement",
          message: `ticket « ${p0.ticketRef} » : mode de paiement des articles ignoré, les lignes de paiement font foi`,
        });
        for (const a of withPm) ignoredMethod.add(a.line);
      }
    }
  }

  // Empreintes et doublons internes
  const rows: ParsedSaleRowV2[] = [];
  const payments: ParsedPaymentRow[] = [];
  const seen = new Map<string, { firstLine: number; count: number }>();
  const payOccurrence = new Map<string, number>();
  let ht = Money.zero(),
    ttc = Money.zero(),
    vat = Money.zero();
  for (const d of drafts) {
    if (++etape % LIGNES_PAR_ETAPE === 0) yield;
    if (d.kind === "payment") {
      const base = [d.businessDate, d.ticketRef, d.paymentMethod ?? "", d.amount!.toFixed()].join("|");
      const occ = (payOccurrence.get(base) ?? 0) + 1;
      payOccurrence.set(base, occ);
      payments.push({
        line: d.line,
        businessDate: d.businessDate,
        ticketRef: d.ticketRef,
        method: d.paymentMethod!,
        amountTtc: d.amount!.toFixed(),
        rowHash: sha256(`pay|${base}|${occ}`),
      });
      continue;
    }
    const b = d.breakdown!;
    const paymentMethod = ignoredMethod.has(d.line) ? null : d.paymentMethod;
    const quantity = d.quantity ? d.quantity.toFixed(3) : null;
    const discountTtc = d.discount ? d.discount.toFixed() : null;
    const compTtc = d.comp ? d.comp.toFixed() : null;
    const enriched =
      [
        d.lineRef,
        d.product,
        d.productCode,
        quantity,
        d.soldTime,
        d.service,
        d.serverName,
        d.tableLabel,
        d.channel,
      ].some((v) => v !== null) ||
      (d.discount !== null && !d.discount.isZero()) ||
      (d.comp !== null && !d.comp.isZero());
    const v1Fields = {
      businessDate: d.businessDate,
      ticketRef: d.ticketRef,
      category: d.category,
      ttc: b.ttc.toFixed(),
      rate: b.rate.toString(),
      paymentMethod,
    };
    const baseHash = enriched
      ? sha256(
          [
            "v2",
            v1Fields.businessDate,
            v1Fields.ticketRef,
            v1Fields.category ?? "",
            v1Fields.ttc,
            v1Fields.rate,
            paymentMethod ?? "",
            d.lineRef ?? "",
            d.product ?? "",
            quantity ?? "",
            d.soldTime ?? "",
            d.service ?? "",
            d.serverName ?? "",
            d.tableLabel ?? "",
            d.channel ?? "",
            discountTtc ?? "",
            compTtc ?? "",
            // Code article (K-117) ajouté seulement s'il est fourni : les empreintes des fichiers déjà importés ne changent pas.
            ...(d.productCode !== null ? [`code:${d.productCode}`] : []),
          ].join("|"),
        )
      : v1RowHash(v1Fields);
    let rowHash = baseHash;
    const previous = seen.get(baseHash);
    if (previous) {
      if (!opts.mappedExport || d.lineRef !== null) {
        errors.push({
          line: d.line,
          message: `ligne en double (identique à la ligne ${previous.firstLine}) — utilisez « quantite » ou « ligne » pour deux articles identiques`,
        });
        continue;
      }
      // Garder l'empreinte historique de la première occurrence et ne pas inventer de référence de ligne de caisse.
      previous.count += 1;
      rowHash = sha256(`v2-mapped-occurrence|${baseHash}|${previous.count}`);
      warnings.push({
        line: d.line,
        message: `Identique à la ligne ${previous.firstLine} et sans référence de ligne : vente conservée. Vérifiez le total avec le fichier de caisse.`,
      });
    } else {
      seen.set(baseHash, { firstLine: d.line, count: 1 });
    }
    if (b.ttc.isNegative())
      warnings.push({ line: d.line, message: "montant négatif (remboursement ou annulation) conservé tel quel" });
    ht = ht.add(b.ht);
    ttc = ttc.add(b.ttc);
    vat = vat.add(b.vat);
    rows.push({
      line: d.line,
      businessDate: d.businessDate,
      ticketRef: d.ticketRef,
      category: d.category,
      amountHt: b.ht.toFixed(),
      vatRate: b.rate.toFixed(4),
      vatAmount: b.vat.toFixed(),
      amountTtc: b.ttc.toFixed(),
      covers: coversByLine.get(d.line) ?? null,
      paymentMethod,
      rowHash,
      formatVersion: 2,
      lineRef: d.lineRef,
      soldTime: d.soldTime,
      service: d.service,
      product: d.product,
      productCode: d.productCode,
      quantity,
      serverName: d.serverName,
      tableLabel: d.tableLabel,
      channel: d.channel,
      discountTtc,
      compTtc,
    });
  }
  if (!errors.length && !rows.length)
    errors.push({ line: 0, message: "Le fichier ne contient aucune ligne article (seulement des paiements)." });
  errors.sort((a, b) => a.line - b.line);

  return {
    rows: errors.length ? [] : rows,
    payments: errors.length ? [] : payments,
    errors,
    warnings,
    fileSha256,
    delimiter,
    totals: { ht: ht.toFixed(), ttc: ttc.toFixed(), vat: vat.toFixed(), rows: rows.length },
    enrichedColumns,
  };
}
