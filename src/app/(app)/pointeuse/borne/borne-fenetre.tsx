"use client";
/** La fenêtre du pointage : détail du shift, photo puis signature. */

import { DialogKeyboard } from "@/components/ui/dialog-keyboard";
import { useState } from "react";
import { Clock3, Coffee, UtensilsCrossed, X } from "lucide-react";
import { SignaturePad } from "@/components/ui/signature-pad";
import { CLOCK_KIND_LABEL, longBreakSince, type ClockKind } from "@/lib/team/clock";
import { KIOSK_STATUS_LABEL } from "@/lib/team/emargement";
import { type Flow, type PhotoMode, STATUS_CLASS, fmtTime, plannedText, plannedBreak } from "./borne-commun";
import { type PointageBorne } from "./borne-pointage";
import { PhotoStep } from "./borne-photo";

function Detail({
  flow,
  now,
  busy,
  onMeal,
  onChoose,
}: {
  flow: Flow;
  now: Date | null;
  busy: boolean;
  onMeal: (v: boolean) => void;
  onChoose: (k: ClockKind) => void;
}) {
  const c = flow.card;
  const pt = plannedText(c);
  const longBreak =
    now && c.breakSince && !c.eve ? longBreakSince({ kind: "break_start", at: new Date(c.breakSince) }, now) : null;
  const row = "flex items-start gap-3 py-3";
  return (
    <div>
      <div className="mb-3 flex items-center gap-3 rounded-2xl bg-surface-2 p-3">
        <span
          className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-accent-soft text-lg font-bold text-accent"
          aria-hidden
        >
          {c.initials}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-lg font-semibold [overflow-wrap:anywhere]">{c.name}</p>
          <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_CLASS[c.status]}`}>
            {KIOSK_STATUS_LABEL[c.status]}
          </span>
        </div>
        <p className="num font-display text-3xl font-bold tabular-nums">{now ? fmtTime(now) : ""}</p>
      </div>
      <div className="divide-y divide-border rounded-2xl border border-border px-4">
        <div className={row}>
          <Clock3 className="mt-0.5 h-5 w-5 shrink-0 text-muted" aria-hidden />
          <div>
            <p className="text-xs text-muted">Horaire</p>
            <p className="font-medium">{pt ? `Planifié : ${pt}` : "Pas de shift prévu aujourd'hui"}</p>
            {(c.clocked.in || c.clocked.out) && (
              <p className="text-sm text-muted">
                {c.eve ? "Dernier service" : "Émargé"} : {c.clocked.in ?? "?"} - {c.clocked.out ?? ""}
              </p>
            )}
          </div>
        </div>
        <div className={row}>
          <UtensilsCrossed className="mt-0.5 h-5 w-5 shrink-0 text-muted" aria-hidden />
          <div className="flex-1">
            <p className="text-xs text-muted">Repas</p>
            <p className="font-medium">Avantage en nature{c.mealTaken ? " (pris)" : ""}</p>
            {c.next.includes("out") && (
              <label className="mt-2 flex items-center gap-3 rounded-xl border border-border p-3 text-sm touch-manipulation">
                <input
                  type="checkbox"
                  checked={flow.mealTaken}
                  onChange={(e) => onMeal(e.target.checked)}
                  className="h-6 w-6 accent-[var(--accent)]"
                />
                J&apos;ai pris mon repas sur place
              </label>
            )}
          </div>
        </div>
        <div className={row}>
          <Coffee className="mt-0.5 h-5 w-5 shrink-0 text-muted" aria-hidden />
          <div>
            <p className="text-xs text-muted">Pauses</p>
            <p className="font-medium">
              {plannedBreak(c) ? `Planifié : ${plannedBreak(c)} min` : "Pas de pause prévue"}
            </p>
            {c.clocked.breakMinutes !== null && (
              <p className="text-sm text-muted">Émargé : {c.clocked.breakMinutes} min</p>
            )}
          </div>
        </div>
      </div>
      {
        <div className="mt-4 grid gap-3">
          {c.eve && (
            <p className="text-base" data-kiosk-eve-out>
              Votre dernier départ n&apos;est pas pointé. Vous commencez un nouveau service ? Touchez « Commencer mon
              shift », puis dites l&apos;heure oubliée à votre responsable.
            </p>
          )}
          {c.forgottenIn && !c.eve && (
            <p className="text-base" data-kiosk-forgotten-in>
              Votre service commençait à {c.forgottenIn.replace(":", " h ")}. Vous avez travaillé sans pointer votre
              arrivée ? Dites l&apos;heure à votre responsable.
            </p>
          )}
          {c.overdue && (
            <p className="text-base" data-kiosk-overdue-out>
              Votre service finissait à {c.overdue.end.replace(":", " h ")} et votre départ n&apos;est pas pointé.{" "}
              {c.overdue.restart
                ? `Vous commencez celui de ${c.overdue.restart.replace(":", " h ")} ? Touchez « Commencer mon shift », puis dites l'heure oubliée à votre responsable.`
                : "Vous étiez déjà parti ? Dites l'heure à votre responsable au lieu de terminer maintenant."}
            </p>
          )}
          {longBreak && !c.overdue && (
            <p className="text-base" data-kiosk-long-break>
              En pause depuis {longBreak.replace(":", " h ")}. Vous avez déjà repris le travail ? Dites l&apos;heure à
              votre responsable, sinon ce temps compte en pause.
            </p>
          )}
          {c.next.includes("in") && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onChoose("in")}
              // Service de nuit encore ouvert : « Terminer » garde sa place, l'arrivée vient après.
              className={`h-16 rounded-2xl bg-success text-lg font-semibold text-white touch-manipulation disabled:opacity-60 ${c.eve || c.overdue?.restart ? "order-last" : ""}`}
            >
              Commencer mon shift
            </button>
          )}
          {c.next.includes("break_start") && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onChoose("break_start")}
              className="h-14 rounded-2xl border border-border bg-surface-2 text-base font-semibold text-fg touch-manipulation disabled:opacity-60"
            >
              Commencer ma pause
            </button>
          )}
          {c.next.includes("break_end") && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onChoose("break_end")}
              className="h-14 rounded-2xl bg-accent text-base font-semibold text-white touch-manipulation disabled:opacity-60"
            >
              Reprendre après la pause
            </button>
          )}
          {c.next.includes("out") && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onChoose("out")}
              className="h-16 rounded-2xl bg-danger text-lg font-semibold text-white touch-manipulation disabled:opacity-60"
            >
              Terminer mon shift
            </button>
          )}
        </div>
      }
    </div>
  );
}

