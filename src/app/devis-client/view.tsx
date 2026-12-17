"use client";
import { useActionState, useEffect, useState } from "react";
import { useUrlToken } from "@/lib/react/use-url-token";
import { Money, formatEUR } from "@/lib/finance";
import { eventKindLabel } from "@/lib/quotes/rules";
import { Alert, Button, Input, Label } from "@/components/ui/primitives";
import { answerAction, quoteInfoAction, type AnswerState } from "./actions";
import { useKeptSubmit } from "@/components/ui/kept-submit";

type Info = NonNullable<Awaited<ReturnType<typeof quoteInfoAction>>>;
const IDLE: AnswerState = { status: "idle", message: null };
const eur = (v: string) => formatEUR(Money.of(v));
const day = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(`${iso}T12:00:00Z`));

/** Devis vu par le client : lecture, PDF, accord en ligne (« Bon pour accord ») ou refus. */
export function QuoteClientView() {
  const token = useUrlToken();
  const [loaded, setInfo] = useState<Info | null | undefined>(undefined);
  const info = token === null ? null : loaded;
  useEffect(() => {
    if (token) void quoteInfoAction(token).then(setInfo);
  }, [token]);
  const [answer, act, pending] = useActionState(answerAction.bind(null, token ?? ""), IDLE);
  const actSubmit = useKeptSubmit(answer, act);
  const [refusing, setRefusing] = useState(false);

  if (info === undefined)
    return (
      <p role="status" className="text-sm text-muted">
        Chargement du devis…
      </p>
    );
  if (!info || !token)
    return (
      <p
        role="alert"
        className="rounded-[var(--radius-card)] border border-border bg-surface p-6 text-sm text-muted shadow-xs"
      >
        Ce lien n&apos;est plus valable. Demandez un nouveau devis au restaurant.
      </p>
    );
  const pdf = (label: string, dl = false) => (
    <form method="post" action="/devis-client/document" target={dl ? undefined : "_blank"}>
      <input type="hidden" name="token" value={token} />
      {dl && <input type="hidden" name="dl" value="1" />}
      <button
        type="submit"
        className="inline-flex h-11 w-full items-center justify-center rounded-btn border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 px-4 text-sm font-semibold"
      >
        {label}
      </button>
    </form>
  );
  const done = answer.status === "success";
  const status = done ? (answer.accepted ? "accepte" : "refuse") : info.status;

  return (
    <div className="space-y-5">
      <header className="text-center">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">{info.restaurant}</p>
        <h1 className="mt-2 text-h2 font-bold leading-tight tracking-[-0.025em] text-fg">{info.title}</h1>
        <p className="mt-1 text-sm text-muted">
          Devis {info.number} pour {info.clientName} · valable jusqu&apos;au {day(info.validUntil)}
        </p>
        <p className="mt-1 text-sm">
          {eventKindLabel(info.eventKind)}
          {info.eventDate ? ` · ${day(info.eventDate)}` : ""}
          {info.eventTime ? ` à ${info.eventTime.replace(":", " h ")}` : ""}
          {info.guests ? ` · ${info.guests} personnes` : ""}
        </p>
      </header>

      <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs">
        <ul className="divide-y divide-border text-sm">
          {info.lines.map((l, i) => (
            <li key={i} className="flex gap-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="font-medium">{l.label}</span>
                {l.description && <span className="block text-xs text-muted">{l.description}</span>}
                <span className="block text-xs text-muted">
                  {l.quantity.replace(".", ",")} × {eur(l.unitPriceTtc)}
                </span>
              </span>
              <span className="num font-medium">{eur(l.totalTtc)}</span>
            </li>
          ))}
        </ul>
        <dl className="mt-2 space-y-1 border-t border-border pt-2 text-sm">
          {info.byRate.map((r) => (
            <div key={r.rate} className="flex justify-between text-muted">
              <dt>dont TVA {r.rate.replace(".", ",")} %</dt>
              <dd className="num">{eur(r.vat)}</dd>
            </div>
          ))}
          <div className="flex justify-between text-lg font-semibold">
            <dt>Total TTC</dt>
            <dd className="num">{eur(info.totalTtc)}</dd>
          </div>
          {info.depositAmount && (
            <div className="flex justify-between">
              <dt>Acompte à la signature ({String(Number(info.depositPercent)).replace(".", ",")} %)</dt>
              <dd className="num">{eur(info.depositAmount)}</dd>
            </div>
          )}
        </dl>
      </section>

      {(info.notes || info.terms) && (
        <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs text-sm">
          {info.notes && <p className="mb-3 whitespace-pre-line">{info.notes}</p>}
          {info.terms && <p className="whitespace-pre-line text-xs text-muted">{info.terms}</p>}
        </section>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        {pdf("Voir le devis (PDF)")}
        {pdf("Télécharger le PDF", true)}
      </div>

      {status === "accepte" ? (
        <Alert
          tone="success"
          title={answer.message ?? `Devis accepté${info.acceptedName ? ` par ${info.acceptedName}` : ""}. Merci !`}
        />
      ) : status === "refuse" ? (
        <Alert tone="info" title={answer.message ?? "Ce devis a été refusé."} />
      ) : status === "expire" ? (
        <Alert tone="warning" title="Ce devis a expiré : contactez le restaurant pour le renouveler." />
      ) : status !== "envoye" ? (
        <Alert tone="warning" title="Ce devis n'attend plus de réponse." />
      ) : (
        <section className="rounded-[var(--radius-card)] border border-accent/40 bg-surface p-5 shadow-card">
          {!refusing ? (
            <form action={act} onSubmit={actSubmit} className="space-y-3">
              <input type="hidden" name="decision" value="accept" />
              <h2 className="text-body font-semibold text-fg">Donner votre accord</h2>
              <div>
                <Label htmlFor="ans-name" required>
                  Vos prénom et nom
                </Label>
                <Input id="ans-name" name="name" required minLength={3} maxLength={120} autoComplete="name" />
              </div>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="consent" required className="mt-1 h-5 w-5" />
                <span>Bon pour accord : j&apos;accepte ce devis de {eur(info.totalTtc)} TTC et ses conditions.</span>
              </label>
              {answer.status === "error" && <Alert tone="danger" title={answer.message ?? "Erreur"} />}
              <Button type="submit" className="h-11 w-full" disabled={pending}>
                {pending ? "Envoi…" : "Accepter le devis"}
              </Button>
              <button
                type="button"
                className="w-full text-center text-xs text-muted underline hover:text-fg"
                onClick={() => setRefusing(true)}
              >
                Je ne donne pas suite
              </button>
            </form>
          ) : (
            <form action={act} onSubmit={actSubmit} className="space-y-3">
              <input type="hidden" name="decision" value="refuse" />
              <h2 className="text-body font-semibold text-fg">Ne pas donner suite</h2>
              <div>
                <Label htmlFor="ans-note">Un mot pour le restaurant (facultatif)</Label>
                <Input id="ans-note" name="note" maxLength={500} placeholder="Ex. date changée, budget" />
              </div>
              {answer.status === "error" && <Alert tone="danger" title={answer.message ?? "Erreur"} />}
              <div className="flex gap-2">
                <Button type="button" variant="secondary" className="h-11 flex-1" onClick={() => setRefusing(false)}>
                  Retour
                </Button>
                <Button type="submit" variant="secondary" className="h-11 flex-1" disabled={pending}>
                  {pending ? "Envoi…" : "Refuser le devis"}
                </Button>
              </div>
            </form>
          )}
        </section>
      )}
      <p className="text-center text-xs text-muted">Votre réponse est horodatée et transmise au restaurant.</p>
    </div>
  );
}
