/**
 * Recherche globale (audit 360°, chantier 08, tour 59) : demandes d'avoir, transferts de stock, charges saisies à la main,
 * newsletters et publications. Chacune a sa page, mais son numéro ou son nom ne donnait rien. Mêmes règles que les autres
 * familles : le droit de la page du résultat, les restaurants accessibles, lecture seule.
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { hasPermission } from "@/lib/auth/permissions";
import { contientMots } from "@/lib/db/contient";
import { schema } from "@/lib/db/pool";
import { EXPENSE_CATEGORIES, Money, formatEUR, recurrenceLabel } from "@/lib/finance";
import { trouveMots } from "@/lib/format/sans-accent";
import { postStatus } from "@/lib/google-posts/rules";
import { codeSerre } from "@/lib/search/numbers";
import { STATUSES, type XhsStatus } from "@/lib/xiaohongshu/rules";
import { SOCIAL_STATUSES } from "@/lib/social/rules";
import { decisionLabel } from "@/lib/services/haccp/haccp-livraisons";
import { CREDIT_STATUS_LABELS } from "@/lib/services/finance/credit-requests-commun";
import type { FoundItem } from "@/lib/services/core/search-commun";
import type { MoreFamily, MoreSearch } from "@/lib/services/core/search-more";

const frDate = (iso: string) => iso.split("-").reverse().join("/");
const parts = (...x: (string | null | undefined | false)[]) => x.filter(Boolean).join(" · ");
const money = (x: string) => formatEUR(Money.of(x));
/** Première ligne d'une publication : assez pour la reconnaître. */
const titre = (t: string, n = 80) => {
  const line = t.trim().split("\n")[0]!.trim();
  return line.length > n ? `${line.slice(0, n).trimEnd()}…` : line;
};
const parisDay = (col: SQLWrapper) => sql<string>`to_char(${col} at time zone 'Europe/Paris', 'YYYY-MM-DD')`;

type Demande = Pick<MoreSearch, "q" | "montant" | "today" | "dbx"> & {
  org: string;
  ids: string[];
  can: (p: Parameters<typeof hasPermission>[1]) => boolean;
  /** Le même numéro, écrit sans tirets ou avec des espaces. */
  memeCode: (col: SQLWrapper) => SQL | undefined;
};

function avoirs({ dbx, org, ids, q, memeCode, montant }: Demande): MoreFamily {
  const C = schema.creditRequests,
    S = schema.suppliers;
  return {
    key: "avoirs",
    label: "Demandes d'avoir",
    run: async (max) =>
      (
        await dbx
          .select({
            id: C.id,
            est: C.establishmentId,
            number: C.number,
            status: C.status,
            day: C.requestDate,
            ht: C.totalHt,
            supplier: S.name,
          })
          .from(C)
          .innerJoin(S, eq(S.id, C.supplierId))
          .where(
            and(
              eq(C.organizationId, org),
              inArray(C.establishmentId, ids),
              or(
                contientMots([C.number, S.name, C.comment], q),
                memeCode(C.number),
                montant ? eq(C.totalHt, montant) : undefined,
              ),
            ),
          )
          // Ce qui attend encore un avoir d'abord.
          .orderBy(sql`${C.status} not in ('open', 'sent', 'partial')`, desc(C.requestDate), desc(C.number))
          .limit(max)
      ).map((x) => ({
        id: x.id,
        title: `Demande d'avoir ${x.number}`,
        detail: parts(
          x.supplier,
          CREDIT_STATUS_LABELS[x.status as keyof typeof CREDIT_STATUS_LABELS]?.toLowerCase(),
          frDate(x.day),
          `${money(x.ht)} HT`,
        ),
        href: `/achats/avoirs/${x.id}`,
        est: x.est,
      })),
  };
}

function transferts({ dbx, org, ids, q, memeCode }: Demande): MoreFamily {
  const T = schema.stockTransfers,
    from = alias(schema.establishments, "tr_from"),
    to = alias(schema.establishments, "tr_to");
  return {
    key: "transferts",
    label: "Transferts de stock",
    run: async (max) =>
      (
        await dbx
          .select({
            id: T.id,
            number: T.number,
            day: T.transferDate,
            value: T.totalValue,
            cancelled: T.cancelledAt,
            from: from.name,
            to: to.name,
          })
          .from(T)
          .innerJoin(from, eq(from.id, T.fromEstablishmentId))
          .innerJoin(to, eq(to.id, T.toEstablishmentId))
          .where(
            and(
              eq(T.organizationId, org),
              or(inArray(T.fromEstablishmentId, ids), inArray(T.toEstablishmentId, ids)),
              or(contientMots([T.number, T.comment], q), memeCode(T.number)),
            ),
          )
          .orderBy(isNotNull(T.cancelledAt), desc(T.transferDate), desc(T.number))
          .limit(max)
      ).map((x) => ({
        id: x.id,
        title: `Transfert ${x.number}`,
        detail: parts(`${x.from} vers ${x.to}`, frDate(x.day), x.cancelled ? "annulé" : `${money(x.value)} HT`),
        href: `/stocks/transferts/${x.id}`,
      })),
  };
}

