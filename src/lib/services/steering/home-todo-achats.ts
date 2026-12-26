/** Accueil « À faire » : achats (réceptions, avoirs, hausses, commandes à valider, brouillons, mercuriales). */
import { Money, formatEUR } from "@/lib/finance";
import { fromDeliveries } from "@/lib/home/todo";
import { fromPriceLists, fromRecurringDrafts } from "@/lib/home/todo-waiting";
import { receptionsByDate } from "@/lib/services/purchasing/order-catalog";
import { pendingApprovals } from "@/lib/services/purchasing/purchase-budgets";
import { pendingCredits } from "@/lib/services/purchasing/order-control";
import { alertingPriceRises } from "@/lib/services/purchasing/price-rise-alerts";
import { recurringDrafts } from "@/lib/services/purchasing/order-templates";
import { receivedPriceLists } from "@/lib/services/purchasing/price-list-inbox";
import type { LectureAccueil } from "@/lib/services/steering/home-todo-lecture";

/** Réceptions attendues, avoirs à relancer et hausses de prix. */
export function suiviAchats({ ctx, packs, now, today, ids, where, can, jobs, safe }: LectureAccueil): void {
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
}

/** Commandes en attente d'accord. */
export function commandesAValider({ ctx, packs, today, ids, can, jobs, safe }: LectureAccueil): void {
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
}

/** Commandes récurrentes préparées et mercuriales reçues. */
export function achatsPrepares({ ctx, packs, today, ids, whereId, can, jobs, safe }: LectureAccueil): void {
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
}
