"use client";
import { memo } from "react";
import { deNom } from "@/lib/format/lieu";
import { Img } from "@/components/ui/img";
import type { EmargementPunch, EmargementRow } from "@/lib/services/team/emargement";
import { CLOCK_SOURCE_LABEL } from "@/lib/team/clock";
import { EMARGEMENT_STATUS_LABEL, MAX_REAL_BREAK_MINUTES } from "@/lib/team/emargement";
import { STATUS_CLASS, field, hm } from "./emargement-commun";
import { memesHeures, type Emargement } from "./emargement-etat";

// Contenu d'une ligne : le même dans le tableau (ordinateur) et dans les cartes (téléphone, tablette). Chaque cellule n'est
// redessinée que si ce qu'elle affiche a changé.

type Ligne = { r: EmargementRow };

/** Horaires du planning. */
export const Planifie = memo(function Planifie({ r }: Ligne) {
  return r.planned ? (
    <>
      <p>
        {hm(r.planned.start)} - {hm(r.planned.end)}
      </p>
      <p className="text-xs text-muted">Pause : {r.planned.breakMinutes} min</p>
    </>
  ) : (
    <span className="text-xs font-medium text-danger">Pas de shift prévu</span>
  );
});

/** Arrivée, départ et pause pointés. */
export const Emarge = memo(function Emarge({ r }: Ligne) {
  return (
    <>
      {r.clocked.in ? (
        <p>
          <PunchTime p={r.clocked.in} /> -{" "}
          {r.clocked.out ? <PunchTime p={r.clocked.out} /> : <span className="text-info">en cours</span>}
        </p>
      ) : (
        <p className={r.status === "a_venir" || r.status === "annule" ? "text-muted" : "font-medium text-danger"}>
          Aucun
        </p>
      )}
      <p className="text-xs text-muted">
        Pause :{" "}
        {r.clocked.breakMinutes !== null && r.clocked.breakMinutes > 0
          ? `${r.clocked.breakMinutes} min`
          : r.clocked.in
            ? "non pointée"
            : "0 min"}
      </p>
    </>
  );
});

/** Photos (ou signatures) prises à l'arrivée et au départ. */
export const Controle = memo(function Controle({ r }: Ligne) {
  return !r.clocked.in && !r.clocked.out ? (
    <span className="text-xs text-muted" data-no-punch>
      {["a_venir", "en_retard"].includes(r.status) ? "Pas encore pointé" : "Pas de pointage"}
    </span>
  ) : (
    <div className="flex gap-1.5">
      <Thumb p={r.clocked.in} label="arrivée" />
      <Thumb p={r.clocked.out} label="départ" />
    </div>
  );
});

/** Heures réelles, et la marque des services qui se chevauchent (C02-300). */
export const Reel = memo(function Reel({ r, e }: Ligne & { e: Emargement }) {
  return (
    <>
      <HeuresReelles r={r} e={e} />
      {e.doubled.has(r.key) && (
        <p className="text-xs font-semibold text-danger" data-chevauche>
          Chevauche son autre service
        </p>
      )}
    </>
  );
}, memesHeures);

