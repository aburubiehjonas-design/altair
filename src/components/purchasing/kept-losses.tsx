"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CloudOff } from "lucide-react";
import { recordLossAction } from "@/app/(app)/stocks/product-actions";
import { readStored, useStored, writeStored } from "@/lib/react/use-stored";
import { avecDelai, estCoupureReseau } from "@/lib/web/coupure-reseau";
import { LOSS_QUEUE_KEY, changeLoss, isDoubtful, lossForm, parseLosses } from "@/lib/purchasing/loss-queue";
import { pluriel } from "@/lib/format/pluriel";

const RETRY_MS = 30_000;
const WAIT_MS = 20_000;
const update = (key: string, patch: Parameters<typeof changeLoss>[2]) =>
  writeStored(LOSS_QUEUE_KEY, changeLoss(readStored(LOSS_QUEUE_KEY), key, patch));

/**
 * Pertes gardées sur l'appareil faute de réseau : envoyées une par une depuis n'importe quelle page d'Achats, dans l'ordre où
 * elles ont été déclarées. Un refus du serveur (inventaire validé depuis, par exemple) reste affiché jusqu'au choix de la personne.
 */
export function KeptLosses() {
  const raw = useStored(LOSS_QUEUE_KEY);
  const list = useMemo(() => parseLosses(raw), [raw]);
  const [sent, setSent] = useState(0);
  const [doubtful, setDoubtful] = useState<ReadonlySet<string>>(() => new Set());
  const busy = useRef(false);
  const flush = useCallback(async () => {
    if (busy.current || !navigator.onLine) return;
    busy.current = true;
    try {
      const doubt = new Set<string>();
      for (const x of parseLosses(readStored(LOSS_QUEUE_KEY))) {
        if (x.refused !== undefined) continue;
        if (isDoubtful(x, Date.now())) {
          doubt.add(x.key);
          continue;
        }
        const triedAt = x.triedAt ?? Date.now();
        update(x.key, { triedAt });
        try {
          const r = await avecDelai(recordLossAction({ status: "idle", message: null }, lossForm(x)), WAIT_MS);
          if (r.status === "error") update(x.key, { refused: r.message ?? "saisie refusée", triedAt: undefined });
          else {
            update(x.key, null);
            setSent((n) => n + 1);
          }
        } catch (e) {
          // Réseau coupé : le reste de la file attend. Panne du serveur : cette perte seule attend un choix.
          if (estCoupureReseau(e)) break;
          update(x.key, { refused: "Erreur technique. Vérifiez la liste des pertes avant de réessayer." });
        }
      }
      setDoubtful(doubt);
    } finally {
      busy.current = false;
    }
  }, []);
  const waiting = list.length;
  useEffect(() => {
    if (!waiting) return;
    // Perte gardée à l'instant ou à une visite précédente : premier essai tout de suite, puis régulièrement.
    const first = window.setTimeout(() => void flush(), 0);
    const again = () => void flush();
    window.addEventListener("online", again);
    const t = window.setInterval(again, RETRY_MS);
    return () => {
      window.clearTimeout(first);
      window.removeEventListener("online", again);
      window.clearInterval(t);
    };
  }, [waiting, flush]);
  if (!waiting)
    return sent ? (
      <p
        role="status"
        className="mb-4 rounded-xl bg-success/10 px-3 py-2 text-sm font-medium text-success print:hidden"
        data-losses-sent
      >
        {pluriel(sent, "perte envoyée", "pertes envoyées")} au retour du réseau.
      </p>
    ) : null;
  const choices = list.filter((x) => x.refused !== undefined || doubtful.has(x.key));
  const quiet = waiting - choices.length;
  return (
    <div className="mb-4 space-y-2 print:hidden" data-kept-losses>
      {quiet > 0 && (
        <p
          role="status"
          className="flex items-start gap-2 rounded-xl bg-warning/10 px-3 py-2 text-sm font-medium text-warning"
        >
          <CloudOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0">
            {pluriel(quiet, "perte gardée", "pertes gardées")} sur cet appareil :{" "}
            {list
              .filter((x) => !choices.includes(x))
              .map((x) => x.label)
              .join(", ")}
            . Envoi automatique au retour du réseau.
          </span>
        </p>
      )}
      {choices.map((x) => (
        <div key={x.key} role="alert" className="rounded-xl bg-danger/10 px-3 py-2 text-sm font-medium text-danger">
          <p>
            {x.refused !== undefined
              ? `Perte refusée (${x.label}) : ${x.refused}`
              : `Envoi interrompu (${x.label}) : cette perte est peut-être déjà enregistrée. Vérifiez la liste des pertes avant de l'envoyer.`}
          </p>
          <p className="mt-1 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                // Nouvel envoi voulu par la personne : nouvelle clé, puisqu'elle vient de vérifier.
                update(x.key, { key: crypto.randomUUID(), refused: undefined, triedAt: undefined });
                void flush();
              }}
              className="min-h-11 rounded-btn border border-border bg-surface px-3 text-fg"
            >
              Envoyer
            </button>
            <button
              type="button"
              onClick={() => update(x.key, null)}
              className="min-h-11 rounded-btn border border-danger/30 bg-surface px-3 text-danger"
            >
              Retirer
            </button>
          </p>
        </div>
      ))}
    </div>
  );
}
