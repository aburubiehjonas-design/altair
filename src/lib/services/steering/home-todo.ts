/**
 * Accueil « À faire » (v0.448) : rassemble les tâches déjà calculées par chaque module, pour les modules cochés sur le
 * compte et seulement là où la personne peut agir (rôles par module). Aucune donnée nouvelle : RH « À surveiller »,
 * fin de mois, HACCP « À faire maintenant », Achats (commandes du jour, réceptions, commandes à valider, avoirs,
 * hausses de prix) et avis sans réponse. Chaque lecture passe par le service du module (droits, organisation, établissement).
 * Une source illisible est sautée sans bloquer l'accueil.
 */
import { hasPermission, canReadPayroll, type AccessContext } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import type { PackCode } from "@/lib/modules/packs";
import { todayParis } from "@/lib/web/scope";
import { defaultCloseMonth, monthLabel } from "@/lib/team/month-close";
import {
  dayMoment,
  fromHaccpNow,
  fromWatchItem,
  groupAcrossPlaces,
  parisHourOf,
  plural,
  rankTodos,
  type DayMoment,
  type TodoModule,
  type TodoTask,
} from "@/lib/home/todo";
import { listEstablishments } from "@/lib/services/account/structure";
import { rhWatch } from "@/lib/services/team/rh-overview";
import { monthAlreadySent } from "@/lib/services/finance/month-close";
import { haccpNow } from "@/lib/services/haccp/haccp-now";
import { receptionsByDate } from "@/lib/services/purchasing/order-catalog";
import { pendingApprovals } from "@/lib/services/purchasing/purchase-budgets";
import { pendingCredits } from "@/lib/services/purchasing/order-control";
import { priceRiseAlerts } from "@/lib/services/purchasing/price-rise-alerts";
import { safetyTodos } from "@/lib/services/administratif/administratif-securite";
import { listReviews } from "@/lib/services/marketing/reputation";

/** Au-delà, l'accueil ne parcourt pas tous les établissements un par un (les pages des modules restent complètes). */
const MAX_ESTABLISHMENTS = 6;

async function safe<T>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    console.error(`[accueil-a-faire] ${label}`, e);
    return fallback;
  }
}

export interface HomeTodo {
  tasks: TodoTask[];
  byModule: Record<TodoModule, number>;
  today: string;
  moment: DayMoment;
  /** Établissements parcourus par l'accueil et total du compte (au-delà de 6, l'accueil le dit). */
  sites: { read: number; total: number };
}

