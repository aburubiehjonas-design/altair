/**
 * Recherche globale (audit 360°, chantier 08, tour 127) : ce que le restaurant nomme lui-même et qui ne se trouvait pas :
 * postes de nettoyage, listes de contrôle, thermomètres, sondes, inventaires et commandes récurrentes. Mêmes règles que les
 * autres familles : le droit de la page du résultat, les restaurants accessibles, lecture seule.
 */
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { hasPermission } from "@/lib/auth/permissions";
import { contientMots, pertinence } from "@/lib/db/contient";
import { schema } from "@/lib/db/pool";
import { cleaningFrequencyLabel } from "@/lib/haccp/rules";
import { frDate, type FoundItem } from "@/lib/services/core/search-commun";
import type { MoreFamily, MoreSearch } from "@/lib/services/core/search-more";

const parts = (...x: (string | null | undefined | false)[]) => x.filter(Boolean).join(" · ");

export function suiviFamilies({ ctx, q, ests, dbx }: MoreSearch): MoreFamily[] {
  if (!ests.length) return [];
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(ctx, p);
  const org = ctx.organizationId;
  const ids = [...ests];
  const out: MoreFamily[] = [];

  if (can("haccp.view")) {
    const nettoyage = async (max: number): Promise<FoundItem[]> => {
      const T = schema.cleaningTasks,
        Z = schema.cleaningZones;
      const rows = await dbx
        .select({ id: T.id, est: Z.establishmentId, name: T.name, zone: Z.name, frequency: T.frequency })
        .from(T)
        .innerJoin(Z, eq(Z.id, T.zoneId))
        .where(
          and(
            eq(T.organizationId, org),
            inArray(Z.establishmentId, ids),
            isNull(T.archivedAt),
            isNull(Z.archivedAt),
            contientMots([T.name, Z.name], q),
          ),
        )
        .orderBy(pertinence(T.name, q), asc(T.name), asc(T.id))
        .limit(max);
      return rows.map((x) => ({
        id: x.id,
        title: x.name,
        detail: parts("Nettoyage", x.zone, cleaningFrequencyLabel(x.frequency).toLowerCase()),
        // Le responsable ouvre le poste dans le plan ; l'équipe, la page où il se coche.
        href: can("haccp.manage") ? `/haccp/nettoyage/plan?poste=${x.id}` : "/haccp/nettoyage",
        est: x.est,
      }));
    };
    const nommes = async (
      T: typeof schema.checklistTemplates | typeof schema.haccpThermometers | typeof schema.temperatureSensors,
      detail: string,
      href: (id: string) => string,
      max: number,
    ): Promise<FoundItem[]> =>
      (
        await dbx
          .select({ id: T.id, est: T.establishmentId, name: T.name })
          .from(T)
          .where(
            and(
              eq(T.organizationId, org),
              inArray(T.establishmentId, ids),
              isNull(T.archivedAt),
              contientMots([T.name], q),
            ),
          )
          .orderBy(pertinence(T.name, q), asc(T.name), asc(T.id))
          .limit(max)
      ).map((x) => ({ id: x.id, title: x.name, detail, href: href(x.id), est: x.est }));
    out.push({
      key: "suivi",
      label: "HACCP : nettoyage et contrôles",
      run: async (max) =>
        (
          await Promise.all([
            nettoyage(max),
            nommes(
              schema.checklistTemplates,
              "Liste de contrôle",
              (id) => (can("haccp.record") ? `/haccp/checklists/${id}` : "/haccp/checklists"),
              max,
            ),
            nommes(schema.haccpThermometers, "Thermomètre", () => "/haccp/thermometres", max),
            nommes(schema.temperatureSensors, "Sonde de température", () => "/haccp/sondes", max),
          ])
        )
          .flat()
          .slice(0, max),
    });
  }

  if (can("stock.view")) {
    const I = schema.inventories;
    out.push({
      key: "inventaires",
      label: "Inventaires",
      run: async (max) =>
        (
          await dbx
            .select({ id: I.id, est: I.establishmentId, name: I.label, day: I.countDate, status: I.status })
            .from(I)
            .where(and(eq(I.organizationId, org), inArray(I.establishmentId, ids), contientMots([I.label], q)))
            .orderBy(desc(I.countDate), asc(I.id))
            .limit(max)
        ).map((x) => ({
          id: x.id,
          title: x.name ?? "Inventaire",
          detail: parts(frDate(x.day), x.status === "validated" ? "validé" : "à terminer"),
          href: `/stocks/inventaires/${x.id}`,
          est: x.est,
        })),
    });
  }

  if (can("purchases.view")) {
    const T = schema.orderTemplates,
      S = schema.suppliers;
    out.push({
      key: "recurrentes",
      label: "Commandes récurrentes",
      run: async (max) =>
        (
          await dbx
            .select({ id: T.id, est: T.establishmentId, name: T.name, supplier: S.name, active: T.active })
            .from(T)
            .innerJoin(S, eq(S.id, T.supplierId))
            .where(and(eq(T.organizationId, org), inArray(T.establishmentId, ids), contientMots([T.name], q)))
            .orderBy(desc(T.active), pertinence(T.name, q), asc(T.name), asc(T.id))
            .limit(max)
        ).map((x) => ({
          id: x.id,
          title: x.name,
          detail: parts(x.supplier, !x.active && "en pause"),
          href: can("purchases.manage") ? `/achats/commandes/recurrentes/${x.id}` : "/achats/commandes/recurrentes",
          est: x.est,
        })),
    });
  }
  return out;
}
