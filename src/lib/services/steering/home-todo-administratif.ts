/** Accueil « À faire » : administratif (sécurité, entretien, comptes reliés, documents). */
import { fromDueDocuments, fromMissingPapers } from "@/lib/home/todo";
import { ADS_BACK } from "@/lib/services/marketing/ads";
import { brokenConnections } from "@/lib/services/account/connect";
import { groupPapers } from "@/lib/services/administratif/administratif-ensemble";
import { maintenanceTodos } from "@/lib/services/administratif/administratif-entretien";
import { safetyTodos } from "@/lib/services/administratif/administratif-securite";
import { dueDocuments } from "@/lib/services/finance/business-docs-lecture";
import type { LectureAccueil } from "@/lib/services/steering/home-todo-lecture";

/** Comptes qui se relient sur leur propre page ; les autres s'ouvrent dans leur ligne de Réglages › Connexions. */
const CONNECTION_PAGE: Record<string, string> = {
  gmail: "/equipe/emails",
  pennylane: "/banque/pennylane",
  cashpad: "/ventes/caisse",
  meta_ads: ADS_BACK,
};
/** Le lien ouvre le restaurant touché quand la page n'en montre qu'un à la fois. */
export function connectionHref(key: string, establishmentId: string | null): string {
  const own = CONNECTION_PAGE[key];
  const e = establishmentId && (own || key === "meta") ? `?e=${establishmentId}` : "";
  return own ? `${own}${e}` : `/administration/connexions${e}#cx-${key}`;
}

/** Sécurité, pannes et comptes reliés qui ne répondent plus. */
export function securiteEtEntretien({ ctx, packs, today, ests, ids, multi, can, jobs, safe }: LectureAccueil): void {
  // Sécurité (audit 360°, chantier 06) : module Administratif, commun à tous les comptes.
  if (can("compliance.view") && (can("documents.manage") || can("compliance.manage")))
    for (const e of ests)
      jobs.push(
        safe("administratif", "securite", () => safetyTodos(ctx, e, { rh: packs.includes("rh"), multi, today })),
      );

  // Pannes et entretien : pour qui les suit ou valide les devis, même sans le menu Administratif (chef de cuisine).
  if (can("maintenance.view") && (can("maintenance.manage") || can("maintenance.approve")))
    for (const e of ests)
      jobs.push(safe("administratif", "entretien", () => maintenanceTodos(ctx, e, { multi, today })));

  // Un compte relié qui ne répond plus : les chiffres et les avis ne se mettent plus à jour, sans que rien d'autre ne le dise.
  if (can("connect.manage"))
    jobs.push(
      safe("administratif", "connexions", async () =>
        (await brokenConnections(ctx, ids, packs)).map((c) => ({
          key: `administratif-connexion-${c.key}`,
          module: "administratif" as const,
          level: "semaine" as const,
          title: c.key === "meta" ? `${c.name} ne répondent plus` : `${c.name} ne répond plus`,
          detail: [c.stops, multi ? c.places.join(", ") : null].filter(Boolean).join(" · "),
          date: null,
          amount: null,
          minutes: 5,
          href: connectionHref(c.key, c.establishmentId),
          action: "Relier",
        })),
      ),
    );
}

/** Documents à échéance et papiers manquants. */
export function documentsDus({ ctx, now, today, ests, ids, multi, where, can, jobs, safe }: LectureAccueil): void {
  if (can("compliance.view") && can("documents.manage")) {
    jobs.push(
      safe("administratif", "documents", async () =>
        fromDueDocuments(await dueDocuments(ctx, ids, today), (d) => where(d.establishment)),
      ),
    );
    if (can("documents.view"))
      jobs.push(
        safe("administratif", "papiers", async () =>
          fromMissingPapers(await groupPapers(ctx, { now, ids: ests.map((e) => e.id) }), multi),
        ),
      );
  }
}
