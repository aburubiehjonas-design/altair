/**
 * Devis (lot 8, étape 1) : calculs et document, fonctions pures.
 * Les prix sont saisis TTC (usage de la restauration) ; la TVA est ventilée par taux sur le TTC total de chaque taux
 * (HT arrondi au centime, TVA = TTC − HT, comme `fromTTC`). Aucun flottant : `Money` et `D`.
 */
import { D, Money, fromTTC, parseVatRate, toDecimal, formatEUR } from "@/lib/finance";
import type { Block } from "@/lib/documents/pdf";

export const QUOTE_STATUSES = [
  { code: "brouillon", label: "Brouillon", tone: "neutral" },
  { code: "envoye", label: "Envoyé", tone: "info" },
  { code: "accepte", label: "Accepté", tone: "success" },
  { code: "refuse", label: "Refusé", tone: "danger" },
  { code: "annule", label: "Annulé", tone: "neutral" },
] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number]["code"];
export const quoteStatusLabel = (s: string, expired = false) =>
  expired ? "Expiré" : (QUOTE_STATUSES.find((x) => x.code === s)?.label ?? s);

export const QUOTE_VAT_RATES = [
  { value: "10", label: "10 % (repas, boissons sans alcool)" },
  { value: "20", label: "20 % (alcool, location de salle, animation)" },
  { value: "5.5", label: "5,5 %" },
  { value: "0", label: "0 %" },
] as const;

export const EVENT_KINDS = [
  { code: "privatisation", label: "Privatisation" },
  { code: "groupe", label: "Repas de groupe" },
  { code: "seminaire", label: "Séminaire / repas d'affaires" },
  { code: "mariage", label: "Mariage / fête familiale" },
  { code: "traiteur", label: "Traiteur / à emporter" },
  { code: "autre", label: "Autre" },
] as const;
export const eventKindLabel = (c: string | null) => EVENT_KINDS.find((x) => x.code === c)?.label ?? "Événement";

export interface LineInput {
  label: string;
  description?: string | null;
  quantity: string;
  unitPriceTtc: string;
  vatRate: string;
}
export interface LineComputed {
  label: string;
  description: string | null;
  quantity: string;
  unitPriceTtc: string;
  vatRate: string;
  totalTtc: string;
}
export interface QuoteTotals {
  lines: LineComputed[];
  byRate: { rate: string; ht: string; vat: string; ttc: string }[];
  ht: string;
  vat: string;
  ttc: string;
  deposit: string;
}

/** « 1 234,5 » → D ; virgule ou point. */
export const dec = (s: string, what: string) => toDecimal(s.replace(/[\s  €]/g, "").replace(",", "."), what);

export function computeQuote(lines: LineInput[], depositPercent: string | null): QuoteTotals {
  const groups = new Map<string, { rate: D; ttc: Money }>();
  const out: LineComputed[] = lines.map((l) => {
    const q = dec(l.quantity, "quantité"),
      u = dec(l.unitPriceTtc, "prix TTC");
    const rate = parseVatRate(l.vatRate);
    const total = Money.of(q.times(u)).round();
    const k = rate.toString();
    const g = groups.get(k) ?? { rate, ttc: Money.zero() };
    groups.set(k, { rate, ttc: g.ttc.add(total) });
    return {
      label: l.label,
      description: l.description ?? null,
      quantity: q.toString(),
      unitPriceTtc: u.toFixed(2),
      vatRate: rate.times(100).toString(),
      totalTtc: total.toFixed(),
    };
  });
  const byRate = [...groups.values()]
    .sort((a, b) => a.rate.comparedTo(b.rate))
    .map((g) => {
      const b = fromTTC(g.ttc, g.rate);
      return { rate: g.rate.times(100).toString(), ht: b.ht.toFixed(), vat: b.vat.toFixed(), ttc: b.ttc.toFixed() };
    });
  const ht = Money.sum(byRate.map((r) => Money.of(r.ht))),
    vat = Money.sum(byRate.map((r) => Money.of(r.vat))),
    ttc = ht.add(vat);
  const pct = depositPercent ? dec(depositPercent, "acompte") : new D(0);
  const deposit = ttc.mul(pct.div(100)).round();
  return { lines: out, byRate, ht: ht.toFixed(), vat: vat.toFixed(), ttc: ttc.toFixed(), deposit: deposit.toFixed() };
}

/** Numéro DEV-AAAA-0001 : suivant du plus grand numéro de l'année. */
export function nextQuoteNumber(year: number, existing: string[]): string {
  const prefix = `DEV-${year}-`;
  const max = existing
    .filter((n) => n.startsWith(prefix))
    .map((n) => Number(n.slice(prefix.length)) || 0)
    .reduce((a, b) => Math.max(a, b), 0);
  return `${prefix}${String(max + 1).padStart(4, "0")}`;
}

/** Un devis envoyé dont la date de validité est passée est « expiré » (il peut encore être accepté par vous, pas par le lien). */
export const isExpired = (q: { status: string; validUntil: string }, today: string) =>
  q.status === "envoye" && q.validUntil < today;

