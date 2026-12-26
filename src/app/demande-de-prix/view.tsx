"use client";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { PublicLinkInvalid, PublicLinkOffline } from "@/components/brand/public-link";
import { startTransition, useActionState, useEffect, useState, type FormEvent } from "react";
import { useUrlToken } from "@/lib/react/use-url-token";
import { Alert } from "@/components/ui/primitives";
import { answerAction, priceRequestInfoAction, type AnswerState } from "./actions";
import { dateFr } from "@/lib/format/premier-du-mois";

type Info = NonNullable<Awaited<ReturnType<typeof priceRequestInfoAction>>>;
const IDLE: AnswerState = { status: "idle", message: null };
const fr = (v: string) =>
  v
    .replace(/(\.\d*?)0+$/, "$1")
    .replace(/\.$/, "")
    .replace(".", ",");
const day = (iso: string) =>
  dateFr({ timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(new Date(`${iso}T12:00:00Z`));
const field = "h-10 w-full rounded-btn border border-border px-3 text-sm text-fg";

/** Demande de prix vue par le fournisseur : liste, quantités, et réponse ligne par ligne (prix HT par unité). */
export function PriceRequestView() {
  const token = useUrlToken();
  const [loaded, setInfo] = useState<Info | null | undefined>(undefined);
  const info = token === null ? null : loaded;
  const [illisible, setIllisible] = useState(false);
  const [essai, setEssai] = useState(0);
  useEffect(() => {
    if (token) priceRequestInfoAction(token).then(setInfo, () => setIllisible(true));
  }, [token, essai]);
  const [state, act, pending] = useActionState(
    sansCoupure<AnswerState>((s, f) => answerAction(token ?? "", s, f)),
    IDLE,
  );
  // Sans l'attribut `action`, React ne vide pas le formulaire : les prix tapés restent, envoi réussi, refusé ou coupé.
  const envoyer = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    startTransition(() => act(f));
  };

  if (illisible)
    return (
      <PublicLinkOffline
        onRetry={() => {
          setIllisible(false);
          setEssai((n) => n + 1);
        }}
      />
    );

  if (info === undefined)
    return (
      <p role="status" className="text-sm text-muted">
        Chargement de la demande…
      </p>
    );
  if (!info || !token)
    return <PublicLinkInvalid>Le restaurant a peut-être déjà choisi ou envoyé un nouveau lien.</PublicLinkInvalid>;
  return (
    <div className="space-y-5">
      <header className="text-center">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
          {info.restaurant}
          {info.city ? ` · ${info.city}` : ""}
        </p>
        <h1 className="mt-2 text-h2 font-bold leading-tight tracking-[-0.025em] text-fg">
          Demande de prix {info.number}
        </h1>
        <p className="mt-1 text-sm text-muted">
          Pour {info.supplier} · réponse souhaitée avant le {day(info.replyBy)}
          {info.neededBy ? ` · livraison le ${day(info.neededBy)}` : ""}
        </p>
      </header>
      {info.note && (
        <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs text-sm whitespace-pre-line">
          {info.note}
        </section>
      )}
      {!info.open ? (
        <Alert tone="warning" title="Cette demande est close : merci, le restaurant a déjà choisi." />
      ) : (
        <form onSubmit={envoyer} className="space-y-4">
          <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs">
            <p className="mb-3 text-xs text-muted">
              Indiquez votre prix hors taxes par unité (kg, litre, pièce…). Laissez vide un produit que vous ne pouvez
              pas fournir.
            </p>
            <ul className="divide-y divide-border">
              {info.lines.map((l) => (
                <li key={l.id} className="grid grid-cols-[1fr_9rem] items-center gap-3 py-3">
                  <span>
                    <span className="font-medium">{l.label}</span>
                    <span className="block text-xs text-muted">
                      {l.packSize
                        ? `${fr(l.amount)} ${(l.packLabel ?? "colis").toLowerCase()}(s) de ${fr(l.packSize)} ${l.unit}, soit ${fr(l.quantity)} ${l.unit}`
                        : `${fr(l.quantity)} ${l.unit}`}
                    </span>
                  </span>
                  <label className="block">
                    <span className="sr-only">
                      Prix HT par {l.unit} pour {l.label}
                    </span>
                    <span className="flex items-center gap-1">
                      <input
                        name={`price:${l.id}`}
                        inputMode="decimal"
                        defaultValue={l.unitPriceHt ? fr(l.unitPriceHt) : ""}
                        className={field}
                        placeholder="0,00"
                      />
                      <span className="shrink-0 text-xs text-muted">€/{l.unit}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </section>
          <section className="space-y-3 rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs">
            <label className="block text-sm">
              <span className="mb-1.5 block text-meta font-medium">Votre nom</span>
              <input
                name="name"
                required
                minLength={2}
                maxLength={120}
                defaultValue={info.answeredName ?? ""}
                className={field}
                autoComplete="name"
              />
            </label>
            <label className="block text-sm">
              <span className="mb-1.5 block text-meta font-medium">Message (facultatif)</span>
              <textarea
                name="note"
                maxLength={1000}
                rows={2}
                className="w-full rounded-btn border border-border px-3 py-2 text-sm text-fg"
                placeholder="Franco à partir de 150 €, livraison mardi et vendredi…"
              />
            </label>
            <button
              type="submit"
              disabled={pending}
              className="inline-flex h-11 w-full items-center justify-center rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pending ? "Envoi…" : info.answeredAt ? "Mettre à jour ma réponse" : "Envoyer ma réponse"}
            </button>
          </section>
          <div aria-live="polite">
            {state.message && <Alert tone={state.status === "success" ? "success" : "danger"} title={state.message} />}
          </div>
        </form>
      )}
      <p className="text-center text-xs text-muted">
        Lien personnel et confidentiel : vos prix ne sont visibles que par le restaurant. Service ALTAIR.
      </p>
    </div>
  );
}
