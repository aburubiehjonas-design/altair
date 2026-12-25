"use client";
import { LABEL_PHOTO, shrinkInputPhoto } from "@/lib/web/shrink-photo";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Camera } from "lucide-react";
import { submitChecklistAction } from "../actions";
import { Alert } from "@/components/ui/primitives";
import type { FormState } from "@/components/ui/action-form";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { correctiveTextProblem } from "@/lib/haccp/corrective-text";
import {
  checklistDraftFromForm,
  checklistDraftKey,
  readChecklistDraft,
  type ChecklistDraft,
} from "@/lib/haccp/checklist-draft";
import { readStored, writeStored } from "@/lib/react/use-stored";
import { heureParis } from "@/lib/format/heure-paris";
import { pluriel } from "@/lib/format/pluriel";
import { checklistFromForm } from "@/lib/haccp/offline-actions";
import { TECHNICAL_FAILURE, haccpWait, isOffline, keepOffline, useEnvoiGarde, useOfflineSent } from "../offline-sync";
import { MESSAGE_COUPURE, avecDelai, estCoupureReseau, sansCoupure } from "@/lib/web/coupure-reseau";
import { isRedirect } from "@/lib/web/envoi-reussi";

const idle: FormState = { status: "idle", message: null };
type A = "oui" | "non" | "na";
const OPTIONS: { v: A; label: string; on: string }[] = [
  { v: "oui", label: "Oui", on: "border-success bg-success text-white" },
  { v: "non", label: "Non", on: "border-danger bg-danger text-white" },
  { v: "na", label: "Non évalué", on: "border-border-strong bg-surface-3 text-fg" },
];

type Props = {
  templateId: string;
  items: string[];
  photoItems?: number[];
  establishmentId?: string;
  name?: string;
};
const never = () => () => {};

/** Lit sur l'appareil une liste interrompue (tour 11), puis affiche le formulaire. */
export function ChecklistFillForm(p: Props) {
  const ready = useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
  // Liste modifiée par le responsable pendant la saisie : l'écran repart du brouillon, où chaque réponse suit son point. Sans
  // cela, un point ajouté en tête décalait toutes les réponses déjà cochées (tour 24).
  // Champs actifs une fois la page prête, comme à la réception : un texte tapé avant était effacé (tour 40).
  return (
    <fieldset disabled={!ready} className="contents">
      <FillForm key={JSON.stringify([ready, p.items])} {...p} ready={ready} />
    </fieldset>
  );
}

