/**
 * Accueil « À faire » (v0.448) : rassemble les tâches déjà calculées par chaque module, pour les modules cochés sur le
 * compte et seulement là où la personne peut agir (rôles par module). Aucune donnée nouvelle : RH « À surveiller »,
 * fin de mois, HACCP « À faire maintenant », Achats (commandes du jour, réceptions, commandes à valider, avoirs,
 * hausses de prix) et avis sans réponse. Chaque lecture passe par le service du module (droits, organisation, établissement).
 * Une source illisible ne bloque pas l'accueil : elle est signalée (`failed`), jamais passée sous silence.
 * Audit 360° (v0.891) : factures fournisseurs en retard de paiement (Finance) et échéances de documents (Administratif).
 */
import { hasPermission, canReadPayroll, type AccessContext } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import type { PackCode } from "@/lib/modules/packs";
import { todayParis } from "@/lib/web/scope";
import { defaultCloseMonth, monthLabel } from "@/lib/team/month-close";
import {
  dayMoment,
  fromAbsenceRequests,
  fromClockToFix,
  fromDeliveries,
  fromDueDocuments,
  fromHaccpNow,
  fromHygieneTraining,
  fromMissingPapers,
  fromOpenGaps,
  fromWatchItem,
  fromWeekToPublish,
  groupAcrossPlaces,
  parisHourOf,
  plural,
  rankTodos,
  type DayMoment,
  type TodoModule,
  type TodoTask,
} from "@/lib/home/todo";
import {
  fromMarketingWaiting,
  fromMySignatures,
  fromPriceLists,
  fromRecurringDrafts,
  fromThermometers,
} from "@/lib/home/todo-waiting";
import { listEstablishments } from "@/lib/services/account/structure";
import { rhWatch } from "@/lib/services/team/rh-overview";
import { monthAlreadySent } from "@/lib/services/finance/month-close";
import { controlsIn } from "@/lib/haccp/now";
import { busiestPlace, type TilePlace } from "@/lib/home/lieu";
import { serviceDay } from "@/lib/haccp/service-time";
import { personnelBoard } from "@/lib/services/haccp/haccp-personnel";
import { openGaps } from "@/lib/services/haccp/haccp-corrective";
import { pendingAbsenceRequests } from "@/lib/services/team/employee-demandes";
import { clockToFix, transportToReview, weeksToPublish } from "@/lib/services/team/team-waiting";
import { ADS_BACK } from "@/lib/services/marketing/ads";
import { brokenConnections } from "@/lib/services/account/connect";
import { pendingAdvancesByPlace } from "@/lib/services/team/payroll-deductions";
import { haccpNow } from "@/lib/services/haccp/haccp-now";
import { receptionsByDate } from "@/lib/services/purchasing/order-catalog";
import { pendingApprovals } from "@/lib/services/purchasing/purchase-budgets";
import { pendingCredits } from "@/lib/services/purchasing/order-control";
import { alertingPriceRises } from "@/lib/services/purchasing/price-rise-alerts";
import { groupPapers } from "@/lib/services/administratif/administratif-ensemble";
import { maintenanceTodos } from "@/lib/services/administratif/administratif-entretien";
import { safetyTodos } from "@/lib/services/administratif/administratif-securite";
import { freshCashPositions } from "@/lib/services/finance/treasury-reminders";
import { fromTreasury } from "@/lib/home/todo-treasury";
import { overduePayables } from "@/lib/services/finance/payables";
import { dueDocuments } from "@/lib/services/finance/business-docs";
import { unansweredReviews } from "@/lib/services/marketing/reputation";
import { googlePostQueue, isStoppedGooglePost } from "@/lib/services/marketing/google-posts";
import { brokenPublishedReplies } from "@/lib/services/marketing/avis-auto-anciens";
import { failedPosts, failedPostsAlert, postsToApprove } from "@/lib/services/marketing/social-suivi";
import { listGroupBookings } from "@/lib/services/marketing/group-bookings";
import { listXhsPosts } from "@/lib/services/marketing/xiaohongshu";
import { recurringDrafts } from "@/lib/services/purchasing/order-templates";
import { receivedPriceLists } from "@/lib/services/purchasing/price-list-inbox";
import { mySignatures } from "@/lib/services/team/signatures";
import { listThermometers } from "@/lib/services/haccp/haccp-thermometers";

