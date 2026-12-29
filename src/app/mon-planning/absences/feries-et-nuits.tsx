/** Fériés travaillés et repos de nuit du salarié (tour 169) : seulement ce qui le concerne, rien pour les autres. */
import type { MyHolidayRights } from "@/lib/services/team/holiday-rights";
import { NIGHT_FLAT_DAYS, halvesText } from "@/lib/team/holiday-rights";
import { fmtRestHours } from "@/lib/team/leave";

const day = (d: string) => d.split("-").reverse().join("/");
const row = "flex justify-between gap-3 py-1.5";
const value = "num whitespace-nowrap font-semibold";

export function FeriesEtNuits({ r, className }: { r: MyHolidayRights; className: string }) {
  if (!r.holidays.length && !r.night) return null;
  return (
    <section className={className} data-my-holiday-rights>
      <h2 className="text-body font-bold text-fg">
        {r.holidays.length ? (r.night ? "Jours fériés et nuits" : "Jours fériés travaillés") : "Travail de nuit"}
      </h2>
      <dl className="mt-2 divide-y divide-border text-sm">
        {r.holidays.map((h) => (
          <div key={h.year}>
            <div className={row}>
              <dt>Fériés travaillés en {h.year}</dt>
              <dd className={value}>{h.worked}</dd>
            </div>
            <div className={row}>
              <dt>Récupération posée (à prendre avant le {day(h.until)})</dt>
              <dd className={value}>{halvesText(h.takenHalves)}</dd>
            </div>
          </div>
        ))}
        {r.night && (
          <div>
            <div className={row}>
              <dt>Repos de nuit {r.night.flat ? "de l'année" : "gagné cette année"}</dt>
              <dd className={value}>{r.night.flat ? `${NIGHT_FLAT_DAYS} jours` : fmtRestHours(r.night.restMin)}</dd>
            </div>
            <div className={row}>
              <dt>Repos de nuit posé</dt>
              <dd className={value}>{halvesText(r.night.takenHalves)}</dd>
            </div>
          </div>
        )}
      </dl>
      <p className="mt-2 text-xs text-muted">
        {r.holidays.length > 0 &&
          "Un férié travaillé donne un jour de repos ou de paie en plus, le 1er mai est à part : payé double. "}
        À titre indicatif : ce qui a déjà été payé est sur vos bulletins. Voyez avec votre responsable.
      </p>
    </section>
  );
}
