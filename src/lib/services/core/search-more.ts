/**
 * Suite de la recherche globale (audit 360°, chantier 08, tour 14) : factures et opérations lues dans Pennylane, annuaire des
 * prestataires, pannes, fiches de poste, avis et groupes. Mêmes règles que `globalSearch`, qui l'appelle : une famille n'est
 * cherchée que si la page du résultat s'ouvre pour ce rôle, dans ses restaurants. Lecture seule.
 */
import { and, asc, desc, eq, exists, inArray, isNull, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { DEVICE_KINDS, deviceLabel } from "@/lib/admin/safety";
import { CONTACT_TRADES, formatPhone, tradeOf } from "@/lib/administratif/directory";
import { schema, type DB } from "@/lib/db/pool";
import { contientMots, pertinence } from "@/lib/db/contient";
import { hasPermission, type AccessContext, type Permission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { codeSerre } from "@/lib/search/numbers";
import { chiffresTelephone, trouveMots } from "@/lib/format/sans-accent";
import { pluriel } from "@/lib/format/pluriel";
import { seesRepairCosts } from "@/lib/services/compliance/maintenance-repairs";
import { visitedBy } from "@/lib/services/core/search-securite";
import type { FoundItem, SearchFamily } from "@/lib/services/core/search";

const frDate = (iso: string) => iso.split("-").reverse().join("/");
const parts = (...x: (string | null | undefined | false)[]) => x.filter(Boolean).join(" · ");
const ISSUE_STATE: Record<string, string> = { ouvert: "à réparer", en_cours: "réparation en cours", resolu: "réparée" };
/** Début d'un avis : assez pour le reconnaître, sans remplir l'écran. */
const extrait = (t: string | null, n = 90) => (t && t.length > n ? `${t.slice(0, n).trimEnd()}…` : t);

export interface MoreSearch {
  ctx: AccessContext;
  q: string;
  /** Montant tapé avec ses centimes, au format de la base. */
  montant: string | null;
  /** Restaurants accessibles. */
  ests: readonly string[];
  today: string;
  dbx: DB;
}
export interface MoreFamily {
  key: SearchFamily;
  label: string;
  run: (max: number) => Promise<FoundItem[]>;
}

/** Ce que chaque famille reçoit : une base, une organisation, des restaurants et ce qui est tapé. */
interface Base extends Pick<MoreSearch, "q" | "montant" | "today" | "dbx"> {
  org: string;
  ids: string[];
}

const money = (x: string | null) => (x ? formatEUR(Money.of(x)) : "");

/** Libellé, tiers ou numéro ; un montant tapé avec ses centimes cherche le montant exact, dans les deux sens. */
function pennylane({ dbx, org, ids, q, montant }: Base, kind: "supplier_invoice" | "transaction", max: number) {
  const R = schema.pennylaneRecords;
  const code = codeSerre(q);
  return dbx
    .select({
      id: R.id,
      est: R.establishmentId,
      number: R.number,
      label: R.label,
      party: R.thirdParty,
      date: R.date,
      amount: R.amount,
      paid: R.paymentStatus,
      gone: sql<boolean>`${R.raw}->>'archived_at' is not null`,
    })
    .from(R)
    .where(
      and(
        eq(R.organizationId, org),
        inArray(R.establishmentId, ids),
        eq(R.kind, kind),
        or(
          contientMots([R.number, R.thirdParty, R.label], q),
          code ? sql`regexp_replace(lower(${R.number}), '[^a-z0-9]', '', 'g') LIKE ${`%${code}%`}` : undefined,
          montant ? sql`abs(${R.amount}) = ${montant}` : undefined,
        ),
      ),
    )
    .orderBy(sql`${R.raw}->>'archived_at' is not null`, sql`${R.date} desc nulls last`, asc(R.id))
    .limit(max);
}

/** Lignes des relevés de banque importés à la main (tour 27) : un restaurant sans Pennylane ne trouvait aucun paiement. */
function releves({ dbx, org, ids, q, montant }: Base, max: number) {
  const T = schema.bankTransactions;
  return dbx
    .select({ id: T.id, est: T.establishmentId, label: T.label, date: T.bookingDate, amount: T.amount })
    .from(T)
    .innerJoin(schema.bankAccounts, eq(schema.bankAccounts.id, T.accountId))
    .where(
      and(
        eq(T.organizationId, org),
        inArray(T.establishmentId, ids),
        isNull(schema.bankAccounts.archivedAt),
        or(contientMots([T.label, T.note], q), montant ? sql`abs(${T.amount}) = ${montant}` : undefined),
      ),
    )
    .orderBy(desc(T.bookingDate), asc(T.id))
    .limit(max);
}

function facturesPennylane(b: Base): MoreFamily {
  return {
    key: "pennylane",
    label: "Factures Pennylane",
    run: async (max) =>
      (await pennylane(b, "supplier_invoice", max)).map((x) => ({
        id: x.id,
        title: parts(x.party ?? "Fournisseur inconnu", x.number && `n° ${x.number}`),
        detail: parts(
          x.date && frDate(x.date),
          x.amount && `${money(x.amount)} TTC`,
          // Retirée de Pennylane : trouvable, mais jamais annoncée « à payer » (C19-201).
          x.gone
            ? "retirée de Pennylane"
            : x.amount?.startsWith("-")
              ? "avoir"
              : x.paid === "paid"
                ? "payée"
                : x.paid === "unpaid"
                  ? "à payer"
                  : x.paid === "partial" && "payée en partie",
        ),
        href: `/finance/factures/${x.id}`,
        est: x.est,
      })),
  };
}

function operationsDeBanque(b: Base): MoreFamily {
  return {
    key: "operations",
    label: "Opérations de banque",
    run: async (max) => {
      const [read, imported] = await Promise.all([pennylane(b, "transaction", max), releves(b, max)]);
      // Même restaurant, même jour, même montant : l'opération lue dans Pennylane suffit, la ligne du relevé importé la répéterait.
      const same = (x: { est: string; date: string | null; amount: string | null }) =>
        `${x.est} ${x.date} ${x.amount && Money.of(x.amount).toFixed()}`;
      const known = new Set(read.map(same));
      return [
        ...read.map((x) => ({ ...x, href: `/banque/mouvements/${x.id}` })),
        ...imported
          .filter((x) => !known.has(same(x)))
          .map((x) => ({ ...x, party: null, href: `/banque/operations/${x.id}` })),
      ]
        .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))
        .slice(0, max)
        .map((x) => ({
          id: x.id,
          title: x.label ?? x.party ?? "Opération",
          detail: parts(x.date && frDate(x.date), money(x.amount)),
          href: x.href,
          est: x.est,
        }));
    },
  };
}

