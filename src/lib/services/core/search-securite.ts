/**
 * Recherche globale (audit 360°, chantier 06, tours 190 à 192) : contrôles, exercices et travaux du registre de sécurité, risques
 * du document unique, équipements et pannes suivis par une société. Mêmes règles que les autres familles : le droit de la page
 * du résultat, les restaurants accessibles, lecture seule. Ni les accidents ni les équipements remis à un salarié.
 */
import {
  and,
  asc,
  desc,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from "drizzle-orm";
import { resultLabel, SAFETY_TOPICS } from "@/lib/admin/safety";
import { hasPermission } from "@/lib/auth/permissions";
import { HAZARDS, hazardLabel } from "@/lib/compliance/duerp";
import { contientMots, pertinence } from "@/lib/db/contient";
import { schema, type DB } from "@/lib/db/pool";
import { trouveMots } from "@/lib/format/sans-accent";
import { frDate } from "@/lib/services/core/search-commun";
import type { MoreFamily, MoreSearch } from "@/lib/services/core/search-more";

const parts = (...x: (string | null | undefined | false)[]) => x.filter(Boolean).join(" · ");

/** Une visite notée porte ce nom de société : l'équipement ou la panne se retrouve par elle (C06-391). */
export const visitedBy = (
  dbx: DB,
  organizationId: string,
  link: "equipment" | "issue",
  id: SQLWrapper,
  q: string,
): SQL => {
  const V = schema.maintenanceInterventions;
  return exists(
    dbx
      .select({ un: sql`1` })
      .from(V)
      .where(
        and(
          eq(link === "issue" ? V.issueId : V.equipmentId, id),
          eq(V.organizationId, organizationId),
          isNull(V.cancelledAt),
          isNotNull(V.provider),
          contientMots([V.provider], q),
        ),
      ),
  );
};

export function securiteFamilies({ ctx, q, ests, dbx }: MoreSearch): MoreFamily[] {
  if (!ests.length || !hasPermission(ctx, "compliance.view")) return [];
  const org = ctx.organizationId;
  const ids = [...ests];
  const G = schema.registerEntries,
    R = schema.duerpRisks,
    U = schema.duerpUnits;
  const hazards = HAZARDS.filter((h) => q.trim() && trouveMots(h.label, q)).map((h) => h.code as string);
  return [
    {
      key: "registre",
      label: "Registre de sécurité",
      run: async (max) =>
        (
          await dbx
            .select({
              id: G.id,
              est: G.establishmentId,
              title: G.title,
              organism: G.organism,
              on: G.performedOn,
              result: G.result,
            })
            .from(G)
            .where(
              and(
                eq(G.organizationId, org),
                inArray(G.establishmentId, ids),
                isNull(G.cancelledAt),
                or(
                  eq(G.kind, "exercice_incendie"),
                  and(
                    eq(G.kind, "controle"),
                    // Dératisation et analyses ont leur page dans HACCP.
                    inArray(
                      G.topic,
                      SAFETY_TOPICS.map((t) => t.code),
                    ),
                  ),
                ),
                contientMots([G.title, G.organism, G.observations], q),
              ),
            )
            // Le dernier contrôle d'abord : c'est lui qu'on montre.
            .orderBy(desc(G.performedOn), desc(G.createdAt), asc(G.id))
            .limit(max)
        ).map((x) => ({
          id: x.id,
          title: x.title,
          detail: parts(`le ${frDate(x.on)}`, x.organism, resultLabel(x.result)),
          href: `/administratif/securite?e=${x.est}#historique`,
          est: x.est,
        })),
    },
    {
      key: "duerp",
      label: "Document unique",
      run: async (max) =>
        (
          await dbx
            .select({
              id: R.id,
              est: R.establishmentId,
              hazard: R.hazard,
              situation: R.situation,
              unit: U.name,
              unitId: U.id,
            })
            .from(R)
            .innerJoin(U, and(eq(U.id, R.unitId), eq(U.organizationId, org)))
            .where(
              and(
                eq(R.organizationId, org),
                inArray(R.establishmentId, ids),
                isNull(R.archivedAt),
                isNull(U.archivedAt),
                or(
                  contientMots([R.situation, R.existingMeasures, R.plannedAction, R.actionOwner, U.name], q),
                  hazards.length ? inArray(R.hazard, hazards) : undefined,
                ),
              ),
            )
            .orderBy(pertinence(R.situation, q), asc(U.position), asc(R.situation), asc(R.id))
            .limit(max)
        ).map((x) => ({
          id: x.id,
          title: `${hazardLabel(x.hazard)} : ${x.situation}`,
          detail: x.unit,
          href: `/rh/duerp?e=${x.est}#unite-${x.unitId}`,
          est: x.est,
        })),
    },
  ];
}