function charges({ dbx, org, ids, q, montant, today }: Demande): MoreFamily {
  const X = schema.expenseEntries;
  const categories = EXPENSE_CATEGORIES.filter((c) => trouveMots(c.label, q)).map((c) => c.code as string);
  return {
    key: "charges",
    label: "Charges saisies",
    run: async (max) => {
      // Un loyer noté chaque mois est une seule charge : la dernière saisie suffit, sinon elle remplit la liste.
      const last = dbx
        .selectDistinctOn([X.establishmentId, X.category, sql`lower(${X.label})`, sql`coalesce(${X.supplier}, '')`], {
          id: X.id,
          est: X.establishmentId,
          label: X.label,
          supplier: X.supplier,
          start: X.periodStart,
          end: X.periodEnd,
          ht: X.amountHt,
          recurrence: X.recurrence,
          until: X.recurrenceUntil,
        })
        .from(X)
        .where(
          and(
            eq(X.organizationId, org),
            inArray(X.establishmentId, ids),
            isNull(X.deletedAt),
            or(
              contientMots([X.label, X.supplier], q),
              categories.length ? inArray(X.category, categories) : undefined,
              montant ? or(eq(X.amountHt, montant), eq(X.amountTtc, montant)) : undefined,
            ),
          ),
        )
        .orderBy(
          X.establishmentId,
          X.category,
          sql`lower(${X.label})`,
          sql`coalesce(${X.supplier}, '')`,
          desc(X.periodStart),
          desc(X.id),
        )
        .as("derniere");
      const rows = await dbx.select().from(last).orderBy(desc(last.start), asc(last.label), asc(last.id)).limit(max);
      return rows.map((x) => {
        const repeats = x.recurrence !== "none";
        // Une charge qui court encore est sur la période ouverte d'office ; les autres s'ouvrent sur la leur.
        const running = repeats && x.start <= today && (!x.until || x.until >= today);
        return {
          id: x.id,
          title: x.label,
          detail: parts(
            x.supplier,
            `${money(x.ht)} HT`,
            repeats
              ? `${recurrenceLabel(x.recurrence).toLowerCase()} ${x.until ? `jusqu'au ${frDate(x.until)}` : `depuis le ${frDate(x.start)}`}`
              : `du ${frDate(x.start)} au ${frDate(x.end)}`,
          ),
          href: running ? "/finance/charges" : `/finance/charges?${new URLSearchParams({ from: x.start, to: x.end })}`,
          est: x.est,
        };
      });
    },
  };
}

function receptions({ dbx, org, ids, q, memeCode }: Demande): MoreFamily {
  const R = schema.receptionControls;
  return {
    key: "receptions",
    label: "HACCP : réceptions",
    run: async (max) =>
      (
        await dbx
          .select({
            id: R.id,
            est: R.establishmentId,
            supplier: R.supplierName,
            note: R.deliveryNote,
            decision: R.decision,
            cancelled: R.cancelledAt,
            day: parisDay(R.receivedAt),
          })
          .from(R)
          .where(
            and(
              eq(R.organizationId, org),
              inArray(R.establishmentId, ids),
              or(contientMots([R.supplierName, R.deliveryNote], q), memeCode(R.deliveryNote)),
            ),
          )
          .orderBy(isNotNull(R.cancelledAt), desc(R.receivedAt), asc(R.id))
          .limit(max)
      ).map((x) => ({
        id: x.id,
        title: `Réception ${x.supplier}`,
        detail: parts(
          frDate(x.day),
          x.note && `bon de livraison ${x.note}`,
          x.cancelled ? "contrôle annulé" : decisionLabel(x.decision).toLowerCase(),
        ),
        href: `/haccp/receptions/${x.id}`,
        est: x.est,
      })),
  };
}