/** Remplissage d'une liste de contrôle au doigt : trois gros boutons par point, commentaire obligatoire sur « Non ». */
function FillForm({
  templateId,
  items,
  photoItems = [],
  establishmentId = "",
  name = "Liste de contrôle",
  ready,
}: Props & { ready: boolean }) {
  const draftKey = checklistDraftKey(establishmentId, templateId);
  const [kept, setKept] = useState<ChecklistDraft | null>(() =>
    ready ? readChecklistDraft(readStored(draftKey), Date.now(), items) : null,
  );
  // La personne vient souvent de toucher « Valider », tout en bas : l'écran remonte au message.
  const reprise = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (kept?.modifiee) reprise.current?.scrollIntoView({ block: "center" });
  }, [kept]);
  const form = useRef<HTMLFormElement>(null);
  const startedAt = useRef<number | null>(null);
  const saving = useRef<number | undefined>(undefined);
  const forget = () => {
    window.clearTimeout(saving.current);
    startedAt.current = null;
    writeStored(draftKey, null);
  };
  const remember = () => {
    window.clearTimeout(saving.current);
    // Après l'affichage : les champs cachés portent alors la réponse touchée.
    saving.current = window.setTimeout(() => {
      if (!form.current) return;
      startedAt.current ??= kept?.at ?? Date.now();
      const raw = checklistDraftFromForm(new FormData(form.current), items, startedAt.current);
      if (raw !== null || readStored(draftKey) !== null) writeStored(draftKey, raw);
    }, 200);
  };
  /** Liste gardée sans réseau, ou recommencée : tout repart à vide, commentaire et photos compris. */
  const clear = () => {
    forget();
    setKept(null);
    form.current?.reset();
    setAnswers(items.map(() => null));
    setPhotos(items.map(() => false));
    setRef(crypto.randomUUID());
  };
  // v0.896 : Wi-Fi sans Internet ou serveur injoignable, la liste est gardée sur l'appareil comme en mode avion. Le même
  // identifiant sert à l'envoi et à la copie gardée : jamais comptée deux fois.
  const [ref, setRef] = useState(() => kept?.ref ?? crypto.randomUUID());
  const [s, action, pending] = useEnvoiGarde(
    // eslint-disable-next-line react-hooks/refs -- fonction exécutée à l'envoi, jamais pendant l'affichage
    sansCoupure(async (prev: FormState, fd: FormData): Promise<FormState> => {
      const hasPhoto = [...fd.values()].some((v) => typeof v !== "string" && v.size > 0);
      const keep = (): FormState => {
        // Une photo n'est pas gardée sur l'appareil : la liste reste à l'écran avec ses photos, à renvoyer.
        if (hasPhoto || photoItems.length) return { status: "error", message: MESSAGE_COUPURE };
        const a = checklistFromForm(fd, establishmentId, name, () => ref, new Date());
        if (!a || !keepOffline(a)) return { status: "error", message: MESSAGE_COUPURE };
        setOfflineMsg("Envoi impossible : liste gardée sur l'appareil, envoi au retour du réseau.");
        clear();
        return { status: "idle", message: null };
      };
      try {
        const r = await avecDelai(submitChecklistAction(prev, fd), haccpWait(fd));
        return r?.status === "error" && r.message === TECHNICAL_FAILURE ? keep() : r;
      } catch (e) {
        if (isRedirect(e)) forget(); // liste enregistrée
        if (estCoupureReseau(e)) return keep();
        throw e;
      }
    }),
    idle,
  );
  const keptSubmit = useKeptSubmit(s, action);
  const [problem, setProblem] = useState<{ index: number; text: string } | null>(null);
  const [offlineMsg, setOfflineMsg] = useState<string | null>(null);
  useOfflineSent(() => setOfflineMsg(null));
  // H-12 : sans réseau, la liste est gardée sur l'appareil avec l'heure réelle (sans les photos), envoyée au retour du réseau.
  const actionSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    // C01-013 : « ok » ne dit pas ce qui a été fait. Vérifié ici aussi pour une liste gardée sans réseau.
    const form = new FormData(e.currentTarget);
    const vague = answers.findIndex((a, i) => a === "non" && correctiveTextProblem(String(form.get(`c:${i}`) ?? "")));
    if (vague >= 0) {
      e.preventDefault();
      setProblem({ index: vague, text: correctiveTextProblem(String(form.get(`c:${vague}`) ?? ""))! });
      e.currentTarget.querySelector<HTMLInputElement>(`[name="c:${vague}"]`)?.focus();
      return;
    }
    setProblem(null);
    if (!isOffline()) return keptSubmit(e);
    e.preventDefault();
    // Audit ChatGPT OPS-04 (v0.563) : une photo de preuve obligatoire ne peut pas attendre le réseau (les photos ne sont
    // pas gardées sur l'appareil) ; la liste n'est pas mise en file, pour ne pas être refusée plus tard.
    if (photoItems.length) {
      setOfflineMsg(
        "Pas de réseau : cette liste demande une photo de preuve, elle ne peut pas être gardée. Remplissez-la au retour du réseau.",
      );
      return;
    }
    const a = checklistFromForm(new FormData(e.currentTarget), establishmentId, name, () => ref, new Date());
    if (!a) return;
    if (!keepOffline(a)) {
      setOfflineMsg("Pas de réseau et stockage indisponible : recommencez au retour du réseau.");
      return;
    }
    // Tour 3 : une photo facultative choisie n'est pas gardée ; on le dit, et le formulaire repart à vide (sinon l'ancienne
    // photo partait avec la liste suivante).
    setOfflineMsg(
      photos.some(Boolean)
        ? "Pas de réseau : liste gardée sur l'appareil sans les photos, envoi au retour du réseau."
        : "Pas de réseau : liste gardée sur l'appareil, envoi au retour du réseau.",
    );
    clear();
  };
  const [answers, setAnswers] = useState<(A | null)[]>(() =>
    items.map((_, i) => (kept?.answers[i] || null) as A | null),
  );
  const [photos, setPhotos] = useState<boolean[]>(items.map(() => false));
  const done = answers.filter(Boolean).length;
  return (
    <form
      data-brouillon
      ref={form}
      action={action}
      onSubmit={actionSubmit}
      onInput={remember}
      onClick={remember}
      className="space-y-3"
    >
      {kept && (
        <div
          ref={reprise}
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-accent-soft px-4 py-3 text-sm text-fg"
          role="status"
          data-checklist-reprise
        >
          <p className="min-w-0 flex-1 basis-56">
            {kept.modifiee && "Cette liste vient d'être modifiée : répondez aux points sans réponse. "}
            Liste commencée à {heureParis(kept.at)} :{" "}
            {pluriel(
              kept.answers.filter(Boolean).length,
              "réponse reprise, pas encore enregistrée",
              "réponses reprises, pas encore enregistrées",
            )}
            . Les photos sont à reprendre.
          </p>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              clear();
            }}
            className="inline-flex min-h-11 items-center rounded-btn border border-border bg-surface px-4 font-semibold shadow-xs"
          >
            Recommencer à vide
          </button>
        </div>
      )}
      <input type="hidden" name="templateId" value={templateId} />
      <input type="hidden" name="clientRef" value={ref} />
      <input type="hidden" name="count" value={items.length} />
      <button
        type="button"
        onClick={() => setAnswers((a) => a.map((x) => x ?? "oui"))}
        className="h-11 w-full rounded-xl border border-border text-sm text-muted hover:text-fg bg-surface shadow-xs font-semibold hover:border-border-strong hover:bg-surface-2"
      >
        Tout le reste en «&nbsp;Oui&nbsp;»
      </button>
      <ol className="space-y-3">
        {items.map((label, i) => (
          <li
            key={i}
            className={`rounded-2xl border bg-surface p-4 shadow-xs ${answers[i] === "non" ? "border-danger" : "border-border"}`}
          >
            <p className="mb-3 font-medium text-fg">
              <span className="mr-2 text-muted">{i + 1}.</span>
              {label}
            </p>
            <input type="hidden" name={`r:${i}`} value={answers[i] ?? ""} />
            <input type="hidden" name="label" value={label} />
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={label}>
              {OPTIONS.map((o) => (
                <button
                  key={o.v}
                  type="button"
                  role="radio"
                  aria-checked={answers[i] === o.v}
                  onClick={() => setAnswers((a) => a.map((x, j) => (j === i ? o.v : x)))}
                  className={`h-12 rounded-btn border text-sm font-medium touch-manipulation ${answers[i] === o.v ? o.on : "border-border"}`}
                >
                  {o.label}
                </button>
              ))}
            </div>
            <label
              className={`relative mt-3 flex min-h-12 cursor-pointer items-center gap-2 rounded-xl border border-dashed px-3 text-sm touch-manipulation focus-within:ring-2 focus-within:ring-accent ${photos[i] ? "border-success bg-success/8 text-fg" : photoItems.includes(i) ? "border-accent text-fg" : "border-border text-muted"}`}
            >
              <Camera className="h-5 w-5 shrink-0" aria-hidden />
              <span className="flex-1" data-photo-point={i}>
                {photos[i]
                  ? "Photo prise : toucher pour la refaire"
                  : photoItems.includes(i)
                    ? "Photo de preuve (obligatoire)"
                    : "Ajouter une photo (facultatif)"}
              </span>
              <input
                type="file"
                name={`p:${i}`}
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                aria-label={`Photo : ${label}`}
                // Tour 3 : « Choisir le fichier, aucun fichier… » du navigateur débordait sur le texte ; tout le cadre se touche.
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                onChange={(e) => {
                  const taken = Boolean(e.currentTarget.files?.length);
                  setPhotos((x) => x.map((v, k) => (k === i ? taken : v)));
                  void shrinkInputPhoto(e.currentTarget, LABEL_PHOTO);
                }}
              />
            </label>
            {answers[i] === "non" && (
              <>
                <input
                  name={`c:${i}`}
                  defaultValue={kept?.notes[i]}
                  required
                  maxLength={300}
                  aria-label={`Ce qui a été fait : ${label}`}
                  aria-invalid={problem?.index === i || undefined}
                  aria-describedby={`aide-${i}`}
                  placeholder="Ce qui a été fait (obligatoire)"
                  className="mt-3 h-12 w-full rounded-xl border border-danger px-3 text-sm text-fg"
                />
                <p
                  id={`aide-${i}`}
                  role={problem?.index === i ? "alert" : undefined}
                  className={`mt-1.5 text-xs ${problem?.index === i ? "font-medium text-danger" : "text-muted"}`}
                >
                  {problem?.index === i ? problem.text : "Un écart sera ouvert et suivi par un responsable."}
                </p>
              </>
            )}
          </li>
        ))}
      </ol>
      <input
        name="comment"
        defaultValue={kept?.comment}
        maxLength={1000}
        placeholder="Commentaire général (facultatif)"
        aria-label="Commentaire général"
        className="h-12 w-full rounded-xl border border-border px-3 text-sm text-fg"
      />
      {/* AP2-06 (v0.741) : message sur fond plein, le texte des cartes ne passe plus au travers. */}
      <div className="sticky [@media(max-height:520px)]:static bottom-[calc(var(--tabbar-h)+0.5rem)] z-10 space-y-2 lg:bottom-[calc(var(--tabbar-h)+1rem)]">
        <div aria-live="polite" className="rounded-tile bg-surface empty:hidden">
          {offlineMsg ? (
            <Alert tone="warning" title={offlineMsg} />
          ) : (
            s.message && <Alert tone="danger" title={s.message} />
          )}
        </div>
        <button
          type="submit"
          disabled={pending || done < items.length}
          className="h-14 w-full rounded-xl bg-accent text-base font-semibold text-white shadow-accent hover:bg-accent-strong disabled:border disabled:border-border disabled:bg-surface-2 disabled:text-muted disabled:shadow-none"
        >
          {pending
            ? "Enregistrement…"
            : done < items.length
              ? `${done}/${items.length} points remplis`
              : "Valider la liste de contrôle"}
        </button>
      </div>
    </form>
  );
}
