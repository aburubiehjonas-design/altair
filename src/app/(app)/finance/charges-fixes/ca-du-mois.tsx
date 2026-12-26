/** Charges fixes : chiffre d'affaires du mois, jour par jour. */
import { Money, formatEUR } from "@/lib/finance";
import { Card, CardTitle } from "@/components/ui/primitives";
import { PhoneFold } from "@/components/ui/phone-fold";
import { dayName, type ChargesDuMois } from "./charges-commun";

export function CaDuMois({
  r,
  fullMonth,
  today,
}: {
  r: ChargesDuMois["result"];
  fullMonth: { from: string; to: string };
  today: string;
}) {
  if (r.revenueFromBooks === "all")
    return (
      <Card className="mt-6" data-books-revenue>
        <CardTitle>Chiffre d&apos;affaires du mois</CardTitle>
        <p className="text-sm text-muted">
          Pas de caisse reliée : chiffre d&apos;affaires saisi par le comptable dans Pennylane, connu pour le mois
          entier seulement, sans détail jour par jour.
        </p>
      </Card>
    );
  if (r.revenueHt.value === null)
    return (
      <Card className="mt-6" data-no-revenue>
        <CardTitle>Chiffre d&apos;affaires par jour</CardTitle>
        <p className="text-sm text-muted">
          Donnée manquante : aucune vente de caisse importée et aucun chiffre d&apos;affaires du comptable pour ce mois
          entier.
        </p>
      </Card>
    );
  return (
    <Card className="mt-6">
      <CardTitle hint="CA HT de la caisse, jour par jour.">Chiffre d&apos;affaires par jour</CardTitle>
      {r.revenueFromBooks === "some" && (
        <p className="mb-2 text-xs text-muted" data-books-some>
          Établissements sans caisse : chiffre d&apos;affaires du comptable, connu pour le mois entier seulement (pas
          dans cette grille).
        </p>
      )}
      <PhoneFold label="Voir les jours">
        <Jours r={r} fullMonth={fullMonth} today={today} />
      </PhoneFold>
    </Card>
  );
}

function Jours({
  r,
  fullMonth,
  today,
}: {
  r: ChargesDuMois["result"];
  fullMonth: { from: string; to: string };
  today: string;
}) {
  const days = new Map(r.dailyRevenueHt.map((d) => [d.date, d.amountHt] as const));
  const allDays: string[] = [];
  for (let d = fullMonth.from; d <= fullMonth.to;) {
    allDays.push(d);
    const n = new Date(`${d}T12:00:00Z`);
    n.setUTCDate(n.getUTCDate() + 1);
    d = n.toISOString().slice(0, 10);
  }
  const maxDay = Math.max(1, ...r.dailyRevenueHt.map((d) => Number(d.amountHt)));
  return (
    <ol className="grid grid-cols-2 gap-1 text-xs sm:grid-cols-4 lg:grid-cols-7" data-daily-revenue>
      {allDays.map((d) => {
        const raw = days.get(d);
        const v = raw !== undefined && Number(raw) !== 0 ? raw : undefined;
        return (
          <li key={d} className="rounded-lg border border-border px-2 py-1">
            <span className="text-muted">
              {dayName(d)} {Number(d.slice(8, 10))}
            </span>
            <span className="block font-medium tabular-nums">
              {v !== undefined ? (
                formatEUR(Money.of(v))
              ) : d > today ? (
                "·"
              ) : d === today ? (
                <span className="text-muted">En cours</span>
              ) : (
                <span className="text-muted">Aucune vente</span>
              )}
            </span>
            {v !== undefined && (
              <span
                aria-hidden
                className="mt-1 block h-1 rounded bg-accent"
                style={{ width: `${Math.max(4, Math.round((Number(v) / maxDay) * 100))}%` }}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}