/** Transitions permises à la main (l'acceptation par le client passe par son lien). */
export const TRANSITIONS: Record<string, QuoteStatus[]> = {
  brouillon: ["envoye", "annule"],
  envoye: ["accepte", "refuse", "annule", "brouillon"],
  accepte: ["annule"],
  refuse: ["brouillon"],
  annule: ["brouillon"],
};
export const canMove = (from: string, to: string) => (TRANSITIONS[from] ?? []).includes(to as QuoteStatus);

const frDate = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "");
const eur = (v: string) => formatEUR(Money.of(v));
const qty = (q: string) => q.replace(".", ",");

export interface QuoteDocInput {
  number: string;
  title: string;
  issuedOn: string;
  validUntil: string;
  eventKind: string | null;
  eventDate: string | null;
  eventTime: string | null;
  guests: number | null;
  seller: { name: string; legal: string[] };
  client: { name: string; company: string | null; email: string | null; phone: string | null; address: string | null };
  totals: QuoteTotals;
  depositPercent: string | null;
  terms: string | null;
  notes: string | null;
  accepted: { name: string; at: string } | null;
}

/** Document PDF du devis. */
export function quoteDoc(q: QuoteDocInput): Block[] {
  const ev = [
    eventKindLabel(q.eventKind),
    q.eventDate ? `le ${frDate(q.eventDate)}${q.eventTime ? ` à ${q.eventTime.replace(":", " h ")}` : ""}` : null,
    q.guests ? `${q.guests} personnes` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const b: Block[] = [
    { kind: "para", text: q.seller.name, bold: true, size: 12 },
    ...q.seller.legal.map((t) => ({ kind: "para" as const, text: t, size: 9 })),
    { kind: "space", size: 8 },
    {
      kind: "para",
      text: [q.client.company, q.client.name, q.client.address, q.client.email, q.client.phone]
        .filter(Boolean)
        .join("\n"),
      align: "right",
    },
    { kind: "space", size: 6 },
    { kind: "title", text: `Devis ${q.number}` },
    {
      kind: "para",
      text: `Émis le ${frDate(q.issuedOn)} · valable jusqu'au ${frDate(q.validUntil)}`,
      align: "center",
      size: 9,
    },
    { kind: "space", size: 6 },
    { kind: "heading", text: q.title },
    { kind: "para", text: ev },
    { kind: "space", size: 4 },
    {
      kind: "table",
      columns: [
        { label: "Désignation", width: 46 },
        { label: "Qté", width: 10, align: "right" },
        { label: "PU TTC", width: 16, align: "right" },
        { label: "TVA", width: 10, align: "right" },
        { label: "Total TTC", width: 18, align: "right" },
      ],
      rows: q.totals.lines.map((l) => [
        l.description ? `${l.label}\n${l.description}` : l.label,
        qty(l.quantity),
        eur(l.unitPriceTtc),
        `${l.vatRate.replace(".", ",")} %`,
        eur(l.totalTtc),
      ]),
    },
    { kind: "space", size: 4 },
    {
      kind: "table",
      size: 9,
      columns: [
        { label: "TVA", width: 25 },
        { label: "Base HT", width: 25, align: "right" },
        { label: "TVA", width: 25, align: "right" },
        { label: "TTC", width: 25, align: "right" },
      ],
      rows: q.totals.byRate.map((r) => [`${r.rate.replace(".", ",")} %`, eur(r.ht), eur(r.vat), eur(r.ttc)]),
    },
    { kind: "para", text: `Total HT : ${eur(q.totals.ht)}   ·   TVA : ${eur(q.totals.vat)}`, align: "right" },
    { kind: "para", text: `Total TTC : ${eur(q.totals.ttc)}`, bold: true, align: "right", size: 12 },
  ];
  if (q.depositPercent && !Money.of(q.totals.deposit).isZero())
    b.push({
      kind: "para",
      text: `Acompte à la signature : ${q.depositPercent.replace(".", ",")} %, soit ${eur(q.totals.deposit)}`,
      align: "right",
    });
  if (q.notes)
    b.push({ kind: "space", size: 6 }, { kind: "heading", text: "Précisions" }, { kind: "para", text: q.notes });
  if (q.terms)
    b.push(
      { kind: "space", size: 6 },
      { kind: "heading", text: "Conditions" },
      { kind: "para", text: q.terms, size: 9 },
    );
  b.push({ kind: "space", size: 10 });
  if (q.accepted)
    b.push({
      kind: "para",
      text: `Bon pour accord : accepté en ligne par ${q.accepted.name} le ${q.accepted.at}.`,
      bold: true,
    });
  else
    b.push({
      kind: "signatures",
      left: ["Pour le restaurant"],
      right: ["Bon pour accord, date et signature du client"],
    });
  return b;
}

export const DEFAULT_TERMS =
  "Devis valable jusqu'à la date indiquée. Le nombre définitif de convives est à confirmer 72 heures avant l'événement ; il sert de base à la facturation. L'acompte versé reste acquis en cas d'annulation moins de 7 jours avant la date. Le solde est réglé le jour de l'événement.";
