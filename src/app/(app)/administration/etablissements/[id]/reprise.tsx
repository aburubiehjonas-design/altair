"use client";
import { useRef, useState } from "react";
import { Alert, Card, CardTitle, buttonClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { useActionGardee } from "@/components/ui/action-gardee";
import type { SourceReprise } from "@/lib/services/account/reprise-reglages";
import { reprendreReglagesAction } from "../../actions";

/**
 * Nouveau restaurant réglé comme un autre du compte (C07-227). Ne montre que ce qui manque ici ; une fois tout repris, seul
 * le message de réussite reste.
 */
export function Reprise({ establishmentId, sources }: { establishmentId: string; sources: SourceReprise[] }) {
  const live = useRef<HTMLDivElement>(null);
  const [state, action, pending] = useActionGardee(reprendreReglagesAction, { uneFois: true }, live);
  const [choix, setChoix] = useState(sources[0]?.id ?? "");
  const source = sources.find((s) => s.id === choix) ?? sources[0];
  if (!source && !state.message) return null;
  return (
    <Card id="reprise" data-reprise-reglages>
      <CardTitle hint="Seulement ce qui manque ici. Équipements, jours de fermeture, tablettes et comptes reliés restent à régler sur place.">
        Reprendre les réglages d&apos;un autre restaurant
      </CardTitle>
      {source && (
        <form action={action} className="space-y-3">
          <input type="hidden" name="establishmentId" value={establishmentId} />
          {sources.length > 1 ? (
            <label className="block text-sm font-medium">
              Restaurant
              <select
                name="from"
                value={source.id}
                onChange={(e) => setChoix(e.target.value)}
                className="mt-1 h-11 w-full rounded-btn border border-border bg-surface px-3 text-sm"
              >
                {sources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <>
              <input type="hidden" name="from" value={source.id} />
              <p className="text-sm font-medium wrap-anywhere">{source.name}</p>
            </>
          )}
          <fieldset key={source.id} className="min-w-0">
            <legend className="sr-only">Réglages à reprendre</legend>
            {source.parties.map((p) => (
              <label key={p.code} className="flex min-h-11 items-center gap-3 text-sm">
                <input type="checkbox" name="parties" value={p.code} defaultChecked className="h-5 w-5 shrink-0" />
                <span className="min-w-0">
                  {p.label} <span className="text-muted">({p.detail})</span>
                </span>
              </label>
            ))}
          </fieldset>
          <button type="submit" disabled={pending} className={cn(buttonClass("primary"), "max-sm:w-full")}>
            {pending ? "Reprise en cours…" : "Reprendre ces réglages"}
          </button>
        </form>
      )}
      <div aria-live="polite" ref={live} className="mt-3 empty:hidden">
        {state.message && <Alert tone={state.status === "error" ? "danger" : "success"} title={state.message} />}
      </div>
    </Card>
  );
}
