"use client";
import { useEffect, useRef, useState } from "react";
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
import { usePret } from "@/lib/react/use-pret";
import { readStored, writeStored } from "@/lib/react/use-stored";
import { checklistFromForm } from "@/lib/haccp/offline-actions";
import {
  TECHNICAL_FAILURE,
  haccpWait,
  garderAvecPhotos,
  isOffline,
  useEnvoiGarde,
  useOfflineSent,
} from "../offline-sync";
import {
  MESSAGE_COUPURE,
  avecDelai,
  estCoupureReseau,
  serveurEnPanne,
  sansCoupure,
  selonPanne,
  MESSAGE_MUET,
} from "@/lib/web/coupure-reseau";
import { formulaireRefuse } from "@/lib/web/poids-envoi";
import { isRedirect } from "@/lib/web/envoi-reussi";
import { type A, ChecklistPoint, Reprise } from "./fill-form-parts";

const idle: FormState = { status: "idle", message: null };
type Props = {
  templateId: string;
  items: string[];
  photoItems?: number[];
  establishmentId?: string;
  name?: string;
};

/** Lit sur l'appareil une liste interrompue (tour 11), puis affiche le formulaire. */
export function ChecklistFillForm(p: Props) {
  const ready = usePret();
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
      const keep = async (message: string): Promise<FormState> => {
        const a = checklistFromForm(fd, establishmentId, name, () => ref, new Date());
        // Photos impossibles à garder : la liste reste à l'écran avec elles, à renvoyer.
        if (!a || (await garderAvecPhotos(a, fd, true)) === "rien") return { status: "error", message };
        setOfflineMsg("Envoi impossible : liste gardée sur l'appareil, envoi au retour du réseau.");
        clear();
        return { status: "idle", message: null };
      };
      try {
        const r = await avecDelai(submitChecklistAction(prev, fd), haccpWait(fd));
        return r?.status === "error" && r.message === TECHNICAL_FAILURE ? keep(MESSAGE_MUET) : r;
      } catch (e) {
        if (isRedirect(e)) forget(); // liste enregistrée
        if (estCoupureReseau(e)) return keep(selonPanne(e, MESSAGE_COUPURE));
        if (serveurEnPanne(e)) return keep(MESSAGE_MUET);
        throw e;
      }
    }),
    idle,
  );
  const keptSubmit = useKeptSubmit(s, action);
  const [problem, setProblem] = useState<{ index: number; text: string } | null>(null);
  const [offlineMsg, setOfflineMsg] = useState<string | null>(null);
  useOfflineSent(() => setOfflineMsg(null));
  // H-12 : sans réseau, la liste est gardée sur l'appareil avec l'heure réelle et ses photos (tour 251), envoyée au retour
  // du réseau.
  const enGarde = useRef(false);
  const actionSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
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
    // Un ancien « Pas de réseau » cachait le refus de cet envoi : la liste semblait gardée alors qu'elle ne l'était pas (C12-278).
    setOfflineMsg(null);
    if (!isOffline()) return keptSubmit(e);
    e.preventDefault();
    if (enGarde.current) return;
    const refus = formulaireRefuse(form);
    if (refus) return setOfflineMsg(refus);
    // Audit ChatGPT OPS-04 (v0.563) : la photo de preuve oubliée se dit maintenant, pas au retour du réseau.
    const sansPreuve = photoItems.find((i) => i < items.length && answers[i] !== "na" && !photos[i]);
    if (sansPreuve !== undefined)
      return setOfflineMsg(`« ${items[sansPreuve]} » : photo de preuve obligatoire. Prenez-la, puis validez.`);
    const a = checklistFromForm(form, establishmentId, name, () => ref, new Date());
    if (!a) return;
    enGarde.current = true;
    const garde = await garderAvecPhotos(a, form, photoItems.length > 0);
    enGarde.current = false;
    if (garde === "rien") {
      setOfflineMsg("Pas de réseau et stockage indisponible : recommencez au retour du réseau.");
      return;
    }
    // Tour 3 : une photo facultative que l'appareil n'a pas pu garder se dit, et le formulaire repart à vide (sinon l'ancienne
    // photo partait avec la liste suivante).
    setOfflineMsg(
      garde === "sans-photos"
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
      onSubmit={(e) => void actionSubmit(e)}
      onInput={remember}
      onClick={remember}
      className="space-y-3"
    >
      {kept && <Reprise ref={reprise} kept={kept} onRestart={clear} />}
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
          <ChecklistPoint
            key={`${ref}:${i}`} // liste recommencée : les textes tapés repartent aussi à vide
            index={i}
            label={label}
            answer={answers[i] ?? null}
            onAnswer={(j, v) => setAnswers((a) => a.map((x, k) => (k === j ? v : x)))}
            photo={!!photos[i]}
            photoRequired={photoItems.includes(i)}
            onPhoto={(j, taken) => setPhotos((x) => x.map((v, k) => (k === j ? taken : v)))}
            note={kept?.notes[i]}
            problem={problem?.index === i ? problem.text : null}
          />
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
