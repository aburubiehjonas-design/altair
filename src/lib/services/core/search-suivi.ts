/**
 * Recherche globale (audit 360°, chantier 08, tour 127) : ce que le restaurant nomme lui-même et qui ne se trouvait pas :
 * postes de nettoyage, contrats nuisibles et laboratoire, listes de contrôle, thermomètres, sondes, inventaires, commandes récurrentes et catégories de fiches techniques. Mêmes règles que les
 * autres familles : le droit de la page du résultat, les restaurants accessibles, lecture seule.
 */
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { hasPermission } from "@/lib/auth/permissions";
import { contientMots, pertinence } from "@/lib/db/contient";
import { schema } from "@/lib/db/pool";
import { formatPhone } from "@/lib/contact";
import { chiffresTelephone } from "@/lib/format/sans-accent";
import { pluriel } from "@/lib/format/pluriel";
import { cleaningFrequencyLabel } from "@/lib/haccp/rules";
import { effectiveRecipeCategory } from "@/lib/recipes/categories";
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
    // Entreprise contre les nuisibles, laboratoire : leur nom ou leur numéro, avec le contrat et les passages (C08-289).
    const telephone = chiffresTelephone(q);
    const prestataire = async (
      T: typeof schema.pestControlContracts | typeof schema.labContracts,
      detail: string,
      href: string,
      max: number,
    ): Promise<FoundItem[]> =>
      (
        await dbx
          .select({ id: T.id, est: T.establishmentId, name: T.providerName, phone: T.contactPhone })
          .from(T)
          .where(
            and(
              eq(T.organizationId, org),
              inArray(T.establishmentId, ids),
              isNull(T.archivedAt),
              or(
                contientMots([T.providerName, T.contactEmail], q),
                telephone.length >= 4
                  ? sql`regexp_replace(${T.contactPhone}, '\\D', '', 'g') LIKE ${`%${telephone}%`}`
                  : undefined,
              ),
            ),
          )
          .orderBy(asc(T.providerName), asc(T.id))
          .limit(max)
      ).map((x) => ({
        id: x.id,
        title: x.name,
        detail: parts(detail, x.phone && formatPhone(x.phone)),
        href,
        est: x.est,
      }));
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
            prestataire(schema.pestControlContracts, "Contrat nuisibles", "/haccp/nuisibles", max),
            prestataire(schema.labContracts, "Laboratoire d'analyses", "/haccp/laboratoire", max),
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

  if (can("recipes.view")) {
    const C = schema.recipeCategories,
      R = schema.recipes;
    out.push({
      key: "categories",
      label: "Catégories de fiches techniques",
      run: async (max) => {
        const named = await dbx
          .select({ id: C.id, name: C.name })
          .from(C)
          .where(and(eq(C.organizationId, org), contientMots([C.name], q)))
          .orderBy(pertinence(C.name, q), asc(C.sortOrder), asc(C.id));
        if (!named.length) return [];
        // Même rangement que la page : une fiche sans catégorie choisie suit son nom. Une catégorie vide n'y est pas montrée.
        const [all, recipes] = await Promise.all([
          dbx.select({ id: C.id, key: C.key, name: C.name, icon: C.icon }).from(C).where(eq(C.organizationId, org)),
          dbx
            .select({ name: R.name, course: R.course, categoryId: R.categoryId })
            .from(R)
            .where(and(eq(R.organizationId, org), isNull(R.archivedAt))),
        ]);
        const count = new Map<string, number>();
        for (const r of recipes) {
          const id = effectiveRecipeCategory(r, all).category?.id;
          if (id) count.set(id, (count.get(id) ?? 0) + 1);
        }
        return named
          .filter((x) => count.has(x.id))
          .slice(0, max)
          .map((x) => ({
            id: x.id,
            title: x.name,
            detail: pluriel(count.get(x.id)!, "fiche technique", "fiches techniques"),
            href: `/menus?categorie=${x.id}`,
          }));
      },
    });
  }
  return out;
}
