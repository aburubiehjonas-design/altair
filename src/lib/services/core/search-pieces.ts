/** Recherche générale : documents, tickets, factures et commandes. */
import { pluriel } from "@/lib/format/pluriel";
import { and, asc, between, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { readableLevels } from "@/lib/business-docs/rules";
import { motSingulier, motsTapes } from "@/lib/format/sans-accent";
import { contientCode, contientMots } from "@/lib/db/contient";
import { contentMatches } from "@/lib/services/administratif/administratif-contenu";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { sansAccent } from "@/lib/format/sans-accent";
import { Money, formatEUR } from "@/lib/finance";
import { orderAmountHt } from "@/lib/purchasing/order-amount";
import { addDaysIso } from "@/lib/social/rules";
import { frDate, type Recherche } from "@/lib/services/core/search-commun";

/** État d'un bon de commande, en un mot. */
const ORDER_STATE: Record<string, string> = {
  draft: "brouillon",
  sent: "envoyée",
  confirmed: "confirmée",
  received: "reçue",
  cancelled: "annulée",
};
/**
 * Caractères employés dans les numéros de ticket, hors chiffres. « planning » ne peut pas être dans « T12-0045 » : sans cela,
 * chaque mot tapé relisait toutes les ventes (240 000 lignes, 0,2 s, C10-162). Gardés tant qu'aucune vente n'a changé, les mois
 * passés à part du mois en cours : une vente du jour ne fait relire que ce mois.
 */
const ECRITURE = new LectureGardee<readonly string[]>((v) => v.length);
async function lireEcriture(org: string, ests: string[], from: string, to: string, dbx: DB): Promise<string[]> {
  const e = schema.salesEntries;
  const formes = dbx
    .selectDistinct({ forme: sql<string>`translate(${e.ticketRef}, '0123456789', '')`.as("forme") })
    .from(e)
    .where(and(eq(e.organizationId, org), inArray(e.establishmentId, ests), between(e.businessDate, from, to)))
    .as("f");
  const rows = await dbx
    .selectDistinct({ c: sql<string>`c` })
    .from(sql`${formes}, regexp_split_to_table(${formes.forme}, '') as c`);
  return rows.map((x) => x.c);
}

/** Vrai si un numéro de ticket peut contenir ce texte : tous ses caractères y sont employés. Ne vérifie aucun droit. */
export async function ticketPossible(org: string, ests: string[], q: string, today: string, dbx: DB): Promise<boolean> {
  const cherches = [...sansAccent(q)].filter((c) => !/[0-9]/.test(c));
  if (!cherches.length || !ests.length) return true;
  const mois = `${today.slice(0, 7)}-01`;
  const parties = [
    { from: "0001-01-01", to: addDaysIso(mois, -1) },
    { from: mois, to: "9999-12-31" },
  ];
  const lues = await Promise.all(
    parties.map((jours) => {
      const lire = () => lireEcriture(org, ests, jours.from, jours.to, dbx);
      if (dbx !== defaultDb) return lire();
      return ECRITURE.lire(
        `${org}|${[...ests].sort().join()}|${jours.from}|${jours.to}`,
        () => empreinteDe(dbx, [{ suivie: "sales_entries", org, scopes: ests, jours }]),
        lire,
      );
    }),
  );
  const employes = new Set(lues.flat().flatMap((c) => [...sansAccent(c)]));
  return cherches.every((c) => employes.has(c));
}

/** Documents, tickets de caisse, factures d'achat et bons de commande. */
export function chercherPieces(r: Recherche) {
  const { ctx, today, dbx, q, like, can, org, ests, estIn, memeCode, montant, chercher } = r;
  // La page Documents demande aussi « Voir la conformité » : sans ce droit, le résultat mènerait à un refus.
  if (can("documents.view") && can("compliance.view")) {
    const b = schema.businessDocuments;
    // Un document trouvé seulement par son contenu le dit, et passe après ceux trouvés par leur fiche.
    const champs = [b.title, b.party, b.reference, b.fileName, b.notes];
    const fiche = contientMots(champs, q);
    chercher("documents", (max) =>
      dbx
        .select({
          id: b.id,
          est: b.establishmentId,
          title: b.title,
          party: b.party,
          expiresOn: b.expiresOn,
          added: sql<string>`to_char(${b.createdAt} at time zone 'Europe/Paris', 'DD/MM/YYYY')`,
          parFiche: sql<boolean>`coalesce(${fiche}, false)`,
        })
        .from(b)
        .where(
          and(
            eq(b.organizationId, org),
            estIn(b.establishmentId),
            isNull(b.archivedAt),
            inArray(b.sensitivity, readableLevels(ctx)),
            // Un mot peut être dans la fiche et l'autre dans le fichier (C05-081).
            or(
              fiche,
              q.length >= 3
                ? and(...motsTapes(q).map((w) => or(contientMots(champs, w), contentMatches([motSingulier(w)]))))
                : undefined,
            ),
          ),
        )
        // Le document qui vaut encore avant ses anciennes versions, la plus récente d'abord (C08-197).
        .orderBy(
          sql`coalesce(${fiche}, false) desc`,
          sql`coalesce(${b.expiresOn} < ${today}, false)`,
          asc(b.title),
          sql`${b.expiresOn} desc nulls last`,
          desc(b.createdAt),
        )
        .limit(max)
        .then((rows) => ({
          key: "documents",
          label: "Documents",
          items: rows.map((x) => ({
            id: x.id,
            title: x.title,
            detail: [
              x.party,
              x.expiresOn
                ? `${x.expiresOn < today ? "échéance dépassée depuis le" : "échéance"} ${frDate(x.expiresOn)}`
                : "",
              x.parFiche ? "" : "trouvé dans le texte du document",
            ]
              .filter(Boolean)
              .join(" · "),
            href: `/administratif/documents?e=${x.est}&doc=${x.id}`,
            repere: x.expiresOn ? null : `ajouté le ${x.added}`,
            est: x.est,
          })),
        })),
    );
  }

  if (can("sales.view")) {
    // Tickets de caisse importés (v0.102) : par numéro de ticket exact ou partiel, les plus récents d'abord, un résultat par ticket.
    const e = schema.salesEntries;
    chercher("tickets", async (max) => {
      if (!(await ticketPossible(org, ests, q, today, dbx)))
        return { key: "tickets", label: "Tickets de caisse", items: [] };
      return dbx
        .select({
          est: e.establishmentId,
          day: e.businessDate,
          ref: e.ticketRef,
          ttc: sql<string>`sum(${e.amountTtc})::text`,
          lines: sql<number>`count(*)::int`,
        })
        .from(e)
        .where(and(eq(e.organizationId, org), estIn(e.establishmentId), contientCode(e.ticketRef, like)))
        .groupBy(e.establishmentId, e.businessDate, e.ticketRef)
        .orderBy(desc(e.businessDate), asc(e.ticketRef))
        .limit(max)
        .then((rows) => ({
          key: "tickets",
          label: "Tickets de caisse",
          items: rows.map((x) => ({
            id: `${x.est}|${x.day}|${x.ref}`,
            title: `Ticket ${x.ref}`,
            detail: `${frDate(x.day)} · ${pluriel(x.lines, "ligne")} · ${formatEUR(Money.of(x.ttc))} TTC`,
            href: `/ventes/tickets/detail?${new URLSearchParams({ e: x.est, d: x.day, ref: x.ref })}`,
            est: x.est,
          })),
        }));
    });
  }

  if (can("purchases.view")) {
    // Audit 100/100 C-12 : factures d'achat par numéro ou par fournisseur, les plus récentes d'abord.
    const P = schema.purchaseInvoices,
      S = schema.suppliers;
    chercher("factures", (max) =>
      dbx
        .select({
          id: P.id,
          est: P.establishmentId,
          number: P.invoiceNumber,
          kind: P.kind,
          date: P.invoiceDate,
          ttc: P.totalTtc,
          supplier: S.name,
        })
        .from(P)
        .innerJoin(S, eq(S.id, P.supplierId))
        .where(
          and(
            eq(P.organizationId, org),
            estIn(P.establishmentId),
            isNull(P.cancelledAt),
            or(
              contientMots([P.invoiceNumber, S.name], q),
              memeCode(P.invoiceNumber),
              // Une ligne de banque à retrouver : « 185,26 » cherche le montant exact, hors taxes ou toutes taxes comprises.
              montant ? or(eq(P.totalTtc, montant), eq(P.totalHt, montant)) : undefined,
            ),
          ),
        )
        .orderBy(desc(P.invoiceDate))
        .limit(max)
        .then((rows) => ({
          key: "factures",
          label: "Factures d'achat",
          items: rows.map((x) => ({
            id: x.id,
            // Un avoir se lisait comme une facture à payer du même montant (C08-254).
            title: `${x.kind === "credit_note" ? "Avoir" : "Facture"} ${x.number}`,
            detail: [x.supplier, frDate(String(x.date)), x.ttc ? `${formatEUR(Money.of(x.ttc))} TTC` : ""]
              .filter(Boolean)
              .join(" · "),
            href: `/achats/factures/${x.id}`,
            est: x.est,
          })),
        })),
    );
  }

  if (can("purchases.view")) {
    // Bons de commande par numéro (BC-2026-0012), bon de livraison ou fournisseur, les plus récents d'abord.
    const O = schema.purchaseOrders,
      S = schema.suppliers;
    chercher("commandes", (max) =>
      dbx
        .select({
          id: O.id,
          est: O.establishmentId,
          number: O.number,
          expected: O.expectedDate,
          status: O.status,
          cancelledAt: O.cancelledAt,
          totalHt: O.totalHt,
          receivedHt: O.receivedHt,
          deliveryFeeHt: O.deliveryFeeHt,
          supplier: S.name,
        })
        .from(O)
        .innerJoin(S, eq(S.id, O.supplierId))
        .where(
          and(
            eq(O.organizationId, org),
            estIn(O.establishmentId),
            or(
              contientMots([O.number, O.deliveryNoteNumber, S.name], q),
              memeCode(O.number),
              memeCode(O.deliveryNoteNumber),
            ),
          ),
        )
        .orderBy(sql`(${O.cancelledAt} is not null or ${O.status} = 'cancelled')`, desc(O.expectedDate), desc(O.id))
        .limit(max)
        .then((rows) => ({
          key: "commandes",
          label: "Commandes fournisseurs",
          items: rows.map((x) => ({
            id: x.id,
            title: x.number ? `Commande ${x.number}` : `Commande ${x.supplier}`,
            detail: [
              x.number ? x.supplier : "",
              x.cancelledAt ? "annulée" : ORDER_STATE[x.status],
              `livraison ${frDate(x.expected)}`,
              `${formatEUR(orderAmountHt(x))} HT`,
            ]
              .filter(Boolean)
              .join(" · "),
            href: `/achats/commandes/${x.id}`,
            est: x.est,
          })),
        })),
    );
  }
}
