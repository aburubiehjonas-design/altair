/**
 * Recherche globale : un seul champ pour retrouver un client, un salarié, un fournisseur, un produit, une fiche technique,
 * une réservation, un devis, une demande commerciale, un document, un ticket de caisse, une facture ou une opération Pennylane,
 * un prestataire, une panne, une fiche de poste, un avis ou un groupe. Chaque famille n'est cherchée que si le rôle peut la
 * consulter ; tout est filtré par organisation et par établissements accessibles. Lecture seule, 6 résultats par famille ;
 * une famille demandée seule (« Voir tous ») en montre jusqu'à 100, avec les mêmes droits et les mêmes règles.
 */
import { pluriel } from "@/lib/format/pluriel";
import { and, asc, desc, eq, inArray, isNull, or, sql, type SQLWrapper } from "drizzle-orm";
import { readableLevels } from "@/lib/business-docs/rules";
import { codeSerre, entrepriseCherchee, montantCherche, rechercheNettoyee } from "@/lib/search/numbers";
import { chiffresTelephone, motSingulier, motsTapes, trouveMots } from "@/lib/format/sans-accent";
import { contientCode, contientMots, pertinence } from "@/lib/db/contient";
import { contentMatches } from "@/lib/services/administratif/administratif-contenu";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { listCustomers } from "@/lib/services/reservations/customers";
import { avecLieu } from "@/lib/home/lieu";
import { listEstablishments } from "@/lib/services/account/structure";
import { listEmployees } from "@/lib/services/team/team-lecture";
import { resolveEstablishmentScope } from "@/lib/services/core/scope";
import { dayGroup, periodGroup, typedDay } from "@/lib/search/days";
import { searchKey } from "@/lib/search/pages";
import { namedPart } from "@/lib/search/phrase";
import { moreFamilies } from "@/lib/services/core/search-more";
import { normalizeBarcode } from "@/lib/stock/barcode";
import { Money, formatEUR } from "@/lib/finance";
import { logged } from "@/lib/fallback";
import { equipmentKindLabel } from "@/lib/haccp/rules";
import { leadHref } from "@/lib/commercial/rules";

export const SEARCH_LIMIT = 6;
/** Résultats affichés quand une seule famille est demandée (« Voir tous »). */
export const SEARCH_FAMILY_LIMIT = 100;
const SEARCH_FAMILIES = [
  "clients",
  "equipe",
  "fournisseurs",
  "produits",
  "fiches",
  "restaurants",
  "reservations",
  "devis",
  "commercial",
  "documents",
  "tickets",
  "factures",
  "commandes",
  "haccp",
  "pennylane",
  "operations",
  "annuaire",
  "pannes",
  "postes",
  "avis",
  "groupes",
] as const;
export type SearchFamily = (typeof SEARCH_FAMILIES)[number];
/** Famille lue dans l'adresse ; une valeur inconnue revient à la recherche complète. */
export const searchFamily = (v: unknown): SearchFamily | null => SEARCH_FAMILIES.find((f) => f === v) ?? null;
export type SearchGroup = {
  key: string;
  label: string;
  items: { id: string; title: string; detail: string; href: string }[];
  /** Vrai quand la famille a plus de résultats que ceux affichés. */
  more?: boolean;
  /** Vrai quand les résultats ne font que ressembler au mot tapé (faute de frappe, milieu d'un mot). */
  weak?: boolean;
  /** Vrai quand la recherche ne fait que commencer un mot courant de la page, ou en contient un. */
  loose?: boolean;
  /** Vrai quand le premier résultat porte exactement le titre tapé. */
  exact?: boolean;
  /** Vrai quand la période a été retirée pour trouver ces pages : une réponse à la phrase entière passe devant. */
  shortened?: boolean;
};

/** Mots du type d'équipement HACCP (colonne `kind`) pour chercher « congélateur » ou « frigo ». */
const HACCP_KIND_WORDS: readonly (readonly [string, string])[] = [
  ["réfrigérateur", "refrigerateur"],
  ["frigo", "refrigerateur"],
  ["chambre froide positive", "chambre_positive"],
  ["congélateur", "congelateur"],
  ["chambre froide négative", "chambre_negative"],
  ["vitrine", "vitrine"],
  ["saladette", "saladette"],
  ["cellule de refroidissement", "cellule"],
  ["maintien au chaud", "maintien_chaud"],
];
/** État d'un bon de commande, en un mot. */
const ORDER_STATE: Record<string, string> = {
  draft: "brouillon",
  sent: "envoyée",
  confirmed: "confirmée",
  received: "reçue",
  cancelled: "annulée",
};
const CLOSED_LEAD: Record<string, string> = { gagne: "gagnée", perdu: "perdue" };

