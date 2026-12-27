"use client";
import { useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { submitRoundAction } from "./actions";
import { HACCP_WAIT_MS } from "./offline-sync";
import { avecDelai } from "@/lib/web/coupure-reseau";
import { CORRECTIVE_ACTIONS } from "@/lib/haccp/corrective-text";
import { batchFromForm } from "@/lib/haccp/offline-queue";
import { commentAlone, roundRefusal } from "@/lib/haccp/round-check";
import { ResumeNote, RoundBar, ZoneFilter, zonesOf } from "./round-parts";
import { RoundRowCard, type RoundRow } from "./round-row";
import { useOfflineRounds } from "./use-offline-rounds";
import { useRoundDraft } from "./use-round-draft";

export type { RoundRow };

/** Tournée des températures sur téléphone : un champ par équipement, signe − affiché d'office dans le champ pour le froid négatif (bouton ± pour l'inverser), action corrective demandée si hors plage. */
export function RoundForm(props: Props) {
  // Autre restaurant ouvert par un lien (alerte, relevé refusé) : zone, message et tournée gardée ne sont plus ceux du précédent (C12-266).
  return <Round key={props.establishmentId} {...props} />;
}

type Props = { establishmentId: string; rows: RoundRow[]; canManage?: boolean };

function Round({ establishmentId, rows, canManage = false }: Props) {
  const [s, setS] = useState<{
    status: "idle" | "success" | "error";
    message: string | null;
    /** Équipement à corriger : le motif s'écrit aussi sur sa carte. */
    fautif?: string;
  }>({
    status: "idle",
    message: null,
  });
  const [pending, setPending] = useState(false);
  const offline = useOfflineRounds(establishmentId);
  const { ready, kept, round, remember, newRound } = useRoundDraft(establishmentId, rows);
  // Chaque relevé reçoit son identifiant sur l'appareil avant l'envoi. Sans réseau, ou si l'envoi échoue (Wi-Fi sans Internet,
  // serveur injoignable), la tournée est gardée sur l'appareil avec l'heure réelle du relevé et repart toute seule ensuite :
  // aucune saisie n'est perdue, aucune n'est comptée deux fois. Une erreur de saisie laisse le formulaire tel quel.
  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.reportValidity() || pending) return;
    // Le message d'un envoi précédent cachait le motif d'un nouveau refus (C12-265).
    offline.clearNotice();
    const data = new FormData(form);
    const batch = batchFromForm(data, () => crypto.randomUUID(), new Date());
    if (!batch) {
      setS({ status: "error", message: "Saisissez au moins une température." });
      return;
    }
    const refusal = roundRefusal(batch.entries, rows) ?? commentAlone(data, rows);
    if (refusal) {
      // Affiché avant le défilement : la carte peut être masquée par le filtre de zone (C01-369).
      flushSync(() => setS({ status: "error", message: refusal.message, fautif: refusal.equipmentId }));
      const field = form.querySelector<HTMLElement>(`[name="${refusal.field}:${refusal.equipmentId}"]`);
      field?.closest("li")?.scrollIntoView({ block: "center" });
      if (refusal.field === "a") field?.focus({ preventScroll: true });
      return;
    }
    const keepIt = () => {
      if (offline.keep(batch)) {
        setS({ status: "idle", message: null });
        newRound();
      }
    };
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      keepIt();
      return;
    }
    setPending(true);
    try {
      // Chaque relevé porte son identifiant d'appareil : un envoi parti malgré le délai n'est jamais compté deux fois.
      const r = await avecDelai(
        submitRoundAction({ establishmentId: batch.establishmentId, readAt: batch.readAt, entries: batch.entries }),
        HACCP_WAIT_MS,
      );
      if (r.ok) {
        setS({ status: "success", message: r.message });
        newRound();
      } else if (r.retry) keepIt();
      else setS({ status: "error", message: r.message });
    } catch {
      keepIt();
    } finally {
      setPending(false);
    }
  }
  // Filtre par zone (emplacement de l'équipement) : les lignes masquées gardent leur saisie et partent avec le formulaire.
  const zones = zonesOf(rows);
  const [zone, setZone] = useState<string | null>(null);
  const visible = (r: RoundRow) => zone === null || (zone === "" ? !r.location?.trim() : r.location?.trim() === zone);
  return (
    <form
      data-brouillon
      onSubmit={onSubmit}
      onInvalidCapture={(e) => {
        // Champ obligatoire vide : le navigateur ne le sort pas de sous le bouton fixé en bas de l'écran.
        const champ = e.target as HTMLElement;
        if (e.currentTarget.querySelector(":invalid") === champ)
          requestAnimationFrame(() => champ.scrollIntoView({ block: "center" }));
      }}
      onInput={(e) => remember(e.currentTarget)}
      onClick={(e) => remember(e.currentTarget)}
      className="space-y-3 [&_button]:scroll-mb-40 [&_input]:scroll-mb-40"
      // Recréé seulement pour remettre une tournée gardée : sinon une température tapée pendant que la page finissait de
      // charger disparaissait sous le doigt (tour 40).
      key={`${kept ? "reprise" : "neuve"}-${round}`}
    >
      {kept && <ResumeNote kept={kept} onRestart={newRound} />}
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <datalist id="haccp-actions">
        {CORRECTIVE_ACTIONS.map((a) => (
          <option key={a} value={a} />
        ))}
      </datalist>
      {zones.length > 0 && <ZoneFilter zones={zones} rows={rows} zone={zone} setZone={setZone} />}
      <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {rows.map((r) => (
          <RoundRowCard
            key={r.id}
            r={r}
            hidden={!visible(r)}
            canManage={canManage}
            draft={kept?.draft[r.id]}
            faute={s.fautif === r.id ? s.message : null}
          />
        ))}
      </ul>
      <RoundBar offline={offline} rows={rows} status={s.status} message={s.message} pending={pending} ready={ready} />
    </form>
  );
}
