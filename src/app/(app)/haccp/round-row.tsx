"use client";
import { deNom } from "@/lib/format/lieu";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { temperatureTapee } from "@/lib/haccp/offline-queue";
import { virguleOubliee } from "@/lib/haccp/virgule-oubliee";
import { type RoundDraft } from "@/lib/haccp/round-draft";
import { TemperatureInput, champSuivant, signedTemperature } from "@/components/haccp/temperature-input";

/** Sonde connectée active reliée à l'équipement (dernière mesure reçue, telle qu'envoyée). */
export type RoundSensor = {
  name: string;
  temperature: string | null;
  at: string | null;
  silent: boolean;
  conform: boolean | null;
};
export type RoundRow = {
  id: string;
  name: string;
  location: string | null;
  min: string | null;
  max: string | null;
  range: string;
  todayCount: number;
  expected: number;
  last: string | null;
  lastConform: boolean | null;
  sensor?: RoundSensor | null;
};

/** Valeur affichée seulement (aide à la saisie) : la conformité officielle est recalculée par le serveur en Decimal. */
const num = temperatureTapee;

export function RoundRowCard({
  r,
  hidden,
  canManage,
  draft,
  faute,
}: {
  r: RoundRow;
  hidden?: boolean;
  canManage: boolean;
  draft?: RoundDraft[string];
  faute?: string | null;
}) {
  // « Sonde connectée » d'office quand une sonde active est reliée ; « Manuel » reste toujours possible (sonde muette, contrôle croisé…).
  const [mode, setMode] = useState<Mode>(!draft && r.sensor && !r.sensor.silent ? "sonde" : "manuel");
  const negative = r.max !== null && num(r.max) <= 0;
  const [neg, setNeg] = useState(draft ? /^[-−]/.test(draft.t) : negative);
  const [digits, setDigits] = useState(draft ? draft.t.replace(/^[-−]/, "") : "");
  const value = signedTemperature(neg, digits);
  const t = value ? num(value) : NaN;
  const out =
    mode === "manuel" && !Number.isNaN(t) && ((r.min !== null && t < num(r.min)) || (r.max !== null && t > num(r.max)));
  const virgule = out ? virguleOubliee(value, r.min, r.max) : null;
  const done = r.todayCount >= r.expected;
  // Relevés du jour déjà faits et conformes : la carte se replie, le reste à faire se voit d'un coup d'œil. Un relevé hors
  // plage reste ouvert (à contrôler de nouveau), une saisie en cours aussi. Les champs repliés restent dans le formulaire.
  const [redo, setRedo] = useState(false);
  const folded = done && r.lastConform === true && mode === "manuel" && !redo && !value && !draft;
  const card = useRef<HTMLLIElement>(null);
  return (
    <li
      ref={card}
      hidden={hidden && !out && !faute}
      data-round-fait={folded ? "" : undefined}
      className={`rounded-2xl border bg-surface p-4 shadow-xs ${out ? "border-danger" : "border-border"}`}
    >
      {/* Tour 63 : téléphone couché ou clavier ouvert, la barre du bas (et son message) reste au bout de la liste. L'écran
          remontait à la carte fautive sans rien dire. Aux autres hauteurs, le message collé en bas suffit. */}
      {faute && (
        <p
          className="mb-3 hidden rounded-xl bg-danger px-3 py-2 text-sm font-semibold text-white [@media(max-height:520px)]:block"
          data-round-faute
        >
          {faute}
        </p>
      )}
      <input type="hidden" name="equipmentId" value={r.id} />
      <input type="hidden" name={`t:${r.id}`} value={mode === "manuel" ? value : ""} />
      <RowHead r={r} done={done} />
      {folded && (
        <button
          type="button"
          aria-label={`Refaire un relevé ${r.name}`}
          onClick={() => {
            flushSync(() => setRedo(true));
            card.current?.querySelector<HTMLInputElement>("[data-temp-input]")?.focus();
          }}
          className="-mb-2.5 mt-0.5 inline-flex min-h-11 touch-manipulation items-center text-sm font-semibold text-accent hover:underline"
        >
          Refaire un relevé
        </button>
      )}
      <ModeChoice name={r.name} mode={mode} setMode={setMode} folded={folded} />
      {mode === "sonde" && <SensorPanel sensor={r.sensor} canManage={canManage} />}
      <div
        role="group"
        aria-label={`Saisie ${deNom(r.name)}`}
        className="mt-3 flex items-center gap-2"
        hidden={mode === "sonde" || folded}
      >
        <TemperatureInput
          neg={neg}
          digits={digits}
          onChange={(n, d) => {
            setNeg(n);
            setDigits(d);
          }}
          ariaLabel={`Température ${r.name}`}
          defaultNeg={negative}
          invalid={out}
          buttonClassName="h-14 w-14 shrink-0 rounded-xl border border-border bg-surface-2 text-2xl font-semibold text-fg"
          inputClassName="h-14 min-w-0 flex-1 rounded-xl border px-4 text-right text-2xl font-semibold tabular-nums text-fg"
        />
        <span className="w-8 text-lg text-muted">°C</span>
      </div>
      {mode === "manuel" && negative && !neg && value !== "" && (
        <p className="mt-2 text-sm font-medium text-warning" data-temp-sign-hint>
          Température positive pour un froid négatif&nbsp;? Touchez ± pour la passer en «&nbsp;−&nbsp;».
        </p>
      )}
      {virgule && (
        <p className="mt-2 text-sm font-medium text-warning" data-temp-virgule>
          {value}&nbsp;°C&nbsp;? Si l&apos;afficheur indique {virgule}, ajoutez la virgule.
        </p>
      )}
      {out && <OutOfRange r={r} draft={draft} />}
      {mode === "manuel" && <Comment r={r} draft={draft} folded={folded} />}
    </li>
  );
}