function communications({ dbx, org, ids, q, can }: Demande): MoreFamily {
  const M = schema.marketingCampaigns,
    P = schema.socialPosts,
    G = schema.googlePosts,
    X = schema.xiaohongshuPosts;
  return {
    key: "communications",
    label: "Newsletters et publications",
    run: async (max) => {
      type Row = FoundItem & { day: string; off: boolean };
      const newsletters = async (): Promise<Row[]> =>
        (
          await dbx
            .select({
              id: M.id,
              est: M.establishmentId,
              title: M.title,
              status: M.status,
              day: parisDay(sql`coalesce(${M.sentAt}, ${M.createdAt})`),
            })
            .from(M)
            .where(
              and(
                eq(M.organizationId, org),
                inArray(M.establishmentId, ids),
                contientMots([M.title, M.subject, M.body], q),
              ),
            )
            .orderBy(desc(sql`coalesce(${M.sentAt}, ${M.createdAt})`), asc(M.id))
            .limit(max)
        ).map((x) => ({
          ...x,
          off: false,
          detail: parts("Newsletter", x.status === "envoyee" ? `envoyée le ${frDate(x.day)}` : "brouillon"),
          href: `/marketing/${x.id}`,
        }));
      const social = async (): Promise<Row[]> =>
        (
          await dbx
            .select({
              id: P.id,
              est: P.establishmentId,
              text: P.caption,
              networks: P.networks,
              status: P.status,
              day: parisDay(P.scheduledAt),
            })
            .from(P)
            .where(and(eq(P.organizationId, org), inArray(P.establishmentId, ids), contientMots([P.caption], q)))
            .orderBy(sql`${P.status} = 'annule'`, desc(P.scheduledAt), asc(P.id))
            .limit(max)
        ).map((x) => ({
          id: x.id,
          est: x.est,
          day: x.day,
          off: x.status === "annule",
          title: titre(x.text) || "Publication",
          detail: parts(
            x.networks.map((n) => n.charAt(0).toUpperCase() + n.slice(1)).join(", "),
            SOCIAL_STATUSES[x.status as keyof typeof SOCIAL_STATUSES]?.label.toLowerCase(),
            frDate(x.day),
          ),
          href: `/reseaux-sociaux/${x.id}`,
        }));
      const google = async (): Promise<Row[]> =>
        (
          await dbx
            .select({
              id: G.id,
              est: G.establishmentId,
              text: G.summary,
              event: G.eventTitle,
              status: G.status,
              googleState: G.googleState,
              day: parisDay(G.scheduledFor),
            })
            .from(G)
            .where(
              and(
                eq(G.organizationId, org),
                inArray(G.establishmentId, ids),
                contientMots([G.eventTitle, G.summary], q),
              ),
            )
            .orderBy(sql`${G.status} in ('annule', 'expire', 'retire')`, desc(G.scheduledFor), asc(G.id))
            .limit(max)
        ).map((x) => ({
          id: x.id,
          est: x.est,
          day: x.day,
          off: ["annule", "expire", "retire"].includes(x.status),
          title: titre(x.event || x.text) || "Actualité Google",
          detail: parts("Google", postStatus(x).label.toLowerCase(), frDate(x.day)),
          href: `/reputation/actualites/${x.id}`,
        }));
      const xiaohongshu = async (): Promise<Row[]> =>
        (
          await dbx
            .select({
              id: X.id,
              est: X.establishmentId,
              label: X.label,
              status: X.status,
              day: parisDay(X.scheduledAt),
            })
            .from(X)
            .where(
              and(
                eq(X.organizationId, org),
                inArray(X.establishmentId, ids),
                // Une note annulée n'est plus dans la page.
                ne(X.status, "annulee"),
                contientMots([X.label, X.title, X.body, X.french], q),
              ),
            )
            .orderBy(desc(X.scheduledAt), asc(X.id))
            .limit(max)
        ).map((x) => ({
          id: x.id,
          est: x.est,
          day: x.day,
          off: false,
          title: titre(x.label) || "Publication",
          detail: parts("Xiaohongshu", STATUSES[x.status as XhsStatus]?.label.toLowerCase(), frDate(x.day)),
          // Prête : l'écran où elle se publie. Sinon la liste, où elle se valide ou se relit (C08-290).
          href: can("marketing.manage") && x.status === "prete" ? `/xiaohongshu/publier/${x.id}` : "/xiaohongshu",
        }));
      const rows = await Promise.all([
        can("marketing.view") ? newsletters() : [],
        can("marketing.view") ? social() : [],
        can("marketing.view") ? xiaohongshu() : [],
        can("reviews.view") ? google() : [],
      ]);
      // Les plus récentes d'abord ; annulées, expirées ou retirées en dernier.
      return rows
        .flat()
        .sort((a, b) => Number(a.off) - Number(b.off) || b.day.localeCompare(a.day))
        .slice(0, max)
        .map(({ id, title, detail, href, est }) => ({ id, title, detail, href, est }));
    },
  };
}

export function gestionFamilies({ ctx, q, montant, ests, today, dbx }: MoreSearch): MoreFamily[] {
  if (!ests.length) return [];
  const can: Demande["can"] = (p) => hasPermission(ctx, p);
  const code = codeSerre(q);
  const d: Demande = {
    dbx,
    q,
    montant,
    today,
    can,
    org: ctx.organizationId,
    ids: [...ests],
    memeCode: (col) =>
      code ? sql`regexp_replace(lower(${col}), '[^a-z0-9]', '', 'g') LIKE ${`%${code}%`}` : undefined,
  };
  const out: MoreFamily[] = [];
  if (can("purchases.view")) out.push(avoirs(d));
  if (can("stock.view")) out.push(transferts(d));
  // Le chef peut noter une charge, mais Finance n'est pas dans son menu : la recherche ne met pas le loyer sous ses yeux.
  // Qui lit la finance lit aussi les salaires saisis (`seesLaborCost`) : aucune ligne à retirer ici.
  if (can("expenses.view") && can("finance.view")) out.push(charges(d));
  if (can("haccp.view")) out.push(receptions(d));
  if (can("marketing.view") || can("reviews.view")) out.push(communications(d));
  return out;
}