export async function homeTodo(
  ctx: AccessContext,
  packs: readonly PackCode[],
  now: Date = new Date(),
): Promise<HomeTodo> {
  const today = todayParis(now);
  const allEsts = await listEstablishments(ctx);
  const ests = allEsts.slice(0, MAX_ESTABLISHMENTS).map((r) => ({ id: r.e.id, name: r.e.name }));
  const multi = ests.length > 1;
  const where = (name: string) => (multi ? name : null);
  const ids = ests.map((e) => e.id);
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(ctx, p);
  const jobs: Promise<TodoTask[]>[] = [];

  if (packs.includes("rh") && can("team.manage")) {
    for (const e of ests)
      jobs.push(
        safe(
          "rh",
          async () =>
            (await rhWatch(ctx, e.id, today)).items.map((i) => {
              const t = fromWatchItem(i, multi ? `-${e.id}` : "");
              return multi ? { ...t, detail: `${t.detail} · ${e.name}`, place: e.name } : t;
            }),
          [],
        ),
      );
    // Fin de mois : du 1er au 10, tant que le mois précédent n'est pas parti chez la comptable.
    if (canReadPayroll(ctx) && can("clock.manage") && Number(today.slice(8, 10)) <= 10) {
      const month = defaultCloseMonth(today);
      for (const e of ests)
        jobs.push(
          safe(
            "fin-de-mois",
            async () =>
              (await monthAlreadySent(ctx, e.id, month))
                ? []
                : [
                    {
                      key: `rh-mois-${e.id}`,
                      module: "rh" as const,
                      level: "semaine" as const,
                      title: `Envoyer ${monthLabel(month)} à la comptable`,
                      detail: ["avant le 10", where(e.name)].filter(Boolean).join(" · "),
                      date: `${today.slice(0, 7)}-10`,
                      amount: null,
                      minutes: 10,
                      href: `/rh/fin-de-mois?e=${e.id}&mois=${month}`,
                      action: "Préparer",
                      ...(multi ? { place: e.name } : {}),
                    },
                  ],
            [],
          ),
        );
    }
  }

  if (packs.includes("haccp") && can("haccp.record")) {
    for (const e of ests)
      jobs.push(
        safe(
          "haccp",
          async () => {
            const r = await haccpNow(ctx, e.id, now);
            return r.open
              ? fromHaccpNow(r.tasks, today, { establishment: where(e.name), homeHref: `/haccp?e=${e.id}` }).map((t) =>
                  multi ? { ...t, place: e.name } : t,
                )
              : [];
          },
          [],
        ),
      );
  }

  if (packs.includes("achats") && can("purchases.manage")) {
    // Plus de rappel « Commander <fournisseur> » (Jonas 15/12/2026 : « on sait ce qu'on doit commander et quand »).
    jobs.push(
      safe(
        "receptions",
        async () =>
          (await receptionsByDate(ctx, ids, now)).days
            .flatMap((d) => d.orders)
            .filter((o) => o.state === "en_retard" || o.state === "aujourdhui")
            .map((o) => ({
              key: `achats-recevoir-${o.id}`,
              module: "achats" as const,
              level: "semaine" as const,
              title: `Recevoir ${o.supplierName}`,
              detail: [
                o.state === "en_retard"
                  ? `attendue le ${o.expectedDate.split("-").reverse().join("/")}`
                  : "attendue aujourd'hui",
                where(o.establishmentName),
              ]
                .filter(Boolean)
                .join(" · "),
              date: o.expectedDate,
              amount: o.totalHt,
              minutes: 5,
              href: `/achats/commandes/${o.id}#reception`,
              action: "Recevoir",
            })),
        [],
      ),
    );
    jobs.push(
      safe(
        "avoirs",
        async () => {
          const list = await pendingCredits(ctx, ids, today);
          if (!list.length) return [];
          if (list.length > 3) {
            const total = Money.sum(list.map((p) => p.totalHt));
            return [
              {
                key: "achats-avoirs",
                module: "achats" as const,
                level: "semaine" as const,
                title: `${list.length} avoirs à relancer`,
                detail: `${formatEUR(total)} HT en attente`,
                date: null,
                amount: total.amount.toString(),
                minutes: list.length,
                href: "/achats/controle",
                action: "Relancer",
              },
            ];
          }
          return list.map((p) => ({
            key: `achats-avoir-${p.id}`,
            module: "achats" as const,
            level: "semaine" as const,
            title: "Avoir à relancer",
            detail: [
              p.supplierName,
              `${formatEUR(p.totalHt)} HT`,
              `attendu depuis ${p.days} j`,
              where(p.establishmentName),
            ]
              .filter(Boolean)
              .join(" · "),
            date: null,
            amount: p.totalHt.amount.toString(),
            minutes: 1,
            href: "/achats/controle",
            action: "Relancer",
          }));
        },
        [],
      ),
    );
    jobs.push(
      safe(
        "hausses",
        async () => {
          const { alerts } = await priceRiseAlerts(ctx, today);
          if (!alerts.length) return [];
          const names =
            alerts
              .slice(0, 2)
              .map((a) => a.row.item.name)
              .join(", ") + (alerts.length > 2 ? "…" : "");
          return [
            {
              key: "achats-hausses",
              module: "achats" as const,
              level: "temps" as const,
              title: alerts.length > 1 ? `${alerts.length} hausses de prix` : "Hausse de prix",
              detail: `${names} · e-mail de négociation prêt`,
              date: null,
              amount: null,
              minutes: 5,
              href: "/achats/prix/hausses",
              action: "Voir",
            },
          ];
        },
        [],
      ),
    );
  }
  if (packs.includes("achats") && can("purchases.approve")) {
    jobs.push(
      safe(
        "a-valider",
        async () => {
          const list = await pendingApprovals(ctx, ids);
          if (!list.length) return [];
          const total = Money.sum(list.map((a) => Money.of(a.totalHt)));
          return [
            {
              key: "achats-a-valider",
              module: "achats" as const,
              level: "semaine" as const,
              title:
                list.length > 1
                  ? `${list.length} commandes à valider`
                  : `Commande à valider : ${list[0]!.supplierName}`,
              detail: `${formatEUR(total)} HT`,
              date: today,
              amount: total.amount.toString(),
              minutes: 2 * list.length,
              href: list.length > 1 ? "/achats" : `/achats/commandes/${list[0]!.id}`,
              action: "Valider",
            },
          ];
        },
        [],
      ),
    );
  }

  // Sécurité (audit 360°, chantier 06) : module Administratif, commun à tous les comptes.
  if (can("compliance.view") && (can("documents.manage") || can("compliance.manage")))
    for (const e of ests)
      jobs.push(safe("securite", () => safetyTodos(ctx, e, { rh: packs.includes("rh"), multi, today }), []));

  if (packs.includes("marketing") && can("reviews.manage")) {
    jobs.push(
      safe(
        "avis",
        async () => {
          const { rows } = await listReviews(ctx, { selection: "all", filter: "a_repondre" }, today);
          if (!rows.length) return [];
          const low = rows.filter((r) => r.rating <= 2).length;
          return [
            {
              key: "marketing-avis",
              module: "marketing" as const,
              level: "temps" as const,
              title: rows.length > 1 ? `${rows.length} avis sans réponse` : "Avis sans réponse",
              detail: low
                ? `dont ${plural(low, "avis à 1 ou 2 étoiles", "avis à 1 ou 2 étoiles")}`
                : "réponses prêtes à relire",
              date: null,
              amount: null,
              minutes: Math.min(2 * rows.length, 30),
              href: "/reputation?f=a_repondre",
              action: "Répondre",
            },
          ];
        },
        [],
      ),
    );
  }

  // UX-28 (lot 4) : la même tâche dans plusieurs restaurants, une seule ligne.
  const moment = dayMoment(parisHourOf(now));
  const tasks = groupAcrossPlaces(rankTodos((await Promise.all(jobs)).flat(), moment));
  const byModule: Record<TodoModule, number> = {
    haccp: 0,
    rh: 0,
    achats: 0,
    marketing: 0,
    finance: 0,
    administratif: 0,
  };
  for (const t of tasks) byModule[t.module] += 1;
  return { tasks, byModule, today, moment, sites: { read: ests.length, total: allEsts.length } };
}