function annuaire({ dbx, org, ids, q }: Base): MoreFamily {
  const telephone = chiffresTelephone(q);
  const C = schema.directoryContacts;
  // « plombier » ou « plomberie » : le métier est un code en base, ses mots sont dans la liste des métiers.
  const trades = CONTACT_TRADES.filter((t) => q.trim() && trouveMots(`${t.label} ${t.short}`, q));
  return {
    key: "annuaire",
    label: "Annuaire",
    run: async (max) =>
      (
        await dbx
          .select({
            id: C.id,
            est: C.establishmentId,
            name: C.name,
            trade: C.trade,
            contact: C.contactName,
            phone: C.phone,
          })
          .from(C)
          .where(
            and(
              eq(C.organizationId, org),
              inArray(C.establishmentId, ids),
              isNull(C.archivedAt),
              or(
                contientMots([C.name, C.contactName, C.email, C.city, C.note], q),
                trades.length
                  ? inArray(
                      C.trade,
                      trades.map((t) => t.code),
                    )
                  : undefined,
                telephone.length >= 4
                  ? sql`regexp_replace(${C.phone}, '\\D', '', 'g') LIKE ${`%${telephone}%`}`
                  : undefined,
              ),
            ),
          )
          .orderBy(pertinence(C.name, q), asc(C.name), asc(C.id))
          .limit(max)
      ).map((x) => ({
        id: x.id,
        title: x.name,
        detail: parts(tradeOf(x.trade).label, x.contact, formatPhone(x.phone)),
        href: `/administratif/annuaire?${new URLSearchParams({ e: x.est, q: x.name })}#prestataires`,
        est: x.est,
      })),
  };
}