function SignatureStep({
  name,
  action,
  busy,
  onDone,
}: {
  name: string;
  /** Ce qui sera enregistré (« Départ à 23 h 10 ») : on voit ce que l'on signe. */
  action: string;
  busy: boolean;
  onDone: (pngBase64: string) => void;
}) {
  const [value, setValue] = useState("");
  const png = value.startsWith("data:image/png;base64,") ? value.slice("data:image/png;base64,".length) : "";
  return (
    <div>
      <p className="text-center text-lg font-semibold [overflow-wrap:anywhere]">{name}</p>
      <p className="mb-2 text-center text-base text-muted" data-kiosk-action>
        {action}
      </p>
      <SignaturePad name="signature" label="Signez dans le cadre" onChange={setValue} canvasClassName="h-56" />
      <button
        type="button"
        disabled={!png || busy}
        onClick={() => onDone(png)}
        className="mt-4 h-14 w-full rounded-2xl bg-accent text-lg font-semibold text-white shadow-accent disabled:opacity-40 touch-manipulation"
      >
        {busy ? "Enregistrement…" : "Signer"}
      </button>
    </div>
  );
}

/** Quelques secondes à l'écran, puis s'efface. */
export function ResultatPointage({ p }: { p: PointageBorne }) {
  const { result } = p;
  return (
    <>
      {result && (
        <div
          data-kiosk-result={result.tone}
          role={result.tone === "error" ? "alert" : "status"}
          className={`fixed inset-x-4 top-[calc(var(--encoche-haut,env(safe-area-inset-top))+1rem)] z-[60] mx-auto max-w-2xl rounded-2xl p-5 text-center text-lg font-semibold shadow-card ${result.tone === "ok" ? "bg-success text-white" : result.tone === "offline" ? "bg-warning text-white" : "bg-danger text-white"}`}
        >
          {result.text}
        </div>
      )}
    </>
  );
}

/** Refermée seule après une minute sans geste. */
export function FenetrePointage({ p, now, photoMode }: { p: PointageBorne; now: Date | null; photoMode: PhotoMode }) {
  const { flow, setFlow, busy, choose, submit, close } = p;
  return (
    <>
      {flow && (
        <div
          className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-coal/45 p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="kiosk-dialog-title"
        >
          <DialogKeyboard />
          <div className="max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-3xl bg-surface p-5 shadow-card">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 id="kiosk-dialog-title" className="font-display text-2xl font-bold tracking-[-0.02em]">
                {flow.step === "detail"
                  ? "Détails du shift"
                  : flow.step === "photo"
                    ? "Contrôle de photo"
                    : "Signature"}
              </h2>
              <button
                type="button"
                onClick={close}
                disabled={flow.step === "signature" && busy === flow.id}
                aria-label="Fermer"
                className="grid h-11 w-11 place-items-center rounded-full hover:bg-surface-2 disabled:opacity-40"
              >
                <X className="h-6 w-6" aria-hidden />
              </button>
            </div>
            {flow.step === "detail" && (
              <Detail
                flow={flow}
                now={now}
                busy={busy === flow.id}
                onMeal={(v) => setFlow({ ...flow, mealTaken: v })}
                onChoose={choose}
              />
            )}
            {flow.step === "photo" && (
              <PhotoStep
                required={photoMode === "toujours"}
                onDone={(img) => setFlow({ ...flow, photo: img, step: "signature" })}
                onSkip={() => setFlow({ ...flow, photo: null, step: "signature" })}
              />
            )}
            {flow.step === "signature" && (
              <SignatureStep
                name={flow.card.name}
                action={
                  flow.kind
                    ? `${CLOCK_KIND_LABEL[flow.kind]}${now ? ` à ${fmtTime(now).replace(":", " h ")}` : ""}`
                    : ""
                }
                busy={busy === flow.id}
                onDone={(img) => void submit(img)}
              />
            )}
          </div>
        </div>
      )}
    </>
  );
}
