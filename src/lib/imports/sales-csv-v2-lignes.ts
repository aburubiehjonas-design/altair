/** Import des ventes, format v2 : lecture d'une ligne, article ou paiement. */
import { D, Money, fromTTC, normalizeLabelKey, parseVatRate } from "@/lib/finance";
import { parseCovers, parseFrenchDecimal, type ImportIssue } from "./sales-csv";
import {
  type SalesChannel,
  type V2Column,
  parseChannel,
  parseClockTime,
  parseDateTime,
  LIMITS,
  type Draft,
  type Lecture,
} from "./sales-csv-v2-commun";

type Cellules = { [colonne: string]: string | undefined };

/** Ce que les articles et les paiements ont en commun : type, date, heure et numéro de ticket. */
function debutDeLigne(lecture: Lecture, r: Cellules, idx: number) {
  const { opts, failedTickets } = lecture;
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
  return { line, rowErrors, err, get, text, kind, businessDate, timeFromDate, ticketRef, markFailed };
}
type Ligne = ReturnType<typeof debutDeLigne>;

/** Ligne de paiement : un moyen et un montant, rien d'autre. */
function lirePaiement(lecture: Lecture, l: Ligne) {
  const { errors, drafts, montant } = lecture;
  const { line, rowErrors, err, get, kind, businessDate, ticketRef, markFailed } = l;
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
}

/** TTC et taux ; le HT écrit dans le fichier est gardé s'il ne s'écarte que d'un centime. */
function montantsDeLaLigne(lecture: Lecture, l: Ligne) {
  const { warnings, montant } = lecture;
  const { line, err, get } = l;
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
  return breakdown;
}

/** Nombre de couverts écrit sur la ligne. */
function couvertsDeLaLigne(l: Ligne) {
  const { err, get } = l;
  let coversRaw: number | null = null;
  if (get("couverts")) {
    const c = parseCovers(get("couverts"));
    if (c === null) err("couverts", `nombre de couverts invalide « ${get("couverts")} »`);
    else coversRaw = c;
  }
  return coversRaw;
}

/** Heure de la colonne « heure », sinon celle portée par la date. */
function heureDeLaLigne(l: Ligne) {
  const { err, get, timeFromDate } = l;
  let soldTime: string | null = null;
  if (get("heure")) {
    try {
      soldTime = parseClockTime(get("heure"));
    } catch (e) {
      err("heure", (e as Error).message);
    }
    if (soldTime && timeFromDate && soldTime.slice(0, 5) !== timeFromDate.slice(0, 5)) {
      err("heure", `heure « ${get("heure")} » différente de l'heure portée par la date (${timeFromDate.slice(0, 5)})`);
    }
  } else soldTime = timeFromDate;
  return soldTime;
}

/** Quantité vendue, négative pour un retour. */
function quantiteDeLaLigne(l: Ligne) {
  const { err, get } = l;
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
  return quantity;
}

/** Remise ou montant offert, toujours positif. */
function montantAccorde(lecture: Lecture, l: Ligne, k: "remise_ttc" | "offert_ttc", label: string): Money | null {
  const { has, montant } = lecture;
  const { err, get } = l;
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
}

/** Canal de vente reconnu. */
function canalDeLaLigne(l: Ligne) {
  const { err, get } = l;
  let channel: SalesChannel | null = null;
  if (get("canal")) {
    try {
      channel = parseChannel(get("canal"));
    } catch (e) {
      err("canal", (e as Error).message);
    }
  }
  return channel;
}

/** Ligne d'article : gardée seulement si toutes ses cellules sont justes. */
function lireArticle(lecture: Lecture, l: Ligne) {
  const { errors, warnings, drafts } = lecture;
  const { line, rowErrors, err, get, text, kind, businessDate, ticketRef, markFailed } = l;
  const breakdown = montantsDeLaLigne(lecture, l);
  const coversRaw = couvertsDeLaLigne(l);
  const soldTime = heureDeLaLigne(l);
  const quantity = quantiteDeLaLigne(l);
  const discount = montantAccorde(lecture, l, "remise_ttc", "montant de remise");
  const comp = montantAccorde(lecture, l, "offert_ttc", "montant offert");
  const channel = canalDeLaLigne(l);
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
}

/** Lit une ligne du fichier ; ses erreurs rejoignent celles du fichier. */
export function lireLigne(lecture: Lecture, r: Cellules, idx: number) {
  const l = debutDeLigne(lecture, r, idx);
  if (l.kind === "payment") lirePaiement(lecture, l);
  else lireArticle(lecture, l);
}
