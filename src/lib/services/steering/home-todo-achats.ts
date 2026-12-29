/** Accueil « À faire » : achats (réceptions, avoirs, hausses, commandes à valider, brouillons, mercuriales). */
import { pluriel } from "@/lib/format/pluriel";
import { Money, addDays, formatEUR } from "@/lib/finance";
import { fromDeliveries } from "@/lib/home/todo";
import { fromPriceLists, fromRecurringDrafts } from "@/lib/home/todo-waiting";
import { fromAllergens, fromCredits, fromOrderGaps } from "@/lib/home/todo-suivi";
import { allergenMatrix } from "@/lib/services/haccp/allergen-matrix";
import { receptionsByDate } from "@/lib/services/purchasing/order-catalog";
import { pendingApprovals } from "@/lib/services/purchasing/purchase-budgets";
import { orderControlBoard, pendingCredits } from "@/lib/services/purchasing/order-control";
import { alertingPriceRises } from "@/lib/services/purchasing/price-rise-alerts";
import { recurringDrafts } from "@/lib/services/purchasing/order-templates";
import { receivedPriceLists } from "@/lib/services/purchasing/price-list-inbox-recues";
import type { LectureAccueil } from "@/lib/services/steering/home-todo-lecture";

/** Réceptions attendues, avoirs, écarts à réclamer et hausses de prix. */
export function suiviAchats({ ctx, packs, now, today, ids, where, whereId, can, jobs, safe }: LectureAccueil): void {
  if (packs.includes("achats") && can("purchases.manage")) {
    // Plus de rappel « Commander <fournisseur> » (Jonas 15/12/2026 : « on sait ce qu'on doit commander et quand »).
    jobs.push(
      safe("achats", "receptions", async () =>
        fromDeliveries(
          (await receptionsByDate(ctx, ids, now, undefined, { aRecevoir: true })).days.flatMap((d) => d.orders),
          (o) => where(o.establishmentName),
        ),
      ),
    );
    jobs.push(
      safe("achats", "avoirs", async () =>
        fromCredits((await pendingCredits(ctx, ids, today)).map((p) => ({ ...p, place: where(p.establishmentName) }))),
      ),
    );
    // Même période que la page Contrôle des commandes, pour les mêmes montants.
    if (can("purchases.view"))
      jobs.push(
        safe("achats", "ecarts-fournisseurs", async () => {
          const board = await orderControlBoard(ctx, ids, { from: addDays(today, -30), to: today });
          return fromOrderGaps(board.rows, whereId, board.truncated);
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
        const unpriced = list.reduce((n, a) => n + a.unpriced, 0);
        return [
          {
            key: "achats-a-valider",
            module: "achats" as const,
            level: "semaine" as const,
            title:
              list.length > 1 ? `${list.length} commandes à valider` : `Commande à valider : ${list[0]!.supplierName}`,
            detail: `${formatEUR(total)} HT${unpriced ? `, hors ${pluriel(unpriced, "produit")} au prix à confirmer` : ""}`,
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

/** Commandes récurrentes préparées, mercuriales reçues et allergènes à compléter. */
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
  if (packs.includes("achats") && can("recipes.view") && can("recipes.manage"))
    jobs.push(safe("achats", "allergenes", async () => fromAllergens((await allergenMatrix(ctx)).dishes)));
}
