/** Recherche générale : restaurants, réservations et demandes de groupe. */
import { pluriel } from "@/lib/format/pluriel";
import { and, asc, desc, eq, gte, inArray, isNotNull, or, sql } from "drizzle-orm";
import { contientMots } from "@/lib/db/contient";
import { schema } from "@/lib/db/pool";
import { listEstablishments } from "@/lib/services/account/structure";
import { searchKey } from "@/lib/search/pages";
import { leadHref } from "@/lib/commercial/rules";
import { addDays, statusLabel } from "@/lib/reservations/rules";
import { TO_RECORD_DAYS } from "@/lib/services/reservations/reservations-google";
import { frDate, type Recherche } from "@/lib/services/core/search-commun";

const CLOSED_LEAD: Record<string, string> = { gagne: "gagnée", perdu: "perdue" };

/** Restaurants, réservations et demandes de groupe. */
export function chercherClientele(r: Recherche) {
  const { ctx, today, dbx, q, can, org, estIn, telephone, siret, chercher } = r;
  // Un de ses restaurants, par son nom, sa société, sa ville ou son SIRET : son accueil, ou sa fiche quand il n'y en a qu'un.
  chercher("restaurants", (max) =>
    listEstablishments(ctx, dbx).then((rows) => ({
      key: "restaurants",
      label: "Restaurants",
      items: rows
        .filter(({ e, companyName }) => {
          // Début d'un mot seulement : « sel » ne donne pas tous les restaurants de Marseille.
          const text = ` ${searchKey(`${e.name} ${e.city ?? ""} ${e.siret ?? ""}`)}`;
          const words = searchKey(siret ?? q).split(" ");
          // Raison sociale lue sur un courrier : en entier, sans quoi « SARL » donnerait tous les restaurants (C08-285).
          const company = searchKey(companyName);
          if (company.length > 2 && searchKey(q) === company) return true;
          // « 🍕 », « %%% » : aucune lettre à chercher, et tous les restaurants répondaient (C08-263).
          return q.length > 2 && !!words[0] && words.every((w) => text.includes(` ${w}`));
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
    const past = sql`${r.day} < ${today}`;
    // Une réservation passée n'a plus de page : la fiche du client la raconte, à qui peut l'ouvrir. Sans fiche, seule une
    // venue encore à noter se retrouve dans la liste (C08-283).
    const toRecord = can("reservations.manage")
      ? and(gte(r.day, addDays(today, -TO_RECORD_DAYS)), inArray(r.status, ["confirmee", "en_attente"]))
      : undefined;
    const withPage = or(gte(r.day, today), toRecord, can("customers.view") ? isNotNull(r.customerId) : undefined);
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
          customer: r.customerId,
          listed: sql<boolean>`${or(gte(r.day, today), toRecord)}`,
        })
        .from(r)
        .where(
          and(
            eq(r.organizationId, org),
            estIn(r.establishmentId),
            withPage,
            // Le client rappelle : son numéro ou son e-mail suffit, même s'il n'a pas de fiche client.
            or(
              contientMots([r.name, r.email], q),
              telephone.length >= 4
                ? sql`regexp_replace(${r.phone}, '\\D', '', 'g') LIKE ${`%${telephone}%`}`
                : undefined,
            ),
          ),
        )
        .orderBy(past, sql`case when ${r.day} >= ${today} then ${r.day} end asc`, desc(r.day), asc(r.time), asc(r.id))
        .limit(max)
        .then((rows) => ({
          key: "reservations",
          label: "Réservations",
          items: rows.map((x) => ({
            id: x.id,
            title: x.name,
            detail: [
              `${frDate(x.day)} à ${x.time}`,
              pluriel(x.covers, "couvert"),
              x.status !== "confirmee" && statusLabel(x.status).toLowerCase(),
            ]
              .filter(Boolean)
              .join(" · "),
            // La liste de Marketing › Réservations, déjà filtrée sur ce client : confirmer, changer ou annuler s'y fait.
            href: x.listed
              ? `/reservations-google?${new URLSearchParams({ e: x.est, q: x.name.slice(0, 80) })}#reservations`
              : `/clients/${x.customer}`,
            est: x.est,
          })),
        })),
    );
  }

  if (can("quotes.view")) {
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
            // Le client rappelle pour son groupe : son numéro ou son e-mail suffit (C08-286).
            or(
              contientMots([l.title, l.contactName, l.company, l.email], q),
              telephone.length >= 4
                ? sql`regexp_replace(${l.phone}, '\\D', '', 'g') LIKE ${`%${telephone}%`}`
                : undefined,
            ),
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
}
