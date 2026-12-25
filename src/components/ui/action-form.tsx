"use client";
import { ChampsLus } from "@/components/ui/champs-lus";
import { copyText } from "@/components/ui/copy-text";
import { useActionState, useEffect, useRef, type ReactNode } from "react";
import { Alert } from "./primitives";
import { cn } from "./cn";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { confirmSubmit, type ConfirmOptions } from "@/components/ui/confirm-dialog";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { inViewport, showToast } from "@/components/ui/toast";

export type FormState = {
  status: "idle" | "success" | "error";
  message: string | null;
  link?: string | null;
  linkLabel?: string | null;
};
export const IDLE: FormState = { status: "idle", message: null };

/** Réponse d'un formulaire qui n'est plus à l'écran : le même message, en bas. */
const tell = (r: FormState) => showToast(r.message ?? "", r.status === "error" ? "erreur" : "ok");

/** Formulaire branché sur une action serveur : message de retour accessible, bouton désactivé pendant l'envoi, remise à zéro après succès si demandé. */
export function ActionForm({
  action,
  children,
  submit,
  quoi,
  pending = "Enregistrement…",
  reset,
  className,
  buttonClass,
  hidden,
  confirm,
  uneFois,
  lus,
}: {
  action: (s: FormState, f: FormData) => Promise<FormState>;
  children?: ReactNode;
  /** `null` : lecture seule, les champs restent visibles mais rien ne s'envoie. */
  submit: ReactNode;
  /** Dans une liste : ce que le bouton concerne, dit au lecteur d'écran après l'intitulé visible (« Supprimer : Frigo 2 »). */
  quoi?: string;
  pending?: string;
  reset?: boolean;
  className?: string;
  buttonClass?: string;
  hidden?: Record<string, string>;
  confirm?: string | ConfirmOptions;
  /** Création ou envoi : un renvoi après coupure ou un double toucher n'exécute l'action qu'une fois (`uneSeuleFois`). */
  uneFois?: boolean;
  /** Fiche existante : ce que les cases affichaient à l'ouverture (`champsInchanges` côté serveur). */
  lus?: Record<string, string>;
}) {
  // Accusé de réception pas encore affiché : si le formulaire disparaît avec sa ligne (« Annuler » une demande), le message
  // partait avec lui et la personne ne savait pas si son geste avait compté.
  // Un refus aussi (« déjà signé », « déjà retirée ») : la ligne périmée s'effaçait sans un mot.
  // La page peut se mettre à jour juste avant ou juste après la réponse : les deux ordres sont couverts.
  const unseen = useRef<FormState | null>(null);
  const gone = useRef(false);
  const [s, a, p] = useActionState(async (prev: FormState, f: FormData) => {
    const r = await sansCoupure(action, { uneFois })(prev, f);
    const said = r?.message ? r : null;
    if (said && gone.current) tell(said);
    else unseen.current = said;
    return r;
  }, IDLE);
  const aSubmit = useKeptSubmit(s, a);
  const ref = useRef<HTMLFormElement>(null);
  const live = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (reset && s.status === "success") ref.current?.reset();
  }, [s, reset]);
  useEffect(() => {
    unseen.current = null;
  }, [s]);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      if (unseen.current) tell(unseen.current);
      unseen.current = null;
    };
  }, []);
  // Message hors de l'écran (formulaire en bas de page) : le même accusé de réception en bas de l'écran (UX-22).
  useEffect(() => {
    if (s.status === "success" && s.message && !inViewport(live.current)) showToast(s.message);
  }, [s]);
  return (
    <form
      ref={ref}
      action={a}
      onSubmit={(e) => (confirm ? confirmSubmit(e, confirm, aSubmit) : aSubmit(e))}
      // Un écart demandé (`space-y-0`) remplace celui par défaut : avec les deux classes, c'est `space-y-3` qui gagnait.
      className={cn(!/(^|\s)space-y-/.test(className ?? "") && "space-y-3", className)}
    >
      {hidden && Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {lus && <ChampsLus valeurs={lus} reponse={s} />}
      {children}
      {submit !== null && (
        <button
          type="submit"
          disabled={p}
          aria-label={quoi && !p ? `${submit} : ${quoi}` : undefined}
          className={
            buttonClass ??
            "inline-flex min-h-10 pointer-coarse:min-h-12 py-1 items-center justify-center rounded-btn bg-accent shadow-accent px-4 text-sm font-semibold text-white hover:bg-accent-strong disabled:opacity-50"
          }
        >
          {p ? pending : submit}
        </button>
      )}
      <div aria-live="polite" ref={live}>
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
        {s.link && <CopyLink url={s.link} label={s.linkLabel ?? undefined} />}
      </div>
    </form>
  );
}

function CopyLink({
  url,
  label = "Lien à transmettre au salarié (valable 7 jours, une seule utilisation) :",
}: {
  url: string;
  label?: string;
}) {
  return (
    <div className="mt-2 rounded-lg border border-accent/40 bg-accent-soft p-3 text-xs">
      <p className="mb-1 font-medium text-fg">{label}</p>
      <div className="flex gap-2">
        <input
          readOnly
          value={url}
          aria-label="Lien à copier"
          className="h-8 min-w-0 flex-1 rounded-md border border-border bg-surface px-2 font-mono text-xs"
          onFocus={(e) => e.currentTarget.select()}
        />
        <button
          type="button"
          className="h-8 rounded-md border border-border px-2 hover:border-accent"
          onClick={() => void copyText(url, "Lien copié.")}
        >
          Copier
        </button>
      </div>
    </div>
  );
}
