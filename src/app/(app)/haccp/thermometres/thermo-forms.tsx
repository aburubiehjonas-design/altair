"use client";
import { useActionGardee } from "@/components/ui/action-gardee";
import { useActionState, useRef, useState } from "react";
import { CheckCircle2, CircleAlert, Thermometer, X } from "lucide-react";
import { Alert, Input, Label, Select } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import type { FormState } from "@/components/ui/action-form";
import { TemperatureInput, signedTemperature } from "@/components/haccp/temperature-input";
import { ICE_BATH_STEPS, THERMOMETER_KINDS, THERMO_ACTIONS, THERMO_TOLERANCE } from "@/lib/haccp/thermometers";
import { saveLastPreparer, useLastPreparer } from "../etiquettes/printer";
import {
  addThermometerAction,
  checkThermometerAction,
  restoreThermometerAction,
  retireThermometerAction,
  type ThermoCheckState,
} from "./actions";
import { confirmSubmit } from "@/components/ui/confirm-dialog";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { temperatureTapee } from "@/lib/haccp/offline-queue";
import { haccpWait, useEnvoiGarde } from "../offline-sync";
import { fermerFenetre, ouvrirFenetre, surAnnulation } from "@/lib/web/fermer-fenetre";

const idle: ThermoCheckState = { status: "idle", message: null };
export interface Preparer {
  id: string;
  name: string;
  today: boolean;
}

/** Écart à 0 °C hors tolérance, calculé sur l'appareil pour afficher tout de suite le choix de l'action (le serveur recalcule). */
function outOfRange(neg: boolean, digits: string): boolean | null {
  const v = temperatureTapee(signedTemperature(neg, digits));
  if (!digits.trim() || Number.isNaN(v)) return null;
  return Math.abs(v) > Number(THERMO_TOLERANCE);
}

/**
 * Bouton « Vérifier » d'un thermomètre : une fenêtre avec le geste (eau glacée), la valeur lue en grand, la personne,
 * et seulement si l'écart dépasse 1 °C, ce qui a été fait du thermomètre.
 */
export function CheckButton({
  thermometer,
  preparers,
  me,
  primary,
}: {
  thermometer: { id: string; name: string };
  preparers: Preparer[];
  me: string | null;
  primary: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          requestAnimationFrame(() => ouvrirFenetre(dialog.current));
        }}
        data-thermo-check={thermometer.name}
        className={cn(
          "inline-flex h-12 items-center justify-center gap-2 rounded-xl px-5 text-base font-semibold touch-manipulation",
          primary
            ? "bg-accent text-white shadow-sm hover:bg-accent-strong"
            : "border border-border bg-surface text-fg shadow-xs hover:bg-surface-2",
        )}
      >
        <Thermometer className="h-5 w-5" aria-hidden /> Vérifier
      </button>
      <dialog
        ref={dialog}
        onCancel={surAnnulation}
        aria-label={`Vérifier ${thermometer.name}`}
        onClose={() => setOpen(false)}
        className="m-auto w-[min(520px,calc(100vw-1rem))] rounded-3xl border border-border bg-surface p-0 text-fg shadow-float backdrop:bg-fg/30"
        onClick={(e) => {
          if (e.target === dialog.current) fermerFenetre(dialog.current);
        }}
      >
        {open && (
          <CheckSheet
            thermometer={thermometer}
            preparers={preparers}
            me={me}
            onClose={() => fermerFenetre(dialog.current)}
          />
        )}
      </dialog>
    </>
  );
}

