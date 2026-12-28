import { offerShown } from "@/lib/billing/switch";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { monthQuote } from "@/lib/billing/pricing";
import { monthBalances, restaurantsToCover } from "@/lib/platform/costs";
import { addDays } from "@/lib/billing/calendar";
import { billingRevenue } from "@/lib/services/billing/revenue";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { platformCosts } from "@/lib/services/platform/platform-costs";
import { todayParis } from "@/lib/web/scope";
import { Card, CardTitle, EmptyState } from "@/components/ui/primitives";
import { platformMetadata } from "../metadata";
import { AjouterCout, Consommation, LigneCout, ParMois, Tuiles } from "./couts-parties";

export const generateMetadata = platformMetadata("Administration ALTAIR · Coûts");
export const dynamic = "force-dynamic";

/** Admin ALTAIR › Clients › Coûts (audit 360° chantier 14) : ce que coûte ALTAIR, d'après les factures saisies ici. */
export default async function PlatformCostsPage() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const today = todayParis();
  /** Échéance annuelle dans le mois : mise en avant, le temps de la garder ou de l'arrêter. */
  const soon = addDays(today, 30);
  const [c, revenue] = await Promise.all([platformCosts(s.user.id, today), billingRevenue(s.user.id)]);
  const price = monthQuote().ht;
  const needed = restaurantsToCover(c.yearly && c.yearly.div(12), price);
  const { places } = revenue.paying;
  // Du mois en cours au premier mois connu, sans trou, trois au moins.
  const recent = monthBalances(c.months, revenue.months).reverse();
  const balances = recent.slice(0, Math.max(3, recent.findLastIndex((m) => m.cost || !m.received.isZero()) + 1));
  return (
    <div className="grid gap-6" data-couts>
      <Tuiles c={c} />

      <Card data-couts-liste>
        <CardTitle
          hint="Un prix change ? « Nouveau prix » : les mois passés gardent l'ancien."
          action={<AjouterCout today={today} />}
        >
          Coûts enregistrés
        </CardTitle>
        {c.lines.length === 0 ? (
          <EmptyState title="Aucun coût enregistré">
            Ajoutez le serveur, le nom de domaine et les comptes Apple et Google d&apos;après vos factures.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {c.lines.map((l) => (
              <LigneCout key={l.id} l={l} today={today} soon={soon} />
            ))}
          </ul>
        )}
      </Card>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <div className="grid gap-6">
          <Card data-couts-ia>
            <CardTitle>Intelligence artificielle</CardTitle>
            <p className="text-sm">
              ALTAIR n&apos;appelle aucun service d&apos;IA payant : IA.LTAIR répond avec ses propres règles et vos
              données. Son coût est inclus dans le serveur.
            </p>
          </Card>
          {offerShown() && <ParMois balances={balances} needed={needed} price={price} places={places} />}
        </div>
        <Consommation usage={c.usage} />
      </div>
    </div>
  );
}
