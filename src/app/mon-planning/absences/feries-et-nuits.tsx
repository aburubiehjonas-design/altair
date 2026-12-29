/** Fériés travaillés et repos de nuit du salarié (tour 169) : seulement ce qui le concerne, rien pour les autres. */
import { Fragment } from "react";
import type { MyHolidayRights } from "@/lib/services/team/holiday-rights";
import { NIGHT_FLAT_DAYS, halvesText } from "@/lib/team/holiday-rights";
import { fmtRestHours } from "@/lib/team/leave";

const day = (d: string) => d.split("-").reverse().join("/");
const row = "flex justify-between gap-3 py-1.5";
const value = "num whitespace-nowrap font-semibold";

export function FeriesEtNuits({ r, className }: { r: MyHolidayRights; className: string }) {
  const nights = [r.night, r.nightBefore].filter((n) => n !== null);
  if (!r.holidays.length && !nights.length) return null;
  return (
    <section className={className} data-my-holiday-rights>
      <h2 className="text-body font-bold text-fg">
        {r.holidays.length ? (nights.length ? "Jours fériés et nuits" : "Jours fériés travaillés") : "Travail de nuit"}
      </h2>
      <dl className="mt-2 divide-y divide-border text-sm">
        {r.holidays.map((h) => (
          <Fragment key={h.year}>
            <div className={row}>
              <dt>Fériés travaillés en {h.year}</dt>
              <dd className={value}>{h.worked}</dd>
            </div>
            <div className={row}>
              <dt>Récupération posée (à prendre avant le {day(h.until)})</dt>
              <dd className={value}>{halvesText(h.takenHalves)}</dd>
            </div>
          </Fragment>
        ))}
        {nights.map((n) => (
          <Fragment key={n.year}>
            <div className={row}>
              <dt>
                Repos de nuit {n.flat ? "pour" : "gagné en"} {n.year}
              </dt>
              <dd className={value}>{n.flat ? `${NIGHT_FLAT_DAYS} jours` : fmtRestHours(n.restMin)}</dd>
            </div>
            <div className={row}>
              <dt>Repos de nuit posé en {n.year}</dt>
              <dd className={value}>{halvesText(n.takenHalves)}</dd>
            </div>
          </Fragment>
        ))}
      </dl>
      <p className="mt-2 text-xs text-muted">
        {r.holidays.length > 0 &&
          "Un férié travaillé donne un jour de repos ou de paie en plus, le 1er mai est à part : payé double. "}
        À titre indicatif : ce qui a déjà été payé est sur vos bulletins. Voyez avec votre responsable.
      </p>
    </section>
  );
}