function CheckSheet({
  thermometer,
  preparers,
  me,
  onClose,
}: {
  thermometer: { id: string; name: string };
  preparers: Preparer[];
  me: string | null;
  onClose: () => void;
}) {
  // C01-311 : Wi-Fi sans Internet, le bouton restait bloqué sur « … » plusieurs minutes.
  const [s, dispatch, pending] = useEnvoiGarde(
    sansCoupure(checkThermometerAction, { uneFois: true, attente: haccpWait }),
    idle,
  );
  const [neg, setNeg] = useState(false);
  const [digits, setDigits] = useState("");
  const lastPreparer = useLastPreparer(preparers);
  const [pickedPreparer, setPreparer] = useState<string | null>(null);
  const preparer = pickedPreparer ?? lastPreparer;
  const [all, setAll] = useState(false);
  const [action, setAction] = useState("");
  const bad = outOfRange(neg, digits);
  const listed = all ? preparers : preparers.filter((p) => p.today || p.name === preparer).slice(0, 12);
  const needPreparer = !me && !preparer;
  const envoyer = (f: FormData) => {
    if (preparer) saveLastPreparer(preparer);
    dispatch(f);
  };
  const onSubmit = useKeptSubmit(s, envoyer);

  if (s.status === "success")
    return (
      <div
        className="space-y-4 p-6 text-center"
        role="status"
        data-thermo-result={s.conform ? "conforme" : "non-conforme"}
      >
        {s.conform ? (
          <CheckCircle2 className="mx-auto h-14 w-14 text-success" aria-hidden />
        ) : (
          <CircleAlert className="mx-auto h-14 w-14 text-danger" aria-hidden />
        )}
        <p className="text-lg font-semibold">{s.message}</p>
        <button
          type="button"
          onClick={onClose}
          className="h-12 w-full rounded-2xl bg-accent text-base font-bold text-white"
        >
          Terminé
        </button>
      </div>
    );

  return (
    <form action={envoyer} onSubmit={onSubmit} data-thermo-sheet className="flex max-h-[calc(100dvh-2.5rem)] flex-col">
      <input type="hidden" name="thermometerId" value={thermometer.id} />
      <input type="hidden" name="measured" value={signedTemperature(neg, digits)} />
      <input type="hidden" name="performedBy" value={preparer} />
      <input type="hidden" name="action" value={bad ? action : ""} />
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-5 py-4 [@media(max-height:480px)]:py-2">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Vérification dans l&apos;eau glacée</p>
          <h2 className="wrap-anywhere text-xl font-bold leading-tight">{thermometer.name}</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full hover:bg-surface-2"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4">
        <ol className="space-y-1.5 rounded-2xl bg-sky-500/7 p-4 text-sm">
          {ICE_BATH_STEPS.map((t, i) => (
            <li key={i} className="flex gap-2">
              <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-sky-600 text-xs font-bold text-white">
                {i + 1}
              </span>
              {t}
            </li>
          ))}
        </ol>
        <div>
          <label htmlFor="thermo-value" className="mb-2 block text-sm font-semibold">
            Valeur lue
          </label>
          <div className="flex items-center gap-2">
            <TemperatureInput
              id="thermo-value"
              neg={neg}
              digits={digits}
              onChange={(n, d) => {
                setNeg(n);
                setDigits(d);
              }}
              ariaLabel="Valeur lue en °C"
              placeholder="0,0"
              required
              invalid={bad === true}
              buttonClassName="grid h-14 w-14 place-items-center rounded-xl border border-border bg-surface-2 text-xl font-bold"
              inputClassName="num h-14 w-32 rounded-xl border px-3 text-center text-2xl font-bold"
            />
            <span className="text-lg text-muted">°C</span>
            {bad === false && (
              <span className="ml-1 rounded-full bg-success/15 px-3 py-1 text-sm font-semibold text-success">
                Fiable
              </span>
            )}
            {bad === true && (
              <span className="ml-1 rounded-full bg-danger/15 px-3 py-1 text-sm font-semibold text-danger">
                Non fiable
              </span>
            )}
          </div>
        </div>
        {bad === true && (
          <div role="group" aria-label="Ce que vous avez fait du thermomètre" className="space-y-2">
            <p className="text-sm font-semibold text-danger">Non fiable. Qu&apos;avez-vous fait&nbsp;?</p>
            {THERMO_ACTIONS.map((a) => (
              <button
                key={a.code}
                type="button"
                onClick={() => setAction(a.code)}
                aria-pressed={action === a.code}
                className={cn(
                  "flex min-h-12 w-full items-center rounded-xl border px-4 text-left text-sm font-semibold touch-manipulation",
                  action === a.code ? "border-accent bg-accent-soft" : "border-border bg-surface hover:bg-surface-2",
                )}
              >
                {a.label}
              </button>
            ))}
            <Input
              name="comment"
              maxLength={300}
              placeholder="Précision (facultatif)"
              className="h-11"
              aria-label="Précision"
            />
          </div>
        )}
        <div>
          <p className="mb-2 text-sm font-semibold">Vérifié par</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Personne qui vérifie">
            {me && (
              <button
                type="button"
                onClick={() => setPreparer("")}
                aria-pressed={preparer === ""}
                className={cn(
                  "min-h-11 rounded-full border px-4 text-sm font-semibold",
                  preparer === "" ? "border-accent bg-accent-soft" : "border-border bg-surface hover:bg-surface-2",
                )}
              >
                {me}
              </button>
            )}
            {listed
              .filter((p) => p.name !== me)
              .map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPreparer(p.name)}
                  aria-pressed={preparer === p.name}
                  translate="no"
                  className={cn(
                    "min-h-11 rounded-full border px-4 text-sm font-semibold",
                    preparer === p.name
                      ? "border-accent bg-accent-soft"
                      : "border-border bg-surface hover:bg-surface-2",
                  )}
                >
                  {p.name}
                </button>
              ))}
            {!all && preparers.length > listed.length && (
              <button
                type="button"
                onClick={() => setAll(true)}
                className="min-h-11 rounded-full border border-dashed border-border px-4 text-sm text-muted hover:bg-surface-2"
              >
                Toute l&apos;équipe ({preparers.length})
              </button>
            )}
          </div>
        </div>
        {s.status === "error" && <Alert tone="danger" title={s.message ?? "Erreur"} />}
      </div>
      <div className="shrink-0 border-t border-border px-5 py-4 [@media(max-height:480px)]:py-2">
        <button
          type="submit"
          disabled={pending || bad === null || (bad && !action) || needPreparer}
          data-thermo-save
          className="inline-flex h-14 w-full items-center justify-center rounded-2xl bg-accent text-lg font-bold text-white shadow-sm touch-manipulation disabled:opacity-50"
        >
          {pending
            ? "…"
            : needPreparer
              ? "Votre prénom"
              : bad === null
                ? "Valeur lue"
                : bad && !action
                  ? "Qu'avez-vous fait ?"
                  : "Enregistrer"}
        </button>
      </div>
    </form>
  );
}

