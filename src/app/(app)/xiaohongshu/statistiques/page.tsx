import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { requestNow } from "@/lib/request-now";
import { parisDay } from "@/lib/social/rules";
import { listXhsPosts, xhsFigures } from "@/lib/services/marketing/xiaohongshu-publications";
import { METRICS } from "@/lib/xiaohongshu/rules";
import { XhsThumb, xhsScope, xhsWhen, type SP } from "@/components/xiaohongshu/shared";
import { FigureCard } from "@/components/finance/figure";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, EmptyState, Input, Label, PageHeader, buttonClass } from "@/components/ui/primitives";
import { saveXhsStatsAction } from "../actions";

export const metadata: Metadata = { title: "Statistiques · Xiaohongshu" };
export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await requirePage("marketing.view");
  const { est, picker } = await xhsScope(s, await searchParams, "/xiaohongshu/statistiques");
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const now = requestNow(),
    today = parisDay(now);
  const { published } = await listXhsPosts(s.ctx, est.id, now);
  const manage = hasPermission(s.ctx, "marketing.manage");
  const figures = xhsFigures(published, { from: `${today.slice(0, 7)}-01`, to: today }, now);
  const month = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "Europe/Paris" }).format(
    now,
  );
  const done = published.filter((p) => METRICS.some((m) => p[m.code] !== null)).length;
  return (
    <>
      <PageHeader title="Statistiques" meta={`${est.name}, ${month}`} actions={picker} />
      <h2 className="sr-only">Chiffres du mois</h2>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {figures.map((f) => (
          <FigureCard key={f.key} figure={f} compact />
        ))}
      </div>
      <Card>
        <CardTitle>Recopier les chiffres</CardTitle>
        <p className="text-sm text-muted">
          {published.length > 0 &&
            `${done} publication${done > 1 ? "s" : ""} renseignée${done > 1 ? "s" : ""} sur ${published.length}. `}
          Xiaohongshu n&apos;ouvre pas ces chiffres aux logiciels : recopiez-les depuis l&apos;application, une fois par
          semaine.
          {manage && published.length > 0 && (
            <>
              {" "}
              Au-delà de 10 000, Xiaohongshu écrit <span lang="zh">1.2万</span>&nbsp;: cela veut dire 12 000.
            </>
          )}
        </p>
        {published.length ? (
          <ul className="mt-2 divide-y divide-border">
            {published.map((p) => (
              <li key={p.id} className="py-4" data-xhs-stats={p.id}>
                <div className="mb-3 flex items-center gap-3">
                  <XhsThumb mediaId={p.mediaIds[0]} />
                  <div className="min-w-0">
                    <p lang="zh" className="text-sm font-semibold wrap-anywhere">
                      {p.title}
                    </p>
                    <p className="text-sm text-muted">{p.label}</p>
                    <p className="text-sm text-muted">{xhsWhen(p.publishedAt ?? p.scheduledAt)}</p>
                  </div>
                </div>
                {manage ? (
                  <ActionForm
                    action={saveXhsStatsAction}
                    hidden={{ id: p.id }}
                    submit="Enregistrer"
                    buttonClass={buttonClass("secondary")}
                  >
                    <div className="grid max-w-2xl grid-cols-2 gap-3 sm:grid-cols-4">
                      {METRICS.map((m) => (
                        <div key={m.code}>
                          <Label htmlFor={`${p.id}-${m.code}`}>{m.label}</Label>
                          <Input
                            id={`${p.id}-${m.code}`}
                            name={m.code}
                            inputMode="numeric"
                            maxLength={12}
                            autoComplete="off"
                            defaultValue={p[m.code] ?? ""}
                            placeholder="Manquant"
                          />
                        </div>
                      ))}
                    </div>
                  </ActionForm>
                ) : (
                  <p className="text-sm">
                    {METRICS.map(
                      (m) => `${m.label} : ${p[m.code]?.toLocaleString("fr-FR") ?? "Donnée manquante"}`,
                    ).join(" · ")}
                  </p>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm">Aucune publication publiée ces 90 derniers jours.</p>
        )}
      </Card>
    </>
  );
}
