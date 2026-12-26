/** Import des ventes, format v2 : empreintes, doublons et totaux. */
import { Money } from "@/lib/finance";
import { sha256, v1RowHash } from "./sales-csv";
import { LIGNES_PAR_ETAPE } from "./par-etapes";
import { type ParsedSaleRowV2, type ParsedPaymentRow, type Draft, type Lecture } from "./sales-csv-v2-commun";
import type { Tickets } from "./sales-csv-v2-tickets";

/** Empreinte d'un article : celle du format v1 quand la ligne n'a aucune colonne enrichie. */
function empreinteDeBase(
  d: Draft,
  paymentMethod: string | null,
  quantity: string | null,
  discountTtc: string | null,
  compTtc: string | null,
) {
  const b = d.breakdown!;
  const enriched =
    [d.lineRef, d.product, d.productCode, quantity, d.soldTime, d.service, d.serverName, d.tableLabel, d.channel].some(
      (v) => v !== null,
    ) ||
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
  return enriched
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
}

/** Lignes et paiements prêts à enregistrer : une ligne déjà vue est refusée, ou gardée si elle vient d'un export de caisse. */
export function* construireLignes(lecture: Lecture, { coversByLine, ignoredMethod }: Tickets, etape: { n: number }) {
  const { opts, errors, warnings, drafts } = lecture;
  const rows: ParsedSaleRowV2[] = [];
  const payments: ParsedPaymentRow[] = [];
  const seen = new Map<string, { firstLine: number; count: number }>();
  const payOccurrence = new Map<string, number>();
  let ht = Money.zero(),
    ttc = Money.zero(),
    vat = Money.zero();
  for (const d of drafts) {
    if (++etape.n % LIGNES_PAR_ETAPE === 0) yield;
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
    const baseHash = empreinteDeBase(d, paymentMethod, quantity, discountTtc, compTtc);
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
  return { rows, payments, ht, ttc, vat };
}
