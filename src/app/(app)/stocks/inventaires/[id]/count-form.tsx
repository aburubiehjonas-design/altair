"use client";
import { Fragment, type FormEvent } from "react";
import { OfflineNotice } from "@/components/purchasing/offline-queue";
import { Alert, Button } from "@/components/ui/primitives";
import { confirmSubmit } from "@/components/ui/confirm-dialog";
import { closeNote } from "@/lib/purchasing/product-search";
import { countReview } from "@/lib/stock/count-review";
import { cn } from "@/components/ui/cn";
import { EMPTY_ENTRY, keepOnDevice, type CountRow } from "./comptage-commun";
import { Chiffrage } from "./comptage-chiffrage";
import { useCalculs } from "./comptage-calculs";
import { FiltresComptage } from "./comptage-filtres";
import { CountLine } from "./comptage-ligne";
import { PiedComptage } from "./comptage-pied";
import { useComptage } from "./comptage-etat";

/** Saisie du comptage pensée pour le téléphone : grands boutons − / +, colis + unités, filtres, progression. */
export function CountForm({ id, rows: initialRows, zones }: { id: string; rows: CountRow[]; zones: string[] }) {
  const c = useComptage(id, initialRows);
  const k = useCalculs(c);
  const {
    rows,
    here,
    offline,
    a,
    aSubmit,
    entries,
    setEntries,
    touched,
    setTouched,
    backup,
    onlyTodo,
    q,
    markSent,
    validatedElsewhere,
    set,
  } = c;
  const { totalOf, shown, close, ordered } = k;
  return (
    <form
      data-brouillon
      action={a}
      onSubmit={(e) => {
        const send = (ev: FormEvent<HTMLFormElement>) => {
          markSent();
          if (offline.keepIfOffline(ev)) return;
          aSubmit(ev);
        };
        const by = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        if (by?.value !== "validate") return send(e);
        // Valider ne se défait pas, et le bouton est sous le pouce à côté d'« Enregistrer » : on relit d'abord.
        const message = countReview(rows.map((r) => ({ ...r, total: totalOf(r) })));
        confirmSubmit(e, { message, confirmLabel: "Valider l'inventaire", danger: false }, send);
      }}
      className="space-y-4"
    >
      <input type="hidden" name="id" value={id} />
      {here && <input type="hidden" name="zone" value={here} />}
      <OfflineNotice queue={offline} what="le comptage" />
      {validatedElsewhere && (
        <Alert tone="warning" title="Cet inventaire vient d'être validé sur un autre appareil">
          Il ne peut plus être modifié.{" "}
          <a href={`/stocks/inventaires/${id}`} className="font-semibold underline underline-offset-2">
            Voir le résultat
          </a>
        </Alert>
      )}
      {rows
        .filter((r) => touched.has(r.itemId))
        .map((r) => {
          const t = totalOf(r);
          return (
            <Fragment key={r.itemId}>
              <input type="hidden" name={`q:${r.itemId}`} value={t === null ? "" : t.toString()} />
              <input type="hidden" name={`u:${r.itemId}`} value={r.unit} />
            </Fragment>
          );
        })}

      {backup && (
        <Alert tone="warning" title="Une saisie non enregistrée a été retrouvée sur cet appareil">
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setEntries((v) => ({ ...v, ...backup }));
                setTouched((t) => new Set([...t, ...Object.keys(backup)]));
              }}
            >
              Reprendre cette saisie
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() =>
                keepOnDevice(id, (kept) => Object.fromEntries(Object.entries(kept).filter(([i]) => !(i in backup))))
              }
            >
              L&apos;ignorer
            </Button>
          </div>
        </Alert>
      )}

      <FiltresComptage c={c} k={k} zones={zones} />

      {close && shown.length > 0 && (
        <p role="status" className="text-sm text-warning" data-close-names>
          {closeNote(q)}
        </p>
      )}
      {!shown.length && (
        <p className="rounded-2xl border border-dashed border-border-strong bg-surface/60 px-4 py-10 text-center text-sm text-muted">
          {onlyTodo ? "Tous les produits affichés sont comptés." : "Aucun produit ne correspond."}
        </p>
      )}

      <div className="space-y-5">
        {ordered.map(([title, list]) => {
          const done = list.filter((r) => totalOf(r) !== null).length;
          return (
            <section key={title} aria-label={title}>
              <header className="mb-1.5 flex items-baseline justify-between gap-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-accent">{title}</h3>
                <span className={cn("num text-xs", done === list.length ? "text-success" : "text-muted")}>
                  {done} / {list.length}
                </span>
              </header>
              <ul className="divide-y divide-border/70 overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
                {list.map((r) => (
                  <CountLine key={r.itemId} r={r} entry={entries[r.itemId] ?? EMPTY_ENTRY} onChange={set} />
                ))}
              </ul>
            </section>
          );
        })}
      </div>

      <Chiffrage k={k} />

      <PiedComptage c={c} k={k} />
    </form>
  );
}
