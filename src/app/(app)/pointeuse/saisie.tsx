/** Pointeuse : report dans le planning et pointage oublié. */
import { dayBoard } from "@/lib/services/team/clock-tableaux";
import { CLOCK_KINDS, CLOCK_KIND_LABEL, hasRepeatedHour } from "@/lib/team/clock";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card } from "@/components/ui/primitives";
import { applyPlanningAction, manualEventAction } from "./actions";

/** Actions du responsable sur la journée. */
export function Saisie({
  establishmentId,
  day,
  employees,
  canApply,
}: {
  establishmentId: string;
  day: string;
  employees: Awaited<ReturnType<typeof dayBoard>>["employees"];
  canApply: boolean;
}) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {canApply && (
        <Card>
          <h2 className="mb-1 text-lead font-semibold leading-snug text-fg">Reporter dans le planning</h2>
          <p className="mb-3 text-xs text-muted">
            Valide les shifts de la journée avec les heures pointées (arrivée, départ, pauses). Les journées incomplètes
            ou avec un pointage à valider restent à faire à la main dans le planning.
          </p>
          <ActionForm
            action={applyPlanningAction}
            hidden={{ establishmentId, day }}
            submit="Reporter les heures pointées"
            pending="Report…"
          />
        </Card>
      )}
      <PointageOublie establishmentId={establishmentId} day={day} employees={employees} />
    </div>
  );
}

/** Pointage ajouté à la main, avec son motif. */
function PointageOublie({
  establishmentId,
  day,
  employees,
}: {
  establishmentId: string;
  day: string;
  employees: Awaited<ReturnType<typeof dayBoard>>["employees"];
}) {
  return (
    <Card>
      <h2 className="mb-1 text-lead font-semibold leading-snug text-fg">Ajouter un pointage oublié</h2>
      <p className="mb-3 text-xs text-muted">Il est marqué « Saisie du responsable » avec votre nom et le motif.</p>
      {employees.length ? (
        <ActionForm action={manualEventAction} hidden={{ establishmentId, day }} submit="Ajouter" reset>
          <div className="grid gap-2 sm:grid-cols-3">
            <select
              name="employeeId"
              required
              aria-label="Salarié"
              defaultValue=""
              className="h-10 rounded-btn border border-border px-3 text-sm text-fg"
            >
              {/* Sans choix par défaut : le premier de la liste recevait le pointage d'un autre. */}
              <option value="" disabled>
                Choisir le salarié
              </option>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
            <select
              name="kind"
              aria-label="Type de pointage"
              className="h-10 rounded-btn border border-border px-3 text-sm text-fg"
            >
              {CLOCK_KINDS.map((k) => (
                <option key={k} value={k}>
                  {CLOCK_KIND_LABEL[k]}
                </option>
              ))}
            </select>
            <input
              type="time"
              name="time"
              required
              aria-label="Heure"
              className="h-10 rounded-btn border border-border px-3 text-sm text-fg"
            />
          </div>
          <input
            name="reason"
            required
            minLength={3}
            maxLength={300}
            placeholder="Motif (ex. oubli de pointage, confirmé par le chef)"
            aria-label="Motif"
            className="h-10 w-full rounded-btn border border-border px-3 text-sm text-fg"
          />
          {/* RHP-23 (v0.598) : nuit du passage à l'heure d'hiver, l'heure de 2 h a lieu deux fois. */}
          {hasRepeatedHour(day) && (
            <select
              name="dst"
              aria-label="Changement d'heure"
              defaultValue=""
              data-dst-choice
              className="h-10 w-full rounded-btn border border-border px-3 text-sm text-fg"
            >
              <option value="">Entre 2 h et 3 h du matin : préciser seulement si besoin</option>
              <option value="ete">Avant le changement d&apos;heure (1re fois)</option>
              <option value="hiver">Après le changement d&apos;heure (2e fois)</option>
            </select>
          )}
        </ActionForm>
      ) : (
        <Alert tone="info" title="Aucun salarié actif dans cet établissement." />
      )}
    </Card>
  );
}