/** Heures réelles : validées, à saisir, ou « Pas venu ». */
function HeuresReelles({ r, e }: Ligne & { e: Emargement }) {
  const { draftOf, set, toggle, editable } = e;
  const d = draftOf(r);
  return r.status === "valide" && r.real ? (
    <>
      <p>
        {hm(r.real.start)} - {hm(r.real.end)}
      </p>
      <p className="text-xs text-muted">
        Pause : {r.real.breakMinutes} min{r.meals ? " · repas" : ""}
      </p>
    </>
  ) : r.status === "absent_valide" ? (
    <p className="text-muted">Absent</p>
  ) : !editable(r) ? (
    <p className="text-muted">—</p>
  ) : d.mode === "noshow" ? (
    <p className="flex items-center gap-2">
      <span className="font-medium text-danger">Pas venu</span>
      <button
        type="button"
        onClick={() => set(r.key, { mode: r.real ? "hours" : "empty" })}
        className="text-xs text-accent hover:underline"
      >
        Annuler
      </button>
    </p>
  ) : d.mode === "empty" ? (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => {
          set(r.key, { mode: "noshow" });
          toggle(r.key, true);
        }}
        className="font-medium text-danger hover:underline"
      >
        Pas venu ?
      </button>
      <button
        type="button"
        onClick={() => set(r.key, { mode: "hours" })}
        className="text-xs text-accent hover:underline"
      >
        Saisir les heures
      </button>
    </div>
  ) : (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1">
        <input
          type="time"
          value={d.start}
          onChange={(ev) => set(r.key, { start: ev.target.value })}
          aria-label={`Début réel ${r.employee.name}`}
          className={`${field} w-[92px]`}
        />
        <span aria-hidden>-</span>
        <input
          type="time"
          value={d.end}
          onChange={(ev) => set(r.key, { end: ev.target.value })}
          aria-label={`Fin réelle ${r.employee.name}`}
          className={`${field} w-[92px]`}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <label className="flex items-center gap-1">
          Pause{" "}
          <input
            type="number"
            min={0}
            max={MAX_REAL_BREAK_MINUTES}
            value={d.pause}
            onChange={(ev) => set(r.key, { pause: ev.target.value })}
            aria-label={`Pause réelle ${r.employee.name}`}
            className={`${field} h-7 w-14 px-1.5 text-xs`}
          />{" "}
          min
        </label>
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={d.meal}
            onChange={(ev) => set(r.key, { meal: ev.target.checked })}
            className="h-3.5 w-3.5 accent-[var(--accent)]"
          />
          Repas
        </label>
        {r.real?.breakUnended && (
          <span className="font-semibold text-warning" data-pause-sans-fin>
            Fin de pause oubliée ? Vérifiez la durée
          </span>
        )}
        {r.real?.farFromPlan && (
          <span className="font-semibold text-warning" data-loin-du-prevu>
            {r.real.farFromPlan} : vérifiez
          </span>
        )}
        {r.real && !r.real.breakClocked && (
          <span title="Pause non pointée : la pause prévue est reprise">pause prévue</span>
        )}
        <button
          type="button"
          onClick={() => {
            set(r.key, { mode: "noshow" });
            toggle(r.key, true);
          }}
          className="text-danger hover:underline"
        >
          Pas venu ?
        </button>
      </div>
    </div>
  );
}

export function Coche({ r, e }: Ligne & { e: Emargement }) {
  return (
    <input
      type="checkbox"
      aria-label={`Sélectionner ${r.employee.name}`}
      checked={e.checked.has(r.key)}
      onChange={(ev) => e.toggle(r.key, ev.target.checked)}
      className="h-5 w-5 accent-[var(--accent)]"
    />
  );
}

export const Statut = memo(function Statut({ r }: Ligne) {
  return (
    <span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_CLASS[r.status]}`}>
      {EMARGEMENT_STATUS_LABEL[r.status]}
    </span>
  );
});

export const Voir = memo(function Voir({ r, onOpen }: Ligne & { onOpen: (key: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(r.key)}
      aria-label={`Voir les pointages ${deNom(r.employee.name)}`}
      className="h-10 rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
    >
      Voir
    </button>
  );
});

function PunchTime({ p }: { p: EmargementPunch }) {
  return (
    <span
      className={p.offPlan ? "font-medium text-danger" : "text-fg"}
      title={`${CLOCK_SOURCE_LABEL[p.source] ?? p.source}${p.status === "a_valider" ? ", à valider" : ""}`}
    >
      {hm(p.time)}
      {p.status === "a_valider" ? " (à valider)" : ""}
    </span>
  );
}

function Thumb({ p, label }: { p: EmargementPunch | null; label: string }) {
  // Audit RH R-12 : une vignette parlante (photo, sinon signature, sinon un mot), plus de sablier.
  if (!p)
    return (
      <span
        className="grid h-11 w-11 place-items-center rounded-lg border border-dashed border-border text-center text-xs leading-tight text-muted"
        title={`Pas de pointage de ${label}`}
      >
        {label === "départ" ? "Pas de départ" : "Pas d'arrivée"}
      </span>
    );
  if (!p.photo)
    return p.signature ? (
      <Img
        src={`/pointeuse/signature/${p.id}`}
        alt={`Signature de l'${label} à ${p.time}`}
        loading="lazy"
        className="h-11 w-11 rounded-lg border border-border bg-white object-contain p-0.5"
      />
    ) : (
      <span
        className="grid h-11 w-11 place-items-center rounded-lg border border-dashed border-border text-xs text-muted"
        title={`Pas de photo à l'${label}`}
      >
        Sans photo
      </span>
    );
  return (
    <a href={`/pointeuse/photo/${p.id}`} target="_blank" rel="noopener">
      <Img
        src={`/pointeuse/photo/${p.id}`}
        alt={`Photo de l'${label} à ${p.time}`}
        loading="lazy"
        className="h-11 w-11 rounded-lg object-cover"
      />
    </a>
  );
}
