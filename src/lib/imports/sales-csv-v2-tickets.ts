/** Import des ventes, format v2 : contrôles par ticket (couverts, paiements). */
import { Money } from "@/lib/finance";
import { LIGNES_PAR_ETAPE } from "./par-etapes";
import { euro, type Draft, type Lecture } from "./sales-csv-v2-commun";

type Ticket = { articles: Draft[]; payments: Draft[] };

/** Un ticket : une seule valeur de couverts, et des paiements égaux au total. */
function controlerTicket(
  lecture: Lecture,
  key: string,
  t: Ticket,
  coversByLine: Map<number, number | null>,
  ignoredMethod: Set<number>,
) {
  const { errors, warnings, failedTickets } = lecture;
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
      return;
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

/** Contrôles par ticket (date de service + numéro de ticket). */
export function* controlerTickets(lecture: Lecture, etape: { n: number }) {
  const { drafts } = lecture;
  const tickets = new Map<string, { articles: Draft[]; payments: Draft[] }>();
  for (const d of drafts) {
    const k = `${d.businessDate}|${d.ticketRef}`;
    const t = tickets.get(k) ?? { articles: [], payments: [] };
    (d.kind === "article" ? t.articles : t.payments).push(d);
    tickets.set(k, t);
  }
  const coversByLine = new Map<number, number | null>();
  const ignoredMethod = new Set<number>();
  for (const [key, t] of tickets) {
    if (++etape.n % LIGNES_PAR_ETAPE === 0) yield;
    controlerTicket(lecture, key, t, coversByLine, ignoredMethod);
  }
  return { coversByLine, ignoredMethod };
}
export type Tickets = { coversByLine: Map<number, number | null>; ignoredMethod: Set<number> };
