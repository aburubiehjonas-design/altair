/**
 * Admin ALTAIR › Clients : la liste cherchée, filtrée et triée, pour l'écran et pour son fichier. Informations de compte
 * seulement (nom, contact, société, modules, dates), jamais une donnée du restaurant. Super-administrateur seulement.
 */
import { and, isNull, sql } from "drizzle-orm";
import { groupBy } from "@/lib/cache/memo";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { trouveMots } from "@/lib/format/sans-accent";
import { fmtDateTime, frDate } from "@/lib/format/date-heure";
import { PACK_LABEL, isPackCode } from "@/lib/modules/packs";
import {
  countClientFilters,
  matchesClientFilter,
  matchesNumber,
  sortClients,
  type ClientFilter,
  type ClientSort,
} from "@/lib/platform/client-filters";
import { uneLigne } from "@/lib/platform/texte";
import { csvTable } from "@/lib/web/csv";
import { todayParis } from "@/lib/web/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { usageReel } from "@/lib/services/platform/data-room";
import {
  assertPlatformAdmin,
  listPlatformOrganizations,
  type PlatformOrganization,
} from "@/lib/services/platform/platform";

export type ClientRow = PlatformOrganization & {
  phones: string[];
  emails: string[];
  companies: string[];
  /** SIREN des sociétés et SIRET des établissements. */
  numbers: string[];
  /** Au moins une action enregistrée en 30 jours, comme les « comptes actifs » des Chiffres clés. */
  active30: boolean;
};

export async function clientList(
  adminUserId: string,
  input: { q?: string; filter: ClientFilter; sort: ClientSort },
  dbx: DB = defaultDb,
  now: Date = new Date(),
): Promise<{ all: ClientRow[]; counts: Record<ClientFilter, number>; found: ClientRow[] }> {
  await assertPlatformAdmin(adminUserId, dbx);
  const e = schema.establishments,
    c = schema.companies,
    o = schema.organizations;
  const since = new Date(now.getTime() - 30 * 86_400_000);
  const [orgs, places, companies, active] = await withoutTenant(() =>
    Promise.all([
      listPlatformOrganizations(adminUserId, dbx),
      dbx.select({ org: e.organizationId, phone: e.contactPhone, email: e.contactEmail, siret: e.siret }).from(e),
      dbx.select({ org: c.organizationId, name: c.legalName, siren: c.siren }).from(c),
      // Une seule action suffit par client : la recherche s'arrête à la première trouvée.
      dbx
        .select({ id: o.id })
        .from(o)
        .where(
          and(
            isNull(o.deletedAt),
            sql`EXISTS (SELECT 1 FROM audit_log WHERE audit_log.organization_id = ${o.id} AND audit_log.created_at >= ${since} AND audit_log.created_at <= ${now} AND ${usageReel("audit_log")})`,
          ),
        ),
    ]),
  );
  const activeIds = new Set(active.map((x) => x.id));
  const placesBy = groupBy(places, (x) => x.org),
    companiesBy = groupBy(companies, (x) => x.org);
  const filled = (v: (string | null)[]) => [...new Set(v.filter((x): x is string => !!x))];
  const all: ClientRow[] = orgs.map((x) => {
    const p = placesBy.get(x.id) ?? [],
      s = companiesBy.get(x.id) ?? [];
    return {
      ...x,
      phones: filled(p.map((y) => y.phone)),
      emails: filled(p.map((y) => y.email)),
      companies: filled(s.map((y) => y.name)),
      numbers: filled([...s.map((y) => y.siren), ...p.map((y) => y.siret)]),
      active30: activeIds.has(x.id),
    };
  });
  const q = uneLigne(input.q ?? "").slice(0, 100);
  const searched = q
    ? all.filter(
        (x) =>
          [x.name, x.ownerEmail ?? "", ...x.cities, ...x.groups, ...x.emails, ...x.companies].some((v) =>
            trouveMots(v, q),
          ) || matchesNumber(q, x.phones, x.numbers),
      )
    : all;
  return {
    all,
    counts: countClientFilters(searched, now),
    found: sortClients(
      searched.filter((x) => matchesClientFilter(x, input.filter, now)),
      input.sort,
    ),
  };
}

const STATE = (o: ClientRow) =>
  o.closureRequestedAt
    ? "Suppression prévue"
    : o.suspendedAt
      ? "Suspendu"
      : matchesClientFilter(o, "a-confirmer")
        ? "Adresse non confirmée"
        : "Ouvert";

/** La liste affichée, en fichier pour tableur. Le téléchargement est écrit au journal de l'administration. */
export async function exportClients(
  adminUserId: string,
  input: { q?: string; filter: ClientFilter; sort: ClientSort },
  meta: { ip: string | null } = { ip: null },
  dbx: DB = defaultDb,
): Promise<{ body: string; fileName: string }> {
  const { found } = await clientList(adminUserId, input, dbx);
  const fileName = `altair-clients-${todayParis()}.csv`;
  const body = csvTable(
    [
      "Client",
      "État",
      "Propriétaire",
      "Téléphones",
      "Sociétés",
      "SIREN ou SIRET",
      "Établissements",
      "Villes",
      "Modules",
      "Groupes",
      "Créé le",
      "Dernière connexion",
      "Actif ces 30 jours",
    ],
    found.map((x) => [
      x.name,
      STATE(x),
      x.ownerEmail ?? "Donnée manquante",
      x.phones.join(", ") || "Donnée manquante",
      x.companies.join(", ") || "Donnée manquante",
      x.numbers.join(", ") || "Donnée manquante",
      x.establishments,
      x.cities.join(", ") || "Donnée manquante",
      x.modulePacks
        .filter(isPackCode)
        .map((p) => PACK_LABEL[p])
        .join(", ") || "Aucun",
      x.groups.join(", ") || "Aucun",
      frDate(x.createdAt),
      x.lastLoginAt ? fmtDateTime(x.lastLoginAt) : "Jamais",
      x.active30 ? "Oui" : "Non",
    ]),
  );
  await withoutTenant(() =>
    writeAudit(dbx, {
      organizationId: null,
      userId: adminUserId,
      action: "platform.client_list_export",
      entityType: "platform",
      after: { fileName, rows: found.length },
      ip: meta.ip,
    }),
  );
  return { body, fileName };
}
