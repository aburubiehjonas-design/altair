import type { Metadata } from "next";
import Link from "next/link";
import { cookies, headers } from "next/headers";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { listFeedback } from "@/lib/services/core/feedback";
import { listEstablishments } from "@/lib/services/account/structure";
import { peutDemander } from "@/lib/ialtair/droits";
import { isPlanningOnly } from "@/lib/team/access-parts";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { frDate } from "@/lib/format/date-heure";
import { FEEDBACK_KINDS, safePagePath } from "@/lib/feedback/rules";
import { ESTABLISHMENT_COOKIE, rememberedEstablishment } from "@/lib/web/establishment-choice";
import { Alert, CardTitle } from "@/components/ui/primitives";
import { Pager } from "@/components/ui/pager";
import { SubmitForm } from "./forms";
import { OngletsIaltair } from "../ialtair/onglets";
import { Sky } from "./sky";
import "./ciel.css";
import { KindBadge, StatusBadge } from "@/components/feedback/thread";

export const metadata: Metadata = { title: "IA.LTAIR" };

/** Idées et demandes à l'équipe ALTAIR (v0.800) : le formulaire, puis les demandes déjà envoyées et leur avancement. */
export default async function IdeasPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage();
  const sp = await searchParams;
  const from = safePagePath(typeof sp.depuis === "string" ? sp.depuis : null);
  // Compte « Mon planning » seul, revenu d'une demande : le menu du bas ne ramène qu'aux horaires, jamais à « Moi ».
  const back = from && from !== "/" ? from : isPlanningOnly(s.ctx) ? "/mon-planning/moi" : null;
  // Depuis l'aide (audit 360°, chantier 17) : « Poser une question » arrive sur le bon type, avec ce qui a été cherché.
  const kind = FEEDBACK_KINDS.find((k) => k.code === sp.type)?.code;
  const subject = typeof sp.sujet === "string" ? sp.sujet.slice(0, 140) : "";
  const [{ items, page, pages }, ests, jar] = await Promise.all([
    listFeedback(s.ctx, undefined, Number.parseInt(String(sp.page), 10)),
    listEstablishments(s.ctx),
    cookies(),
  ]);
  const ua = (await headers()).get("user-agent");
  const establishments = ests.map((r) => ({ id: r.e.id, name: r.e.name }));
  const remembered = rememberedEstablishment(
    jar.get(ESTABLISHMENT_COOKIE)?.value,
    establishments.map((e) => e.id),
  );
  return (
    <div className="mx-auto max-w-4xl">
      {back && (
        <Link href={back} className="mb-3 inline-flex min-h-11 items-center gap-1.5 text-sm text-muted hover:text-fg">
          <ArrowLeft className="h-4 w-4" aria-hidden />
          {from && from !== "/" ? "Revenir où j'étais" : "Revenir à Mon espace"}
        </Link>
      )}
      {sp.retiree === "1" && (
        <div className="mb-4">
          <Alert tone="success" title="Demande retirée." />
        </div>
      )}
      {!s.tablet && !isPlanningOnly(s.ctx) && !storeAppFromUserAgent(ua) && peutDemander(s.ctx) && (
        <div className="mb-4">
          <OngletsIaltair ici="equipe" depuis={from} />
        </div>
      )}
      <Sky grand className="px-3 pb-6 pt-24 sm:px-8 sm:pb-10 sm:pt-24">
        <h1
          className="sky-title mx-2 text-hero font-semibold leading-none tracking-tight text-fg sm:mx-1 sm:text-hero-lg"
          data-brand
        >
          <span className="text-info">IA</span>.LTAIR
        </h1>
        <div className="scene mt-14 sm:mt-24">
          <div className="glass relative">
            <SubmitForm
              key={`${kind ?? ""}:${subject}`}
              pagePath={from}
              defaultKind={kind}
              defaultTitle={subject}
              establishments={establishments}
              defaultEstablishment={remembered && remembered !== "all" ? remembered : ""}
            />
          </div>
        </div>
      </Sky>
      {items.length > 0 && (
        <section id="mes-demandes" className="mx-2 mt-8 scroll-mt-20 sm:mx-8" data-my-requests>
          <CardTitle>Demandes envoyées</CardTitle>
          <ul className="divide-y divide-border overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface">
            {items.map((it) => (
              <li key={it.id}>
                <Link href={`/idees/${it.id}`} className="flex items-center gap-3 px-4 py-3.5 hover:bg-surface-2">
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-sm font-semibold text-fg">{it.title}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                      <KindBadge kind={it.kind} />
                      <span>{frDate(it.createdAt)}</span>
                      {!it.mine && <span>{it.authorName ?? "Ancien membre"}</span>}
                      {establishments.length > 1 && it.establishment && <span>{it.establishment}</span>}
                      {it.answers > 0 && <span className="font-medium text-accent">ALTAIR a répondu</span>}
                    </span>
                  </span>
                  <StatusBadge status={it.status} />
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
          <Pager page={page} pages={pages} href={(n) => `/idees?page=${n}`} className="mt-5" />
        </section>
      )}
    </div>
  );
}
