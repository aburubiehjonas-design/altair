import type { Metadata } from "next";
import Link from "next/link";
import { FlaskConical } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { isTester, roadmap } from "@/lib/services/core/feedback";
import { ROADMAP_COLUMNS, ROADMAP_DELIVERED_DAYS, moduleLabel } from "@/lib/feedback/rules";
import { Badge, Card, PageHeader, buttonClass } from "@/components/ui/primitives";
import { IdeaLink, VoteButton, frDay } from "../ui";
import { TesterForm } from "../forms";
import { IdeasNav } from "../nav";
import { hasPermission } from "@/lib/auth/permissions";

export const metadata: Metadata = { title: "Feuille de route" };

export default async function RoadmapPage() {
  const s = await requirePage("feedback.use");
  const [cols, tester] = await Promise.all([roadmap(s.ctx), isTester(s.ctx)]);
  return (
    <>
      <PageHeader
        eyebrow="Idées et suggestions"
        title="Feuille de route"
        description={`Ce qui est prévu, ce qui se construit et ce qui vient d'arriver dans ALTAIR, à partir de vos idées. Votez pour faire monter ce qui compte pour vous. Les livraisons restent affichées ${ROADMAP_DELIVERED_DAYS} jours.`}
        actions={
          <>
            <Link href="/idees/nouvelle?depuis=/idees/feuille-de-route" className={buttonClass()}>
              Proposer une idée
            </Link>
          </>
        }
      />
      <IdeasNav current="/idees/feuille-de-route" manage={hasPermission(s.ctx, "feedback.manage")} />
      <Card className="mb-6 flex flex-wrap items-start gap-4">
        <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
          <FlaskConical className="h-5 w-5" aria-hidden />
        </span>
        <div className="min-w-56 flex-1">
          <p className="text-body font-semibold text-fg">
            Testeurs ALTAIR {tester && <Badge tone="success">vous en faites partie</Badge>}
          </p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            {tester
              ? "Vous êtes prévenu dans la cloche dès qu'une idée passe « En cours » : essayez-la et dites ce que vous en pensez dans ses commentaires."
              : "Essayez les nouveautés en premier : quand une idée passe « En cours », vous êtes prévenu et invité à donner votre avis avant tout le monde. Vous pouvez arrêter quand vous voulez."}
          </p>
        </div>
        <TesterForm on={tester} />
      </Card>
      <div className="grid gap-4 lg:grid-cols-3">
        {ROADMAP_COLUMNS.map((c) => {
          const items = cols[c.code];
          return (
            <section key={c.code} aria-labelledby={`col-${c.code}`} className="min-w-0">
              <h2 id={`col-${c.code}`} className="flex items-baseline gap-2 text-lead font-semibold text-fg">
                {c.title}
                <span className="text-xs font-normal text-muted">{items.length}</span>
              </h2>
              <p className="mb-3 mt-0.5 text-xs text-muted">{c.hint}</p>
              {!items.length ? (
                <p className="rounded-[var(--radius-card)] border border-dashed border-border-strong bg-surface/60 px-4 py-10 text-center text-sm text-muted">
                  Rien pour l&apos;instant.
                </p>
              ) : (
                <ul className="space-y-3">
                  {items.map((it) => (
                    <li key={it.id}>
                      <Card className="flex items-start gap-3 p-4!">
                        <VoteButton id={it.id} votes={it.votes} voted={it.myVote} disabled={c.code === "livree"} />
                        <div className="min-w-0 flex-1">
                          <IdeaLink id={it.id} number={it.number} title={it.title} />
                          <p className="mt-1 text-xs text-muted">
                            {moduleLabel(it.module)} · proposée par {it.authorName}
                            {c.code === "livree" && it.deliveredAt ? (
                              <>
                                {" "}
                                · livrée le {frDay(it.deliveredAt)}
                                {it.releaseVersion ? ` (v${it.releaseVersion})` : ""}
                              </>
                            ) : null}
                          </p>
                          {it.statusNote && <p className="mt-1 line-clamp-3 text-sm text-muted">{it.statusNote}</p>}
                        </div>
                      </Card>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}