type Mode = "sonde" | "manuel";

function RowHead({ r, done }: { r: RoundRow; done: boolean }) {
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium text-fg">{r.name}</p>
          <p className="text-xs text-muted">
            {r.location ? `${r.location} · ` : ""}Plage {r.range}
          </p>
        </div>
        <span
          className={`rounded-full px-2 py-0.5 text-xs font-semibold ${done ? "bg-success/12 text-success" : "bg-warning/12 text-warning"}`}
        >
          Aujourd&apos;hui {r.todayCount}/{r.expected}
        </span>
      </div>
      <p className="mt-1 text-xs text-muted">
        {r.last ? (
          <>
            Dernier relevé&nbsp;: {r.last}
            {r.lastConform === false && <span className="text-danger"> (hors plage)</span>}
          </>
        ) : (
          "Aucun relevé : donnée manquante"
        )}
      </p>
    </>
  );
}

function ModeChoice({
  name,
  mode,
  setMode,
  folded,
}: {
  name: string;
  mode: Mode;
  setMode: (m: Mode) => void;
  folded: boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={`Mode de relevé ${name}`}
      className={`mt-3 grid-cols-2 gap-1 rounded-xl bg-surface-2 p-1 ${folded ? "hidden" : "grid"}`}
    >
      {(
        [
          ["sonde", "Sonde connectée"],
          ["manuel", "Manuel"],
        ] as const
      ).map(([k, l]) => (
        <button
          key={k}
          type="button"
          role="radio"
          aria-checked={mode === k}
          onClick={() => setMode(k)}
          className={`min-h-11 rounded-btn text-sm font-semibold ${mode === k ? "bg-surface text-fg shadow-xs" : "text-muted hover:text-fg"}`}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

function SensorPanel({ sensor, canManage }: { sensor: RoundRow["sensor"]; canManage: boolean }) {
  return (
    <div className="mt-3 rounded-xl border border-border bg-surface-2 p-3 text-sm" data-sensor-panel>
      {!sensor ? (
        <p className="text-muted">
          Aucune sonde connectée reliée à cet équipement&nbsp;: le relevé se fera tout seul dès qu&apos;une sonde y sera
          reliée.{" "}
          {canManage ? (
            <a href="/haccp/sondes" className="font-semibold text-accent hover:underline">
              Relier une sonde
            </a>
          ) : (
            "Demandez à votre responsable de la relier."
          )}{" "}
          En attendant, passez en «&nbsp;Manuel&nbsp;».
        </p>
      ) : (
        <>
          <p className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-muted">Relevé automatique · {sensor.name}</span>
            <span
              className={`text-2xl font-semibold tabular-nums ${sensor.conform === false ? "text-danger" : "text-fg"}`}
            >
              {sensor.temperature ?? "Donnée manquante"}
            </span>
          </p>
          <p className="mt-1 text-xs text-muted">
            {sensor.at ? `Dernière mesure reçue le ${sensor.at}` : "Aucune mesure reçue pour l'instant"}
            {sensor.conform === false && (
              <span className="text-danger"> (hors plage&nbsp;: action corrective ouverte)</span>
            )}
          </p>
          {sensor.silent && (
            <p className="mt-1 text-sm font-medium text-warning">
              Sonde muette&nbsp;: faites le relevé en «&nbsp;Manuel&nbsp;».
            </p>
          )}
          <p className="mt-1 text-xs text-muted">Rien à saisir&nbsp;: la sonde enregistre elle-même le relevé.</p>
        </>
      )}
    </div>
  );
}

function OutOfRange({ r, draft }: { r: RoundRow; draft?: RoundDraft[string] }) {
  return (
    <div className="mt-3 space-y-1">
      <p className="text-sm font-medium text-danger">Hors plage&nbsp;: que faites-vous&nbsp;?</p>
      <input
        name={`a:${r.id}`}
        maxLength={500}
        list="haccp-actions"
        required
        defaultValue={draft?.a}
        enterKeyHint="next"
        onKeyDown={champSuivant}
        data-temp-suite
        aria-label={`Action corrective ${r.name}`}
        placeholder="Action corrective (obligatoire)"
        className="h-12 w-full rounded-xl border border-danger px-3 text-sm text-fg"
      />
    </div>
  );
}

function Comment({ r, draft, folded }: { r: RoundRow; draft?: RoundDraft[string]; folded: boolean }) {
  return (
    <details className="mt-2" hidden={folded} open={draft?.c ? true : undefined}>
      <summary
        aria-label={`Ajouter un commentaire : ${r.name}`}
        className="inline-flex min-h-8 cursor-pointer items-center text-xs text-muted"
      >
        Ajouter un commentaire
      </summary>
      <input
        name={`c:${r.id}`}
        defaultValue={draft?.c}
        aria-label={`Commentaire ${r.name}`}
        maxLength={500}
        enterKeyHint="next"
        onKeyDown={champSuivant}
        className="mt-2 h-10 w-full rounded-btn border border-border px-3 text-sm text-fg"
      />
    </details>
  );
}
