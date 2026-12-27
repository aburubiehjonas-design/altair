/** Réservations : les quatre chiffres en tête de page. */
import { bookingClients, UPCOMING_DAYS } from "@/lib/services/reservations/reservations-google";
import { Card } from "@/components/ui/primitives";
import type { ExpectedGroup } from "@/lib/services/reservations/reservations-groupes";
import { pluriel } from "@/lib/format/pluriel";
import type { AVenir } from "./commun";

/** Couverts, réservations venues de Google, à confirmer et clients d'accord. */
export function Chiffres({
  covers,
  groups,
  upcoming,
  clients,
}: {
  covers: number;
  /** Groupes du Club attendus sur les mêmes jours. */ groups: readonly ExpectedGroup[];
  upcoming: AVenir;
  /** Null sans le droit de voir les clients. */ clients: Awaited<ReturnType<typeof bookingClients>>;
}) {
  return (
    <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
      <Card>
        <p className="text-xs text-muted">Couverts réservés</p>
        <p className="num mt-2 text-h2 font-bold leading-none text-fg" data-covers-total>
          {covers}
        </p>
        <p className="text-xs text-muted">{UPCOMING_DAYS} prochains jours</p>
        {groups.length > 0 && (
          <p className="text-xs text-muted" data-covers-groups>
            et {groups.reduce((n, g) => n + g.people, 0)} pers. en {pluriel(groups.length, "groupe")}
          </p>
        )}
      </Card>
      <Card>
        <p className="text-xs text-muted">Venues de Google</p>
        <p className="num mt-2 text-h2 font-bold leading-none text-fg">{upcoming.fromGoogle}</p>
        <p className="text-xs text-muted">réservations à venir</p>
      </Card>
      <Card>
        <p className="text-xs text-muted">À confirmer</p>
        <p className="num mt-2 text-h2 font-bold leading-none text-fg">{upcoming.pending}</p>
      </Card>
      <Card>
        <p className="text-xs text-muted">Clients d&apos;accord</p>
        {clients ? (
          <>
            <p className="num mt-2 text-h2 font-bold leading-none text-fg">
              {clients.email} · {clients.whatsapp}
            </p>
            <p className="text-xs text-muted">e-mail · WhatsApp, parmi ceux qui ont réservé</p>
          </>
        ) : (
          <p className="mt-2 text-sm text-muted">Donnée manquante</p>
        )}
      </Card>
    </div>
  );
}
