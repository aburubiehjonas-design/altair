import { CheckCircle2 } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { mySignatureOnFile, myPendingSignatures } from "@/lib/services/team/planning-signatures-salarie";
import { myEmployee } from "@/lib/services/team/my-employee";
import { DAY_LABELS, shortDate } from "@/lib/team/planning";
import { Alert, EmptyState } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { SignPeriodForm } from "../sign-period";
import { NotLinked } from "@/components/team/my-space/not-linked";
import { topFirst } from "@/components/team/my-space/recent-first";
import { BackLink } from "@/components/team/my-space/back-link";

export const metadata = { title: "Signer mes horaires" };

const dayName = (d: string) => DAY_LABELS[(new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7]!.slice(0, 3);
const at = (d: Date) => d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });

/**
 * « Signer mes horaires » (v0.272) : les semaines ou mois que le responsable a envoyés à signer, avec les horaires
 * jour par jour et le total. Le lien de l'e-mail ouvre directement la période demandée.
 */
export default async function SignPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const s = await requirePage("self.view");
  const sp = await searchParams;
  if (!(await myEmployee(s.ctx))) return <NotLinked title="Signer mes horaires" />;
  const [all, onFile] = await Promise.all([myPendingSignatures(s.ctx), mySignatureOnFile(s.ctx)]);
  const focus = all.find((p) => p.period === sp.periode && p.start === sp.debut);
  // Alerte ancienne : sans un mot, une autre période s'affichait à la place de celle qu'elle annonçait.
  const gone = !focus && !!sp.debut && all.length > 0;
  const isDone = (p: (typeof all)[number]) => p.upToDate && !!p.signedAt;
  // Ce qui reste à signer avant les périodes déjà signées : un vieux mois oublié était tout en bas, sous douze semaines (tour 110).
  const list = topFirst(focus ? [focus, ...all.filter((p) => p !== focus)] : all, (p) => p === focus || !isDone(p));
  return (
    <>
      <BackLink href="/mon-planning">Mon planning</BackLink>
      <h1 className="mb-4 text-h3 font-bold tracking-[-0.02em] text-fg">Signer mes horaires</h1>
      {!list.length ? (
        <EmptyState title="Rien à signer">
          Votre responsable ne vous a encore envoyé aucun planning à signer.
        </EmptyState>
      ) : (
        <div className="space-y-4" data-sign-periods>
          {gone && (
            <Alert tone="info" title="La période de ce lien n'est plus à signer">
              {all.some((p) => !isDone(p))
                ? "Voici les autres périodes envoyées par votre responsable."
                : "Vous n'avez rien à signer. Voici les dernières périodes envoyées."}
            </Alert>
          )}
          {list.map((p) => {
            const done = isDone(p);
            return (
              <section
                key={p.period + p.start}
                className={cn(
                  "rounded-2xl border bg-surface px-4 py-4 shadow-xs",
                  done ? "border-border" : "border-accent/40",
                )}
                data-sign-period={`${p.period}:${p.start}`}
              >
                <h2 className="text-body font-bold text-fg first-letter:uppercase">{p.label}</h2>
                <p className="mb-3 text-xs text-muted">
                  Envoyé le {at(p.sentAt)}
                  {p.signedAt && !p.upToDate ? " · modifié depuis votre signature : à signer à nouveau" : ""}
                </p>
                <ul className="mb-3 divide-y divide-border rounded-xl border border-border text-sm">
                  {p.days.map((d) => (
                    <li key={d.date} className="flex flex-wrap gap-x-3 px-3 py-1.5">
                      <span className="w-20 shrink-0 text-muted">
                        {dayName(d.date)} {shortDate(d.date)}
                      </span>
                      <span
                        className={cn("num min-w-0 whitespace-normal", d.text === "Repos" ? "text-muted" : "text-fg")}
                      >
                        {d.text}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="mb-3 text-sm text-muted">
                  Total : <strong className="text-fg">{p.total}</strong>
                </p>
                {done ? (
                  <p
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-ok-soft px-3 py-2 text-sm font-semibold text-ok"
                    data-period-signed
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden />
                    <span>Signé le {at(p.signedAt!)}</span>
                  </p>
                ) : (
                  <SignPeriodForm period={p.period} start={p.start} hash={p.hash} onFile={onFile?.dataUrl ?? null} />
                )}
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