/** Ajout d'un thermomètre (responsable HACCP). */
export function AddThermometerForm({ establishmentId }: { establishmentId: string }) {
  const [s, a, p] = useActionState(sansCoupure(addThermometerAction, { uneFois: true }), {
    status: "idle",
    message: null,
  } as FormState);
  const submit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={submit} className="flex flex-wrap items-end gap-2" data-thermo-add>
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <div className="min-w-48 flex-1">
        <Label htmlFor="th-name">Nom</Label>
        <Input
          id="th-name"
          name="name"
          required
          minLength={2}
          maxLength={80}
          placeholder="Ex. Sonde cuisine 1"
          className="h-11"
        />
      </div>
      <div>
        <Label htmlFor="th-kind">Type</Label>
        <Select id="th-kind" name="kind" defaultValue="sonde" className="h-11">
          {THERMOMETER_KINDS.map((k) => (
            <option key={k.code} value={k.code}>
              {k.label}
            </option>
          ))}
        </Select>
      </div>
      <button
        type="submit"
        disabled={p}
        className="h-11 rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
      >
        {p ? "…" : "Ajouter"}
      </button>
      {s.message && (
        <p
          className={`w-full text-xs ${s.status === "success" ? "text-success" : "text-danger"}`}
          role={s.status === "error" ? "alert" : "status"}
        >
          {s.message}
        </p>
      )}
    </form>
  );
}

/** Remettre un thermomètre retiré par erreur (tour 159). */
export function RestoreButton({ id, name }: { id: string; name: string }) {
  const [s, a, p] = useActionGardee(restoreThermometerAction);
  return (
    <form action={a} className="shrink-0">
      <input type="hidden" name="id" value={id} />
      <button
        type="submit"
        disabled={p}
        aria-label={`Remettre ${name}`}
        className="inline-flex min-h-11 items-center text-sm font-semibold text-accent hover:underline disabled:opacity-50"
      >
        {p ? "…" : "Remettre"}
      </button>
      {s.status === "error" && (
        <span role="alert" className="ml-2 text-xs text-danger">
          {s.message}
        </span>
      )}
    </form>
  );
}

/** Retirer un thermomètre de la liste (cassé, perdu) : ses vérifications restent au registre. */
export function RetireButton({ id, name }: { id: string; name: string }) {
  const [s, a, p] = useActionGardee(retireThermometerAction);
  if (s.status === "success")
    return (
      <p role="status" className="text-xs text-success">
        {s.message}
      </p>
    );
  return (
    <form action={a} onSubmit={(e) => confirmSubmit(e, `Retirer « ${name} » de la liste ?`)}>
      <input type="hidden" name="id" value={id} />
      <button
        type="submit"
        disabled={p}
        className="text-xs text-muted underline-offset-2 hover:text-danger hover:underline"
      >
        Retirer
      </button>
      {s.status === "error" && (
        <span role="alert" className="ml-2 text-xs text-danger">
          {s.message}
        </span>
      )}
    </form>
  );
}