const frDate = (iso: string) => iso.split("-").reverse().join("/");
/** Motif ILIKE sûr : %, _ et \ sont échappés. */
export const likePattern = (term: string) => `%${term.replace(/[%_\\]/g, (x) => `\\${x}`)}%`;

/** Résultat trouvé, avec son restaurant quand il en a un. */
export type FoundItem = SearchGroup["items"][number] & { est?: string | null };

/**
 * Compte de plusieurs restaurants : chaque résultat dit de quel restaurant il vient et s'ouvre sur lui (C08-190). Avant,
 * la commande d'un restaurant s'ouvrait sous le nom d'un autre dans l'en-tête.
 */
export function placed({ est, ...item }: FoundItem, names: ReadonlyMap<string, string>): SearchGroup["items"][number] {
  const name = est && names.size > 1 ? names.get(est) : undefined;
  if (!name) return item;
  return { ...item, detail: [item.detail, name].filter(Boolean).join(" · "), href: avecLieu(item.href, est) };
}

type Found = { q: string; groups: SearchGroup[]; incomplete: boolean };

/**
 * Recherche de la phrase entière ; si aucune fiche ne la contient, recherche du seul nom ou de la seule date qu'elle cite
 * (« contrat Alex », « ventes du 15 décembre »), la famille citée d'abord. Mêmes droits et mêmes filtres.
 */
export async function globalSearch(
  ctx: AccessContext,
  rawQuery: string,
  today: string,
  dbx: DB = defaultDb,
  family: SearchFamily | null = null,
): Promise<Found> {
  const found = await searchPhrase(ctx, rawQuery, today, dbx, family);
  // « Ventes semaine dernière », « planning samedi » : la page ouverte sur la bonne période, avant les fiches.
  const period = family
    ? null
    : periodGroup(found.q, today, (p) => hasPermission(ctx, p as Parameters<typeof hasPermission>[1]));
  return period ? { ...found, groups: [period, ...found.groups.filter((g) => g.key !== "jour")] } : found;
}

async function searchPhrase(
  ctx: AccessContext,
  rawQuery: string,
  today: string,
  dbx: DB,
  family: SearchFamily | null,
): Promise<Found> {
  const whole = await searchOnce(ctx, rawQuery, today, dbx, family);
  const part = whole.groups.some((g) => g.key !== "lots") || whole.incomplete ? null : namedPart(whole.q);
  if (!part) return whole;
  const named = await searchOnce(ctx, part.name, today, dbx, family, whole.q);
  if (!named.groups.length) return { ...whole, incomplete: named.incomplete };
  const rank = (g: SearchGroup) => {
    const i = part.families.findIndex((f) => f === g.key);
    return g.key === "jour" ? -1 : i < 0 ? part.families.length : i;
  };
  return { ...named, q: whole.q, groups: [...named.groups].sort((a, b) => rank(a) - rank(b)) };
}

