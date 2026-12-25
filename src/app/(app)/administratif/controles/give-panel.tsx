"use client";
import { copyText } from "@/components/ui/copy-text";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { useActionState, useState } from "react";
import { CircleX, Download, Eye, History, IdCard, Printer, QrCode, Send } from "lucide-react";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, CardTitle, Input, Label } from "@/components/ui/primitives";
import { Img } from "@/components/ui/img";
import { cn } from "@/components/ui/cn";
import { showToast } from "@/components/ui/toast";
import { reseauJoignable } from "@/lib/web/reseau-joignable";
import { linkButton } from "../link-button";
import { giveDossierAction, revokeDossierAction, type GiveState } from "./actions";

const idle: GiveState = { status: "idle", message: null };

/** « Donner le dossier » : QR code, e-mail, ZIP, impression et coupure de l'accès. */
export function GivePanel({
  establishmentId,
  control,
  pieces,
  from,
  to,
  consent,
  durations,
  fileQuery,
  active,
}: {
  establishmentId: string;
  control: string;
  pieces: string[];
  from: string;
  to: string;
  consent: boolean;
  durations: { hours: number; label: string }[];
  /** Adresse du dossier (ZIP ou impression), sans le format. */
  fileQuery: string;
  /** Accès encore ouverts pour ce contrôle. */
  active: { id: string; text: string }[];
}) {
  const [s, action, pending] = useActionState(sansCoupure(giveDossierAction, { uneFois: true }), idle);
  const [hours, setHours] = useState(24);
  // L'accès vient d'être coupé : son QR code disparaît aussi de l'écran.
  const live = !!s.id && active.some((a) => a.id === s.id);
  return (
    <Card data-give>
      <CardTitle>Donner le dossier</CardTitle>
      <form action={action} className="space-y-3">
        <input type="hidden" name="establishmentId" value={establishmentId} />
        <input type="hidden" name="control" value={control} />
        <input type="hidden" name="pieces" value={pieces.join(",")} />
        <input type="hidden" name="from" value={from} />
        <input type="hidden" name="to" value={to} />
        <input type="hidden" name="hours" value={hours} />
        <input type="hidden" name="consent" value={consent ? "1" : "0"} />
        {live && s.qr && (
          <div className="flex flex-col items-center rounded-xl bg-surface-2 p-4 text-center" data-give-link>
            <Img src={s.qr} alt="QR code du dossier" className="h-52 w-52 rounded-lg bg-white p-1" />
            <p className="mt-3 text-sm font-semibold">Le contrôleur scanne ce QR code</p>
            <p className="text-sm text-muted">Valable jusqu&apos;au {s.until}</p>
            <div className="mt-3 flex w-full gap-2">
              <input
                readOnly
                value={s.link}
                aria-label="Lien à copier"
                className="h-11 min-w-0 flex-1 rounded-btn border border-border bg-surface px-2 font-mono text-xs"
                onFocus={(e) => e.currentTarget.select()}
              />
              <button
                type="button"
                className={linkButton("secondary", "shrink-0")}
                onClick={() => void copyText(s.link!, "Lien copié.")}
              >
                Copier
              </button>
            </div>
            <a
              href={s.link}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-accent underline"
            >
              <Eye className="h-4 w-4" aria-hidden />
              Voir ce que voit le contrôleur
            </a>
          </div>
        )}
        <fieldset>
          <legend className="mb-1.5 text-meta font-medium">Accès valable</legend>
          <div className="grid grid-cols-4 gap-2">
            {durations.map((d) => (
              <button
                key={d.hours}
                type="button"
                aria-pressed={hours === d.hours}
                onClick={() => setHours(d.hours)}
                className={cn(
                  "h-11 rounded-btn border text-sm font-medium",
                  hours === d.hours
                    ? "border-accent/40 bg-accent-soft font-semibold text-accent"
                    : "border-border bg-surface text-muted",
                )}
              >
                {d.label}
              </button>
            ))}
          </div>
        </fieldset>
        <button
          type="submit"
          name="intent"
          value="qr"
          disabled={pending}
          className={linkButton("primary", "h-12 w-full disabled:opacity-50")}
        >
          <QrCode className="h-4 w-4" aria-hidden />
          {pending ? "Préparation…" : live ? "Refaire un QR code" : "Afficher le QR code"}
        </button>
        <div>
          <Label htmlFor="give-mail">E-mail du contrôleur</Label>
          <Input
            id="give-mail"
            name="email"
            type="email"
            maxLength={200}
            autoComplete="off"
            placeholder="prenom.nom@exemple.gouv.fr"
            // Entrée prendrait le premier bouton du formulaire : un QR code se créait et l'e-mail ne partait pas.
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              e.currentTarget.form?.querySelector<HTMLButtonElement>('button[value="email"]')?.click();
            }}
          />
        </div>
        <button
          type="submit"
          name="intent"
          value="email"
          disabled={pending}
          className={linkButton("secondary", "w-full disabled:opacity-50")}
        >
          <Send className="h-4 w-4" aria-hidden />
          Envoyer le lien par e-mail
        </button>
        <div aria-live="polite">
          {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
        </div>
      </form>
      <div className="mt-3 grid gap-2 border-t border-border pt-3">
        <a
          href={`${fileQuery}&format=zip`}
          onClick={async (e) => {
            e.preventDefault();
            const href = e.currentTarget.href;
            if (await reseauJoignable()) window.location.assign(href);
            else showToast("Pas de connexion : rien n'a été téléchargé.", "erreur");
          }}
          className={linkButton()}
          data-give-zip
        >
          <Download className="h-4 w-4" aria-hidden />
          Télécharger (ZIP)
        </a>
        <a
          href={`${fileQuery}&format=imprimer`}
          target="_blank"
          rel="noopener"
          className={linkButton()}
          data-give-print
        >
          <Printer className="h-4 w-4" aria-hidden />
          Imprimer
        </a>
      </div>
      {active.length > 0 && (
        <ul className="mt-3 space-y-2 border-t border-border pt-3 text-sm" data-give-active>
          {active.map((a) => (
            <li key={a.id}>
              <p className="mb-1 text-xs text-muted">{a.text}</p>
              <ActionForm
                action={revokeDossierAction}
                hidden={{ establishmentId, id: a.id }}
                confirm="Couper cet accès ? Le lien et le QR code ne marcheront plus."
                pending="…"
                submit={
                  <>
                    <CircleX className="h-4 w-4" aria-hidden />
                    Couper l&apos;accès
                  </>
                }
                buttonClass={linkButton("secondary", "w-full hover:border-danger hover:text-danger")}
              />
            </li>
          ))}
        </ul>
      )}
      <ul className="mt-4 space-y-2 border-t border-border pt-3 text-sm text-muted">
        <li className="flex gap-2">
          <IdCard className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          Demandez sa carte professionnelle avant.
        </li>
        <li className="flex gap-2">
          <History className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          Chaque ouverture est notée, avec l&apos;heure.
        </li>
      </ul>
    </Card>
  );
}