function moyensDeSecours({ dbx, org, ids, q }: Base): MoreFamily {
  // « extincteur », « trousse de secours », « coupure gaz » : où ils sont, comme au registre de sécurité (C06-237).
  const S = schema.safetyDevices;
  const moyens = DEVICE_KINDS.filter((k) => k.code !== "autre" && q.trim() && trouveMots(k.label, q)).map(
    (k) => k.code as string,
  );
  return {
    key: "securite",
    label: "Moyens de secours",
    run: async (max) =>
      (
        await dbx
          .select({ id: S.id, est: S.establishmentId, kind: S.kind, location: S.location, detail: S.detail })
          .from(S)
          .where(
            and(
              eq(S.organizationId, org),
              inArray(S.establishmentId, ids),
              isNull(S.archivedAt),
              or(contientMots([S.location, S.detail], q), moyens.length ? inArray(S.kind, moyens) : undefined),
            ),
          )
          .orderBy(asc(S.kind), asc(S.location), asc(S.id))
          .limit(max)
      ).map((x) => ({
        id: x.id,
        title: `${deviceLabel(x.kind)} : ${x.location}`,
        detail: x.detail ?? "",
        href: `/administratif/securite?e=${x.est}#moyens`,
        est: x.est,
      })),
  };
}

function fichesDePoste({ dbx, org, ids, q }: Base): MoreFamily {
  const J = schema.jobSheets;
  return {
    key: "postes",
    label: "Fiches de poste",
    run: async (max) =>
      (
        await dbx
          .select({ id: J.id, est: J.establishmentId, title: J.title, team: J.team })
          .from(J)
          .where(
            and(
              eq(J.organizationId, org),
              inArray(J.establishmentId, ids),
              isNull(J.archivedAt),
              contientMots([J.title, J.team, sql`array_to_string(${J.positions}, ' ')`], q),
            ),
          )
          .orderBy(pertinence(J.title, q), asc(J.title), asc(J.id))
          .limit(max)
      ).map((x) => ({ id: x.id, title: x.title, detail: x.team, href: `/administratif/postes/${x.id}`, est: x.est })),
  };
}

function pannes({ dbx, org, ids, q }: Base, costs: boolean): MoreFamily {
  const I = schema.maintenanceIssues,
    E = schema.equipment;
  const P = schema.maintenanceQuotes,
    F = schema.maintenanceInvoices;
  const code = codeSerre(q);
  const meme = (col: SQLWrapper) =>
    code ? sql`regexp_replace(lower(${col}), '[^a-z0-9]', '', 'g') LIKE ${`%${code}%`}` : undefined;
  // Le réparateur appelle pour son devis : son nom ou le numéro du papier ouvre la panne (C08-288). Seulement à qui voit les
  // devis et les factures sur la page de la panne.
  const piece = costs
    ? or(
        exists(
          dbx
            .select({ un: sql`1` })
            .from(P)
            .where(
              and(
                eq(P.issueId, I.id),
                eq(P.organizationId, org),
                or(contientMots([P.repairer, P.quoteRef], q), meme(P.quoteRef)),
              ),
            ),
        ),
        exists(
          dbx
            .select({ un: sql`1` })
            .from(F)
            .where(
              and(
                eq(F.issueId, I.id),
                eq(F.organizationId, org),
                isNull(F.cancelledAt),
                or(contientMots([F.repairer, F.invoiceNumber], q), meme(F.invoiceNumber)),
              ),
            ),
        ),
      )
    : undefined;
  return {
    key: "pannes",
    label: "Pannes",
    run: async (max) =>
      (
        await dbx
          .select({
            id: I.id,
            est: I.establishmentId,
            title: I.title,
            status: I.status,
            day: sql<string>`to_char(${I.reportedAt} at time zone 'Europe/Paris', 'DD/MM/YYYY')`,
            equipment: E.name,
          })
          .from(I)
          .innerJoin(E, and(eq(E.id, I.equipmentId), eq(E.organizationId, org)))
          .where(
            and(
              eq(I.organizationId, org),
              inArray(I.establishmentId, ids),
              or(contientMots([I.title, I.description, E.name], q), visitedBy(dbx, org, "issue", I.id, q), piece),
            ),
          )
          // Ce qui reste à réparer d'abord, puis les plus récentes.
          .orderBy(sql`${I.status} = 'resolu'`, desc(I.reportedAt))
          .limit(max)
      ).map((x) => ({
        id: x.id,
        title: x.title,
        detail: parts(x.equipment, ISSUE_STATE[x.status], `signalée le ${x.day}`),
        // Devis, réparation et facture sont sur la page de la panne, pas sur la fiche de l'équipement (C06-128).
        href: `/maintenance/pannes/${x.id}`,
        est: x.est,
      })),
  };
}

