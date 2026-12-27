import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { MessageSquarePlus, Trash2 } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { isPlanningOnly } from "@/lib/team/access-parts";
import { NotFoundError } from "@/lib/errors";
import { safePagePath } from "@/lib/feedback/rules";
import { frDate } from "@/lib/format/date-heure";
import { peutDemander } from "@/lib/ialtair/droits";
import { HONNETE, QUESTION_MAX, majuscule } from "@/lib/ialtair/texte";
import { viewOf } from "@/lib/modules/packs";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { exemples, indiceQuestion } from "@/lib/services/steering/ialtair-exemples";
import { lireConversation, listerConversations } from "@/lib/services/steering/ialtair-conversations";
import { ActionForm } from "@/components/ui/action-form";
import { cn } from "@/components/ui/cn";
import { Alert, buttonClass } from "@/components/ui/primitives";
import { Sky } from "../idees/sky";
import { supprimerAction } from "./actions";
import { OngletsIaltair } from "./onglets";
import { ReponseVue } from "./reponse";
import { Saisie } from "./saisie";

export const metadata: Metadata = { title: "IA.LTAIR" };

/** IA.LTAIR, l'assistant de direction (v0.907) : une question, une réponse chiffrée avec ses sources, l'historique. */
export default async function IaltairPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage();
  const sp = await searchParams;
  const texte = (k: string) => (typeof sp[k] === "string" ? sp[k] : "");
  const depuis = safePagePath(texte("depuis") || null);
  if (s.tablet || isPlanningOnly(s.ctx) || !peutDemander(s.ctx))
    redirect(depuis ? `/idees?${new URLSearchParams({ depuis })}` : "/idees");
  const view = viewOf(s.org);
  const appli = storeAppFromUserAgent((await headers()).get("user-agent"));
  const id = texte("c");
  const [conversations, ouverte] = await Promise.all([
    listerConversations(s.ctx),
    id
      ? lireConversation(s.ctx, id, view).catch((e: unknown) => {
          if (e instanceof NotFoundError) return null;
          throw e;
        })
      : null,
  ]);
  const derniere = ouverte?.messages.findLast((m) => m.auteur === "personne");
  const suites = ouverte?.messages.at(-1)?.reponse?.suites ?? [];

  const historique = conversations.length > 0 && (
    <ul className="space-y-0.5" data-historique>
      {conversations.map((c) => (
        <li key={c.id}>
          <Link
            href={`/ialtair?c=${c.id}`}
            aria-current={c.id === ouverte?.id ? "page" : undefined}
            className={cn(
              "block rounded-tile px-3 py-2 hover:bg-surface-2 pointer-coarse:py-2.5",
              c.id === ouverte?.id && "bg-accent-soft",
            )}
          >
            <span className="block truncate text-sm font-medium text-fg">{majuscule(c.titre)}</span>
            <span className="text-xs text-muted">{frDate(c.le)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );

  if (!ouverte)
    return (
      <div className="mx-auto max-w-5xl space-y-5">
        <OngletsIaltair ici="question" depuis={depuis} />
        {id && <Alert tone="info" title="Cette conversation n'existe plus." />}
        {texte("effacee") === "1" && <Alert tone="success" title="Conversation effacée." />}
        <Sky fixe className="sm:py-9">
          <h1 className="text-h1 font-semibold leading-none tracking-tight text-fg sm:text-hero" data-brand>
            <span className="text-info">IA</span>.LTAIR
          </h1>
          <p className="mt-3 max-w-lg text-body leading-relaxed text-fg">
            Posez une question sur votre restaurant : la réponse arrive avec son calcul et sa source.
          </p>
          <p className="mt-2 max-w-lg text-meta leading-relaxed text-muted">{HONNETE}</p>
        </Sky>
        <Saisie
          exemples={exemples(s.ctx, view, 9, appli?.code)}
          debut={texte("q").slice(0, QUESTION_MAX)}
          max={QUESTION_MAX}
          indice={indiceQuestion(s.ctx, view, appli?.code)}
        />
        {historique && (
          <section>
            <h2 className="mb-2 text-lead font-semibold text-fg">Vos conversations</h2>
            <div className="rounded-[var(--radius-card)] border border-border bg-surface p-1.5">{historique}</div>
          </section>
        )}
      </div>
    );

  return (
    <div className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-[minmax(0,1fr)_16rem]">
      <div className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-semibold tracking-[-0.02em] text-fg" data-brand>
            <span className="text-info">IA</span>.LTAIR
          </h1>
          <div className="flex items-center gap-2 print:hidden">
            <Link href="/ialtair" className={buttonClass("secondary", "sm")}>
              <MessageSquarePlus className="h-4 w-4" aria-hidden /> Nouvelle conversation
            </Link>
            <ActionForm
              action={supprimerAction}
              hidden={{ conversation: ouverte.id }}
              confirm="Effacer cette conversation ? Elle ne pourra pas être retrouvée. Vos données ne changent pas."
              className="space-y-0"
              buttonClass={cn(buttonClass("ghost", "sm"), "px-2.5")}
              pending="…"
              submit={
                <>
                  <Trash2 className="h-4 w-4" aria-hidden />
                  <span className="sr-only">Effacer la conversation</span>
                </>
              }
            />
          </div>
        </div>
        <ol className="space-y-5" data-conversation>
          {ouverte.messages.map((m) =>
            m.auteur === "personne" ? (
              <li key={m.id} id={`q-${m.id}`} className="scroll-mt-24">
                <p className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-[1.1rem] rounded-br-md bg-accent px-4 py-2.5 text-body text-white">
                  <span className="sr-only">Vous : </span>
                  {m.texte}
                </p>
              </li>
            ) : (
              <li key={m.id}>
                {m.reponse ? (
                  <ReponseVue r={m.reponse} pdf={`/ialtair/${ouverte.id}/pdf/${m.id}`} appli={appli} />
                ) : (
                  <p className="text-sm text-muted">Cette ancienne réponse ne peut plus être affichée.</p>
                )}
              </li>
            ),
          )}
        </ol>
        <Saisie
          conversation={ouverte.id}
          suites={suites}
          max={QUESTION_MAX}
          {...(derniere ? { dernier: derniere.id } : {})}
        />
        <p className="text-xs text-muted">{HONNETE}</p>
      </div>
      <aside
        aria-label="Vos conversations"
        className="print:hidden lg:sticky lg:top-24 lg:max-h-[calc(100dvh-8rem)] lg:self-start lg:overflow-y-auto"
      >
        <h2 className="mb-2 px-3 text-sm font-semibold text-fg">Vos conversations</h2>
        {historique}
        <p className="mt-3 px-3 text-sm">
          <Link href="/idees?depuis=/ialtair" className="inline-flex min-h-11 items-center text-accent hover:underline">
            Écrire à l&apos;équipe ALTAIR
          </Link>
        </p>
      </aside>
    </div>
  );
}