async function searchOnce(
  ctx: AccessContext,
  rawQuery: string,
  today: string,
  dbx: DB,
  family: SearchFamily | null,
  /** Phrase entière quand seul un nom ou une date en est cherché. */
  phrase?: string,
): Promise<Found> {
  const q = rechercheNettoyee(rawQuery.slice(0, 200)).slice(0, 60).trim();
  if (q.length < 2) return { q, groups: [], incomplete: false };
  const like = likePattern(q);
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(ctx, p);
  const org = ctx.organizationId;
  const ests = await resolveEstablishmentScope(ctx, "all", dbx);
  const estIn = (col: Parameters<typeof eq>[0] & { name: string }) =>
    ests.length
      ? sql`${col} in (${sql.join(
          ests.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})`
      : sql`false`;
  const telephone = chiffresTelephone(q);
  // SIRET entier, ou SIREN : le début des SIRET de la même entreprise.
  const siret = entrepriseCherchee(q);
  const code = codeSerre(q);
  /** Le même numéro de pièce, écrit avec d'autres séparateurs. */
  const memeCode = (col: SQLWrapper) =>
    code ? sql`regexp_replace(lower(${col}), '[^a-z0-9]', '', 'g') LIKE ${`%${code}%`}` : undefined;
  const montant = montantCherche(q);
  const limit = family ? SEARCH_FAMILY_LIMIT : SEARCH_LIMIT;
  const tasks: Promise<SearchGroup | null>[] = [];
  /** Un résultat de plus que ce qui est affiché : c'est ainsi qu'on sait qu'il y en a d'autres. */
  const names: Promise<ReadonlyMap<string, string>> =
    ests.length > 1
      ? listEstablishments(ctx, dbx).then(
          (rows) => new Map(rows.map(({ e }) => [e.id, e.name])),
          logged("recherche-restaurants", new Map<string, string>()),
        )
      : Promise.resolve(new Map());
  const chercher = (
    key: SearchFamily,
    run: (max: number) => Promise<Omit<SearchGroup, "items"> & { items: FoundItem[] }>,
  ) => {
    if (family && family !== key) return;
    tasks.push(
      run(limit + 1).then(async (g) => {
        const byId = await names;
        return { ...g, items: g.items.slice(0, limit).map((x) => placed(x, byId)), more: g.items.length > limit };
      }),
    );
  };

  if (can("customers.view"))
    chercher("clients", (max) =>
      listCustomers(ctx, { q, today, page: 1, all: !!family }, dbx).then((r) => ({
        key: "clients",
        label: "Clients",
        items: r.rows.slice(0, max).map((c) => ({
          id: c.id,
          title: [c.firstName, c.lastName].filter(Boolean).join(" "),
          detail: [c.vip ? "VIP" : "", `${pluriel(c.visits, "visite")}`, ...c.tags.slice(0, 3)]
            .filter(Boolean)
            .join(" · "),
          href: `/clients/${c.id}`,
        })),
      })),
    );

  if (can("team.view"))
    chercher("equipe", (max) =>
      listEmployees(ctx, ests, { status: "tous", q }, dbx).then((r) => ({
        key: "equipe",
        label: "Équipe",
        // Les personnes présentes d'abord : cinq anciens « Martin » cachaient celui qui travaille ici (C08-193).
        items: [...r.filter((x) => !x.employee.archivedAt), ...r.filter((x) => x.employee.archivedAt)]
          .slice(0, max)
          .map((x) => ({
            id: x.employee.id,
            title: `${x.employee.firstName} ${x.employee.lastName || x.employee.birthName}`.trim(),
            detail: [x.contract?.position, x.employee.team, x.employee.archivedAt ? "sorti(e) des effectifs" : ""]
              .filter(Boolean)
              .join(" · "),
            href: `/equipe/${x.employee.id}`,
            est: x.employee.establishmentId,
          })),
      })),
    );

  if (can("purchases.view")) {
    const s = schema.suppliers;
    chercher("fournisseurs", (max) =>
      dbx
        .select({ id: s.id, name: s.name, contact: s.contactName, archived: s.archivedAt })
        .from(s)
        .where(
          and(
            eq(s.organizationId, org),
            or(
              contientMots([s.name, s.contactName, s.email, s.orderEmail, s.city, s.siret, s.customerRef], q),
              // Fournisseurs saisis à la main : leur téléphone garde ses espaces, on compare les chiffres.
              telephone.length >= 4
                ? sql`regexp_replace(${s.phone}, '\\D', '', 'g') LIKE ${`%${telephone}%`}`
                : undefined,
              siret ? sql`regexp_replace(${s.siret}, '\\D', '', 'g') LIKE ${`${siret}%`}` : undefined,
            ),
          ),
        )
        .orderBy(sql`${s.archivedAt} is not null`, pertinence(s.name, q), asc(s.name))
        .limit(max)
        .then((rows) => ({
          key: "fournisseurs",
          label: "Fournisseurs",
          items: rows.map((x) => ({
            id: x.id,
            title: x.name,
            detail: [x.contact, x.archived ? "archivé" : ""].filter(Boolean).join(" · "),
            href: `/fournisseurs/${x.id}`,
          })),
        })),
    );
  }

  if (can("stock.view")) {
    const p = schema.purchaseItems;
    let code: string | null = null;
    try {
      code = normalizeBarcode(q);
    } catch {
      /* pas un code-barres */
    }
    chercher("produits", (max) =>
      dbx
        .select({ id: p.id, name: p.name, unit: p.unit, family: p.family })
        .from(p)
        .where(
          and(
            eq(p.organizationId, org),
            isNull(p.archivedAt),
            code ? or(contientMots([p.name], q), eq(p.barcode, code)) : contientMots([p.name], q),
          ),
        )
        .orderBy(pertinence(p.name, q), asc(p.name))
        .limit(max)
        .then((rows) => ({
          key: "produits",
          label: "Produits",
          items: rows.map((x) => ({
            id: x.id,
            title: x.name,
            detail: [x.family, `à l'unité : ${x.unit}`].filter(Boolean).join(" · "),
            href: `/stocks/produits/${x.id}`,
          })),
        })),
    );
  }

  if (can("recipes.view")) {
    const r = schema.recipes;
    chercher("fiches", (max) =>
      dbx
        .select({ id: r.id, name: r.name, course: r.course })
        .from(r)
        .where(and(eq(r.organizationId, org), isNull(r.archivedAt), contientMots([r.name], q)))
        .orderBy(pertinence(r.name, q), asc(r.name))
        .limit(max)
        .then((rows) => ({
          key: "fiches",
          label: "Fiches techniques",
          items: rows.map((x) => ({ id: x.id, title: x.name, detail: x.course, href: `/menus/${x.id}` })),
        })),
    );
  }

  // Un de ses restaurants, par son nom, sa ville ou son SIRET : son accueil, ou sa fiche quand il n'y en a qu'un.
  chercher("restaurants", (max) =>
    listEstablishments(ctx, dbx).then((rows) => ({
      key: "restaurants",
      label: "Restaurants",
      items: rows
        .filter(({ e }) => {
          // Début d'un mot seulement : « sel » ne donne pas tous les restaurants de Marseille.
          const text = ` ${searchKey(`${e.name} ${e.city ?? ""} ${e.siret ?? ""}`)}`;
          const words = searchKey(siret ?? q).split(" ");
          return q.length > 2 && words.every((w) => text.includes(` ${w}`));
        })
        .flatMap(({ e }) => {
          const home = rows.length > 1 && can("dashboard.view");
          if (!home && !can("structure.manage")) return [];
          return {
            id: e.id,
            title: e.name,
            detail: [home ? "Son accueil" : "Sa fiche", e.city].filter(Boolean).join(" · "),
            href: home ? `/?e=${e.id}` : `/administration/etablissements/${e.id}`,
          };
        })
        .slice(0, max),
    })),
  );

  if (can("reservations.view")) {
    const r = schema.reservations;
    // Réservations à venir d'abord, puis les plus récentes.
    chercher("reservations", (max) =>
      dbx
        .select({
          id: r.id,
          est: r.establishmentId,
          name: r.name,
          day: r.day,
          time: r.time,
          covers: r.covers,
          status: r.status,
        })
        .from(r)
        .where(
          and(
            eq(r.organizationId, org),
            estIn(r.establishmentId),
            // Le client rappelle : son numéro ou son e-mail suffit, même s'il n'a pas de fiche client.
            or(
              contientMots([r.name, r.email], q),
              telephone.length >= 4
                ? sql`regexp_replace(${r.phone}, '\\D', '', 'g') LIKE ${`%${telephone}%`}`
                : undefined,
            ),
          ),
        )
        .orderBy(sql`${r.day} < ${today}`, sql`case when ${r.day} >= ${today} then ${r.day} end asc`, desc(r.day))
        .limit(max)
        .then((rows) => ({
          key: "reservations",
          label: "Réservations",
          items: rows.map((x) => ({
            id: x.id,
            title: x.name,
            detail: `${frDate(x.day)} à ${x.time} · ${pluriel(x.covers, "couvert")}`,
            href: `/reservations/${x.id}`,
            est: x.est,
          })),
        })),
    );
  }

  if (can("quotes.view")) {
    const d = schema.quotes;
    chercher("devis", (max) =>
      dbx
        .select({
          id: d.id,
          est: d.establishmentId,
          number: d.number,
          title: d.title,
          client: d.clientName,
          company: d.clientCompany,
        })
        .from(d)
        .where(
          and(
            eq(d.organizationId, org),
            estIn(d.establishmentId),
            or(contientMots([d.number, d.title, d.clientName, d.clientCompany], q), memeCode(d.number)),
          ),
        )
        .orderBy(desc(d.issuedOn))
        .limit(max)
        .then((rows) => ({
          key: "devis",
          label: "Devis",
          items: rows.map((x) => ({
            id: x.id,
            title: `${x.number} · ${x.title}`,
            detail: [x.client, x.company].filter(Boolean).join(" · "),
            href: `/devis/${x.id}`,
            est: x.est,
          })),
        })),
    );
    const l = schema.leads;
    chercher("commercial", (max) =>
      dbx
        .select({
          id: l.id,
          est: l.establishmentId,
          title: l.title,
          contact: l.contactName,
          company: l.company,
          stage: l.stage,
        })
        .from(l)
        .where(
          and(
            eq(l.organizationId, org),
            estIn(l.establishmentId),
            contientMots([l.title, l.contactName, l.company], q),
          ),
        )
        // Demandes à traiter d'abord ; une demande gagnée ou perdue le dit (C08-195).
        .orderBy(sql`${l.stage} in ('gagne', 'perdu')`, desc(l.createdAt))
        .limit(max)
        .then((rows) => ({
          key: "commercial",
          label: "Demandes de groupe",
          items: rows.map((x) => ({
            id: x.id,
            title: x.title,
            detail: [x.contact, x.company, CLOSED_LEAD[x.stage]].filter(Boolean).join(" · "),
            href: leadHref(x.est, x.id),
            est: x.est,
          })),
        })),
    );
  }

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
        .orderBy(sql`coalesce(${fiche}, false) desc`, asc(b.title))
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
            est: x.est,
          })),
        })),
    );
  }

  if (can("sales.view")) {
    // Tickets de caisse importés (v0.102) : par numéro de ticket exact ou partiel, les plus récents d'abord, un résultat par ticket.
    const e = schema.salesEntries;
    chercher("tickets", (max) =>
      dbx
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
        })),
    );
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
            title: `Facture ${x.number}`,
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
          ht: O.totalHt,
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
        .orderBy(desc(O.expectedDate), desc(O.id))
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
              `${formatEUR(Money.of(x.ht))} HT`,
            ]
              .filter(Boolean)
              .join(" · "),
            href: `/achats/commandes/${x.id}`,
            est: x.est,
          })),
        })),
    );
  }

  if (can("haccp.view")) {
    // Audit 100/100 C-12 : équipements HACCP (frigo, congélateur…) par nom, type ou emplacement ; un numéro (avec un
    // chiffre) propose aussi la recherche de lot de la traçabilité.
    const E = schema.equipment;
    const kindLike = HACCP_KIND_WORDS.filter(([w]) => trouveMots(w, q)).map(([, code]) => code);
    chercher("haccp", (max) =>
      dbx
        .select({
          id: E.id,
          est: E.establishmentId,
          name: E.name,
          kind: E.kind,
          location: E.location,
        })
        .from(E)
        .where(
          and(
            eq(E.organizationId, org),
            estIn(E.establishmentId),
            isNull(E.archivedAt),
            or(
              contientMots([E.name, E.location], q),
              ...(kindLike.length ? [inArray(E.kind, kindLike as (typeof E.kind._.data)[])] : []),
            ),
          ),
        )
        .orderBy(pertinence(E.name, q), asc(E.name))
        .limit(max)
        .then((rows) => ({
          key: "haccp",
          label: "HACCP : équipements",
          items: rows.map((x) => ({
            id: x.id,
            title: x.name,
            detail: [equipmentKindLabel(x.kind), x.location].filter(Boolean).join(" · "),
            href: `/haccp/equipements?e=${x.est}#equipement-${x.id}`,
            est: x.est,
          })),
        })),
    );
    // « 15 décembre » est une date, pas un numéro de lot ; « 15/12 » peut être les deux.
    if (!family && /\d/.test(q) && !(/\p{L}/u.test(q) && typedDay(q, today)))
      tasks.push(
        Promise.resolve({
          key: "lots",
          label: "HACCP : traçabilité",
          items: [
            {
              id: `lot:${q}`,
              title: `Chercher le lot « ${q} »`,
              detail: "Réceptions, étiquettes et préparations qui portent ce numéro ou ce produit",
              // Un rappel concerne tous les restaurants, même quand un seul est choisi dans l'en-tête (C08-189).
              href: `/haccp/tracabilite/lot?${new URLSearchParams({ ...(ests.length > 1 && { e: "all" }), q })}`,
            },
          ],
        }),
      );
  }

  for (const f of moreFamilies({ ctx, q, montant, ests, today, dbx }))
    chercher(f.key, async (max) => ({ key: f.key, label: f.label, items: await f.run(max) }));

  // Une famille en panne ne cache plus les autres : la page dit que la liste est incomplète.
  const found = await Promise.all(tasks.map((t) => t.catch(logged("recherche", "error" as const))));
  // « Chercher le lot » est un raccourci : il suit les fiches réellement trouvées (« 4 883,39 » ouvre d'abord l'opération).
  const groups = found
    .filter((g): g is SearchGroup => !!g && g !== "error" && g.items.length > 0)
    .sort((a, b) => Number(a.key === "lots") - Number(b.key === "lots"));
  // Une date tapée : la journée d'abord, puis ce qui contient ce texte.
  const day = family ? null : dayGroup(q, today, (p) => can(p as Parameters<typeof can>[0]), phrase);
  return { q, groups: day ? [day, ...groups] : groups, incomplete: found.includes("error") };
}
