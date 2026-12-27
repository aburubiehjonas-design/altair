/** Programme de fidélité : les chiffres en haut de la page. */
import { Card } from "@/components/ui/primitives";
import type { cardKpis } from "@/lib/services/marketing/loyalty-cards";
import { nombre } from "@/lib/format/nombre";
import type { Vue } from "./commun";

/** Membres, récompenses à offrir et remises. */
export function Totaux({ totals }: { totals: NonNullable<Vue["totals"]> }) {
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
      {(
        [
          ["Membres", totals.members, "une carte ou une visite comptée"],
          ["Récompenses à offrir", totals.rewardsAvailable, "disponibles maintenant"],
          ["À une visite", totals.oneVisitAway, "de leur prochaine récompense"],
          ["Remises en 30 jours", totals.rewardsLast30Days, "récompenses offertes"],
        ] as [string, number, string][]
      ).map(([k, v, h]) => (
        <Card key={k}>
          <p className="text-xs font-medium text-muted">{k}</p>
          <p className="num mt-2.5 text-h2 font-bold leading-none tracking-[-0.035em] text-fg" data-loyalty-total={k}>
            {nombre(v)}
          </p>
          <p className="mt-2 text-xs text-muted">{h}</p>
        </Card>
      ))}
    </div>
  );
}

/** Cartes de fidélité : ouvertes, actives, tamponnées. */
export function ChiffresCartes({ k }: { k: Awaited<ReturnType<typeof cardKpis>> }) {
  return (
    <section aria-label="Cartes de fidélité" data-card-kpis>
      <h2 className="mb-2 text-lead font-semibold text-fg">Cartes de fidélité</h2>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-6">
        {(
          [
            ["Cartes", k.cards, `${k.newThisMonth} ce mois-ci`],
            ["Actives", k.active90, "venues en 90 jours"],
            ["Revenues", k.returning, "au moins 2 passages"],
            ["Tampons", k.stampsThisMonth, "ce mois-ci"],
            ["Récompenses", k.rewardsThisMonth, "remises ce mois-ci"],
            ["Dans un Wallet", k.inWallet, "Apple ou Google"],
          ] as [string, number, string][]
        ).map(([t, v, h]) => (
          <Card key={t}>
            <p className="text-xs font-medium text-muted">{t}</p>
            <p className="num mt-2 text-h3 font-bold leading-none text-fg" data-card-kpi={t}>
              {nombre(v)}
            </p>
            <p className="mt-1.5 text-xs text-muted">{h}</p>
          </Card>
        ))}
      </div>
    </section>
  );
}
