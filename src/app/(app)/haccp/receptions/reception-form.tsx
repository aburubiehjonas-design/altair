"use client";
/**
 * Réception de marchandises en 2 étapes (v0.350, cahier du porteur du 12/12/2026) : simple et rapide, sans saisie produit par produit.
 * Étape 1 : BL (n° + photo), fournisseur, catégories livrées, état. Étape 2 : une température par catégorie, contrôles
 * complémentaires facultatifs, « Ma réception est terminée », Valider. La traçabilité produit par produit reste dans Traçabilité.
 */

import { useEffect, useMemo, useState } from "react";
import { readReceptionDraft, receptionDraftKey } from "@/lib/haccp/reception-draft";
import { heureParis } from "@/lib/format/heure-paris";
import { usePret } from "@/lib/react/use-pret";
import { readStored, writeStored } from "@/lib/react/use-stored";
import { type Props } from "./reception-form-commun";
import { type EntreeReception, useReception } from "./reception-form-etat";
import { EtapeLivraison } from "./reception-form-livraison";
import { EtapeControles } from "./reception-form-controles";

/** Nouvelle réception : une saisie interrompue (bouton retour, appareil photo, page rechargée) est reprise là où elle en était. */
export function ReceptionForm(p: Props) {
  const ready = usePret();
  const [round, setRound] = useState(0);
  const key = receptionDraftKey(p.establishmentId);
  // Lu une seule fois à l'ouverture : la saisie en cours écrit ensuite dans le même brouillon.
  const kept = useMemo(
    // eslint-disable-next-line react-hooks/purity -- âge du brouillon, lu une fois à l'ouverture
    () => (ready && !p.initial && round === 0 ? readReceptionDraft(readStored(key), Date.now()) : null),
    [ready, p.initial, round, key],
  );
  return (
    <>
      {kept && (
        <div
          className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-accent-soft px-4 py-3 text-sm text-fg"
          role="status"
          data-reception-reprise
        >
          <p className="min-w-0 flex-1 basis-56">
            Réception commencée, reprise de {heureParis(kept.at)}.
            {kept.draft.photo && " La photo du bon est à reprendre."}
          </p>
          <button
            type="button"
            onClick={() => {
              writeStored(key, null);
              setRound((r) => r + 1);
            }}
            className="inline-flex min-h-11 items-center rounded-btn border border-border bg-surface px-4 font-semibold shadow-xs"
          >
            Recommencer à vide
          </button>
        </div>
      )}
      {/* Champs actifs une fois le brouillon lu : un choix fait plus tôt (téléphone lent) était effacé par cette lecture. */}
      <fieldset disabled={!ready} className="contents">
        <ReceptionFields
          key={`${kept ? "reprise" : "vide"}-${round}`}
          {...p}
          draft={kept?.draft ?? null}
          draftKey={ready && !p.initial ? key : null}
        />
      </fieldset>
    </>
  );
}

/** Réception enregistrée : le brouillon de l'appareil s'efface. */
export function ReceptionDraftDone({ establishmentId }: { establishmentId: string }) {
  useEffect(() => writeStored(receptionDraftKey(establishmentId), null), [establishmentId]);
  return null;
}

function ReceptionFields(entree: EntreeReception) {
  const f = useReception(entree);
  const { action, actionSubmit, payload, step, supplierLabel } = f;
  return (
    <form action={action} onSubmit={actionSubmit} className="space-y-5" data-reception-form data-brouillon>
      <input type="hidden" name="payload" value={payload} />
      <div>
        <div className="flex gap-2" aria-hidden>
          <i className="h-1.5 flex-1 rounded-full bg-accent" />
          <i className={`h-1.5 flex-1 rounded-full ${step === 2 ? "bg-accent" : "bg-border"}`} />
        </div>
        <p className="mt-1.5 text-xs text-muted">
          Étape {step} sur 2{step === 2 && supplierLabel ? ` · ${supplierLabel}` : ""}
        </p>
      </div>

      <EtapeLivraison f={f} />
      {step === 2 && <EtapeControles f={f} />}
    </form>
  );
}