/**
 * Au-delà, l'accueil ne parcourt pas tous les établissements un par un (équipe, HACCP, sécurité) et le dit. Commandes,
 * avoirs, validations et factures à payer se lisent toujours pour tous, en une seule requête.
 */
export const MAX_ESTABLISHMENTS = 24;
const MODULE_ORDER: readonly TodoModule[] = ["haccp", "rh", "achats", "finance", "administratif", "marketing"];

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

export interface HomeTodo {
  tasks: TodoTask[];
  byModule: Record<TodoModule, number>;
  today: string;
  moment: DayMoment;
  /** Établissements parcourus par l'accueil et total du compte (au-delà de 24, l'accueil le dit). */
  sites: { read: number; total: number };
  /** Modules réellement lus pour cette personne, et ceux dont une lecture a échoué. */
  covered: TodoModule[];
  failed: TodoModule[];
  /** Contrôles HACCP du jour : faits, restants, en retard ; null si illisible, undefined sans droit ou restaurant fermé. */
  haccp?: {
    done: number;
    left: number;
    late: number;
    /** Service de la veille (avant 4 h). */ eve: boolean;
    /** Restaurant à ouvrir. */ at?: TilePlace;
  } | null;
}

export async function homeTodo(
  ctx: AccessContext,
  packs: readonly PackCode[],
  now: Date = new Date(),
  /** Restaurants choisis dans l'en-tête ; tous ceux de la personne par défaut. */
  only?: readonly string[],
): Promise<HomeTodo> {
  const today = todayParis(now);
  const allEsts = (await listEstablishments(ctx)).filter((r) => !only || only.includes(r.e.id));
  const ests = allEsts.slice(0, MAX_ESTABLISHMENTS).map((r) => ({ id: r.e.id, name: r.e.name }));
  const multi = allEsts.length > 1;
  const where = (name: string) => (multi ? name : null);
  const ids = allEsts.map((r) => r.e.id);
  const whereId = (id: string) => where(allEsts.find((r) => r.e.id === id)!.e.name);
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(ctx, p);
  const jobs: Promise<TodoTask[]>[] = [];
  const covered = new Set<TodoModule>(),
    failed = new Set<TodoModule>();
  /** Lance une lecture : le module compte comme lu, et un échec est retenu pour être dit à l'écran. */
  const safe = async (module: TodoModule, label: string, fn: () => Promise<TodoTask[]>): Promise<TodoTask[]> => {
    covered.add(module);
    try {
      return await fn();
    } catch (e) {
      console.error(`[accueil-a-faire] ${label}`, e);
      failed.add(module);
      return [];
    }
  };
  // Avant 4 h, le HACCP est encore dans le service de la veille : l'accueil le dit.
  const haccpDay = { done: 0, left: 0, late: 0, eve: serviceDay(now) !== today };
  const haccpPlaces: Parameters<typeof busiestPlace>[0][number][] = [];

  if (packs.includes("rh") && can("team.manage")) {
    for (const e of ests)
      jobs.push(
        safe("rh", "rh", async () =>
          (await rhWatch(ctx, e.id, today)).items
            // Les pointages sans réseau ont leur ligne plus bas, avec leur journée et le mois d'avant.
            .filter((i) => i.key !== "pointages-a-valider" || !can("clock.manage"))
            .map((i) => {
              const t = fromWatchItem(i, multi ? `-${e.id}` : "");
              // Plusieurs salariés : la page RH les nomme, la liste de l'équipe ne dit pas lesquels sont concernés.
              if (t.href === "/equipe") t.href = `/rh?e=${e.id}`;
              return multi ? { ...t, detail: `${t.detail} · ${e.name}`, place: e.name } : t;
            }),
        ),
      );
    // Fin de mois : du 1er au 10, tant que le mois précédent n'est pas parti chez la comptable.
    if (canReadPayroll(ctx) && can("clock.manage") && Number(today.slice(8, 10)) <= 10) {
      const month = defaultCloseMonth(today);
      for (const e of ests)
        jobs.push(
          safe("rh", "fin-de-mois", async () =>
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
          ),
        );
    }
  }

  if (packs.includes("rh") && can("team.manage"))
    jobs.push(
      safe("rh", "demandes-absence", async () => fromAbsenceRequests(await pendingAbsenceRequests(ctx, ids))),
      safe("rh", "planning", async () =>
        (await weeksToPublish(ctx, ids, today)).map((w) => fromWeekToPublish(w, today, whereId(w.establishmentId))),
      ),
      safe("rh", "transport", async () =>
        (await transportToReview(ctx, ids)).map(({ establishmentId, n, month }) => {
          const name = whereId(establishmentId);
          const tally = {
            key: "rh-transport",
            n,
            one: "Justificatif de transport",
            many: "Justificatifs de transport",
            end: " à vérifier",
          };
          return {
            key: `rh-transport-${establishmentId}`,
            module: "rh" as const,
            level: "semaine" as const,
            title: n > 1 ? `${n} justificatifs de transport à vérifier` : "Justificatif de transport à vérifier",
            tally,
            detail: ["avant la paie", name].filter(Boolean).join(" · "),
            date: null,
            amount: null,
            minutes: 2 * n,
            href: `/rh/transports?e=${establishmentId}&mois=${month}`,
            action: "Vérifier",
            ...(name ? { place: name } : {}),
          };
        }),
      ),
    );
  // Un pointage se corrige avec le droit de la pointeuse.
  if (packs.includes("rh") && can("team.manage") && can("clock.manage"))
    jobs.push(
      safe("rh", "pointages", async () =>
        (await clockToFix(ctx, ids, today, now)).map((c) => fromClockToFix(c, whereId(c.establishmentId))),
      ),
    );
  // Demandes d'acompte : la page des acomptes montre un restaurant à la fois, donc une ligne par restaurant.
  if (packs.includes("rh") && can("team.sensitive"))
    jobs.push(
      safe("rh", "acomptes", async () =>
        (await pendingAdvancesByPlace(ctx, ids)).map(({ establishmentId, n }) => {
          const name = allEsts.find((r) => r.e.id === establishmentId)!.e.name;
          return {
            key: `rh-acomptes-${establishmentId}`,
            module: "rh" as const,
            level: "semaine" as const,
            title: n > 1 ? `${n} demandes d'acompte` : "Demande d'acompte",
            tally: { key: "rh-acomptes", n, one: "Demande d'acompte", many: "Demandes d'acompte", end: "" },
            detail: ["à accepter ou refuser", where(name)].filter(Boolean).join(" · "),
            date: null,
            amount: null,
            minutes: 2 * n,
            href: `/rh/acomptes?e=${establishmentId}&filtre=a_traiter`,
            action: "Répondre",
            ...(multi ? { place: name } : {}),
          };
        }),
      ),
    );

  if (packs.includes("haccp") && can("haccp.record"))
    jobs.push(
      safe("haccp", "ecarts", async () => {
        const gaps = await openGaps(ctx, ids);
        return allEsts.flatMap(({ e }) =>
          fromOpenGaps(
            gaps.filter((g) => g.establishmentId === e.id),
            { establishmentId: e.id, place: where(e.name), manage: can("haccp.manage") },
          ),
        );
      }),
    );

  if (packs.includes("haccp") && can("haccp.record"))
    for (const e of ests)
      jobs.push(
        safe("haccp", "thermometres", async () =>
          fromThermometers(await listThermometers(ctx, e.id, now), now, { id: e.id, name: where(e.name) }),
        ),
      );

  if (packs.includes("haccp") && can("haccp.manage"))
    for (const e of ests)
      jobs.push(
        safe("haccp", "formation-hygiene", async () =>
          fromHygieneTraining((await personnelBoard(ctx, e.id, today)).status, {
            establishmentId: e.id,
            place: where(e.name),
          }),
        ),
      );

  if (packs.includes("haccp") && can("haccp.view")) {
    const act = can("haccp.record");
    for (const e of ests)
      jobs.push(
        safe("haccp", "haccp", async () => {
          const r = await haccpNow(ctx, e.id, now);
          if (r.open) {
            const left = controlsIn(r.tasks),
              late = controlsIn(r.tasks.filter((t) => t.state === "en_retard"));
            haccpDay.done += r.doneToday;
            haccpDay.left += left;
            haccpDay.late += late;
            haccpPlaces.push({ ...e, problems: late, activity: left || (r.doneToday ? 0.5 : 0) });
          }
          return r.open && act
            ? fromHaccpNow(r.tasks, today, {
                establishment: where(e.name),
                homeHref: `/haccp?e=${e.id}`,
                eve: haccpDay.eve,
              }).map((t) => (multi ? { ...t, place: e.name } : t))
            : [];
        }),
      );
  }

  if (packs.includes("achats") && can("purchases.manage")) {
    // Plus de rappel « Commander <fournisseur> » (Jonas 15/12/2026 : « on sait ce qu'on doit commander et quand »).
    jobs.push(
      safe("achats", "receptions", async () =>
        fromDeliveries(
          (await receptionsByDate(ctx, ids, now)).days.flatMap((d) => d.orders),
          (o) => where(o.establishmentName),
        ),
      ),
    );
    jobs.push(
      safe("achats", "avoirs", async () => {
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
      }),
    );
    jobs.push(
      safe("achats", "hausses", async () => {
        const { rising: alerts } = await alertingPriceRises(ctx, today);
        if (!alerts.length) return [];
        const names =
          alerts
            .slice(0, 2)
            .map((a) => a.item.name)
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
      }),
    );
  }
  if (packs.includes("achats") && can("purchases.approve")) {
    jobs.push(
      safe("achats", "a-valider", async () => {
        const list = await pendingApprovals(ctx, ids);
        if (!list.length) return [];
        const total = Money.sum(list.map((a) => Money.of(a.totalHt)));
        return [
          {
            key: "achats-a-valider",
            module: "achats" as const,
            level: "semaine" as const,
            title:
              list.length > 1 ? `${list.length} commandes à valider` : `Commande à valider : ${list[0]!.supplierName}`,
            detail: `${formatEUR(total)} HT`,
            date: today,
            amount: total.amount.toString(),
            minutes: 2 * list.length,
            href: list.length > 1 ? "/achats" : `/achats/commandes/${list[0]!.id}`,
            action: "Valider",
          },
        ];
      }),
    );
  }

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

  if (packs.includes("marketing") && can("reviews.manage")) {
    jobs.push(
      safe("marketing", "avis", async () => {
        const { count, low } = await unansweredReviews(
          ctx,
          // Accueil d'un seul restaurant : ses avis, pas ceux de tout le compte (C08-186).
          only?.length === 1 ? only[0]! : "all",
        );
        if (!count) return [];
        return [
          {
            key: "marketing-avis",
            module: "marketing" as const,
            level: "temps" as const,
            title: count > 1 ? `${count} avis sans réponse` : "Avis sans réponse",
            detail: low
              ? `dont ${plural(low, "avis à 1 ou 2 étoiles", "avis à 1 ou 2 étoiles")}`
              : "réponses prêtes à relire",
            date: null,
            amount: null,
            minutes: Math.min(2 * count, 30),
            href: "/reputation?f=a_repondre#avis",
            action: "Répondre",
          },
        ];
      }),
    );
  }

  if (packs.includes("achats") && can("purchases.view") && can("purchases.manage") && can("stock.manage"))
    jobs.push(
      safe("achats", "recurrentes", async () =>
        fromRecurringDrafts(
          (await recurringDrafts(ctx, ids, today)).map((d) => ({ ...d, place: whereId(d.establishmentId) })),
          today,
        ),
      ),
    );
  if (packs.includes("achats") && can("stock.view") && can("stock.manage"))
    jobs.push(safe("achats", "mercuriales", async () => fromPriceLists(await receivedPriceLists(ctx))));

  // Pour la personne elle-même : un gérant salarié a aussi son contrat ou son avenant à signer.
  if (packs.includes("rh") && can("self.view"))
    jobs.push(
      safe("rh", "a-signer", async () =>
        fromMySignatures((await mySignatures(ctx)).filter((r) => r.status === "en_attente" && r.expiresAt > now)),
      ),
    );

  // Marketing : la cloche et la page « Aujourd'hui » du module le disaient, l'accueil non.
  const publish = can("marketing.view") && can("marketing.manage"),
    reply = can("reviews.view") && can("reviews.manage"),
    groups = can("marketing.view") && can("reservations.view") && can("reservations.manage");
  if (packs.includes("marketing") && (publish || reply || groups))
    for (const e of ests)
      jobs.push(
        safe("marketing", "en-attente", async () => {
          const [failed, toApprove, broken, club, xhs, news] = await Promise.all([
            publish ? failedPosts(ctx, e.id, now) : [],
            publish ? postsToApprove(ctx, e.id, now) : [],
            reply ? brokenPublishedReplies(ctx, e.id) : [],
            groups ? listGroupBookings(ctx, e.id, today) : null,
            publish ? listXhsPosts(ctx, e.id, now) : null,
            reply ? googlePostQueue(ctx, [e.id]) : [],
          ]);
          const alert = failedPostsAlert(failed, e.id);
          return fromMarketingWaiting(
            {
              failed: alert ? { count: failed.length, href: alert.href } : null,
              toApprove,
              broken: broken.length,
              stuckNews: news.filter(isStoppedGooglePost),
              groups: club?.stats.toValidate ?? 0,
              xhs: xhs?.waiting.filter((p) => p.status === "a_valider" && p.scheduledAt >= now).length ?? 0,
            },
            { id: e.id, name: where(e.name) },
          );
        }),
      );

  if (packs.includes("finance") && can("finance.view") && can("bank.view") && can("bank.manage")) {
    jobs.push(
      safe("finance", "tresorerie", async () =>
        (await freshCashPositions(ctx, ids, today, now)).flatMap((x) =>
          fromTreasury(x.position, { establishmentId: x.id, place: whereId(x.id) }),
        ),
      ),
      safe("finance", "a-payer", async () => {
        // Ni les factures mises en attente, ni celles dont le paiement est déjà parti.
        const late = await overduePayables(ctx, ids, today);
        if (!late.length) return [];
        const total = Money.sum(late.map((p) => p.remainingTtc));
        const oldest = late[0]!;
        return [
          {
            key: "finance-a-payer",
            module: "finance" as const,
            level: "semaine" as const,
            title:
              late.length > 1
                ? `${late.length} factures en retard de paiement`
                : `Facture en retard : ${oldest.supplier ?? "fournisseur"}`,
            detail: `${formatEUR(total)} TTC · ${late.length > 1 ? "la plus ancienne était due" : "due"} le ${oldest.dueDate!.split("-").reverse().join("/")}`,
            date: oldest.dueDate,
            amount: total.amount.toString(),
            minutes: Math.min(2 * late.length, 30),
            href: "/finance/a-payer?e=" + (ids.length === 1 ? ids[0] : "all"),
            action: "Voir",
          },
        ];
      }),
    );
  }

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

  // Compte qui consulte le HACCP sans pouvoir y saisir : ses tâches ne lui sont pas montrées, on ne dit pas « tout est à jour ».
  // De même pour la comptabilité, qui ne voit de l'équipe que les demandes d'acompte.
  const handled = (m: TodoModule) =>
    covered.has(m) && (m !== "haccp" || can("haccp.record")) && (m !== "rh" || can("team.manage"));
  // UX-28 (lot 4) : la même tâche dans plusieurs restaurants, une seule ligne.
  const moment = dayMoment(parisHourOf(now));
  const tasks = groupAcrossPlaces(rankTodos((await Promise.all(jobs)).flat(), moment));
  const haccpAt = busiestPlace(
    ests.map((e) => haccpPlaces.find((p) => p.id === e.id) ?? { ...e, problems: 0, activity: 0 }),
  );
  const byModule: Record<TodoModule, number> = {
    haccp: 0,
    rh: 0,
    achats: 0,
    marketing: 0,
    finance: 0,
    administratif: 0,
  };
  for (const t of tasks) byModule[t.module] += 1;
  return {
    tasks,
    byModule,
    today,
    moment,
    sites: { read: ests.length, total: allEsts.length },
    covered: MODULE_ORDER.filter(handled),
    failed: MODULE_ORDER.filter((m) => failed.has(m)),
    ...(failed.has("haccp")
      ? { haccp: null }
      : haccpPlaces.length
        ? { haccp: { ...haccpDay, ...(haccpAt && { at: haccpAt }) } }
        : {}),
  };
}
