/** Accueil « À faire » : finance (ventes qui n'arrivent plus, trésorerie, factures en retard de paiement). */
import { Money, formatEUR } from "@/lib/finance";
import { freshCashPositions } from "@/lib/services/finance/treasury-reminders";
import { fromTreasury } from "@/lib/home/todo-treasury";
import { fromMissingSales } from "@/lib/home/todo-suivi";
import { salesToImport } from "@/lib/services/finance/forecast";
import { overduePayables } from "@/lib/services/finance/payables";
import type { LectureAccueil } from "@/lib/services/steering/home-todo-lecture";

/** Ventes qui n'arrivent plus, trésorerie sous le seuil et factures en retard de paiement. */
export function finance({ ctx, packs, now, today, ids, whereId, can, jobs, safe }: LectureAccueil): void {
  if (packs.includes("finance") && can("finance.view") && can("sales.view") && can("sales.import"))
    jobs.push(safe("finance", "ventes", async () => fromMissingSales(await salesToImport(ctx, ids, today), whereId)));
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
}