function avisClients({ dbx, org, ids, q }: Base): MoreFamily {
  const V = schema.reviews;
  return {
    key: "avis",
    label: "Avis clients",
    run: async (max) =>
      (
        await dbx
          .select({
            id: V.id,
            est: V.establishmentId,
            author: V.author,
            text: V.text,
            rating: V.rating,
            on: V.reviewedOn,
          })
          .from(V)
          .where(and(eq(V.organizationId, org), inArray(V.establishmentId, ids), contientMots([V.author, V.text], q)))
          .orderBy(desc(V.reviewedOn), asc(V.id))
          .limit(max)
      ).map((x) => ({
        id: x.id,
        title: `${x.author ?? "Avis anonyme"} · ${x.rating}/5`,
        detail: parts(frDate(x.on), extrait(x.text)),
        href: `/reputation/${x.id}`,
        est: x.est,
      })),
  };
}

function groupes({ dbx, org, ids, q, today }: Base): MoreFamily {
  const G = schema.groupBookings;
  const ref: SQL | undefined = contientMots([G.groupName, G.agency, G.externalRef], q);
  return {
    key: "groupes",
    label: "Groupes",
    run: async (max) =>
      (
        await dbx
          .select({
            id: G.id,
            est: G.establishmentId,
            name: G.groupName,
            agency: G.agency,
            ref: G.externalRef,
            day: G.day,
            time: G.time,
            pax: G.pax,
            state: G.state,
          })
          .from(G)
          .where(and(eq(G.organizationId, org), inArray(G.establishmentId, ids), ref))
          // Le prochain groupe de l'agence d'abord, pas celui de l'an prochain ; les annulés en dernier (C08-194).
          .orderBy(
            sql`${G.state} = 'annulee'`,
            sql`${G.day} < ${today}`,
            sql`case when ${G.day} >= ${today} then ${G.day} end asc`,
            desc(G.day),
            asc(G.id),
          )
          .limit(max)
      ).map((x) => ({
        id: x.id,
        title: x.name || x.agency || `Groupe ${x.ref}`,
        detail: parts(
          x.name && x.agency,
          `${frDate(x.day)} à ${x.time}`,
          pluriel(x.pax, "personne"),
          x.state === "annulee" ? "annulé" : x.state === "option" && "en option",
        ),
        href: `/groupes/${x.id}`,
        est: x.est,
      })),
  };
}

/** Une famille n'est cherchée que si la page de ses résultats s'ouvre pour ce rôle ; l'ordre est celui de l'écran. */
export function moreFamilies({ ctx, q, montant, ests, today, dbx }: MoreSearch): MoreFamily[] {
  if (!ests.length) return [];
  const can = (p: Permission) => hasPermission(ctx, p);
  const b: Base = { q, montant, today, dbx, org: ctx.organizationId, ids: [...ests] };
  return [
    ...(can("finance.view") ? [facturesPennylane(b)] : []),
    ...(can("bank.view") ? [operationsDeBanque(b)] : []),
    ...(can("compliance.view") ? [annuaire(b), moyensDeSecours(b), fichesDePoste(b)] : []),
    ...(can("maintenance.view") ? [pannes(b, seesRepairCosts(ctx))] : []),
    ...(can("reviews.view") ? [avisClients(b)] : []),
    ...(can("reservations.view") ? [groupes(b)] : []),
  ];
}
