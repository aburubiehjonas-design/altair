import type { Metadata } from "next";
import Link from "next/link";
import { Megaphone, Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { RESULT_DAYS, rate, segmentLabel, suggestCampaigns } from "@/lib/marketing/rules";
import { listCampaigns, segmentCounts } from "@/lib/services/marketing/marketing";
import { todayParis } from "@/lib/web/scope";
import { Pager } from "@/components/ui/pager";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { nombre } from "@/lib/format/nombre";
import { pluriel } from "@/lib/format/pluriel";
import { pageDemandee } from "@/lib/social/photo-order";
import { lienEtablissement } from "@/lib/web/lien-etablissement";

export const metadata: Metadata = { title: "Newsletter" };
const stamp = (d: Date) =>
  d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", year: "numeric" });

export default async function MarketingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: true });
  const manage = hasPermission(s.ctx, "marketing.manage");
  const today = todayParis();
  const [{ rows, page, pages }, counts] = await Promise.all([
    listCampaigns(s.ctx, scope.selection, pageDemandee(sp.p)),
    scope.selection !== "all"
      ? segmentCounts(s.ctx, scope.selection, today)
      : scope.establishments.length === 1
        ? segmentCounts(s.ctx, scope.establishments[0]!.id, today)
        : Promise.resolve(null),
  ]);
  const est = scope.selection !== "all" ? scope.selection : null;
  return (
    <>
      <PageHeader
        eyebrow="Marketing · Newsletter"
        title="Newsletter"
        description="Écrivez à vos clients qui ont donné leur accord : menu de saison, soirée, événement, anniversaire. Chaque e-mail contient un lien de désabonnement. Gmail envoie environ 500 e-mails par jour."
        actions={
          manage ? (
            <Link
              href={lienEtablissement("/marketing/nouvelle", est)}
              className="inline-flex h-11 items-center gap-1.5 rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white lg:h-10"
            >
              <Plus className="h-4 w-4" aria-hidden />
              Nouvel envoi
            </Link>
          ) : undefined
        }
      />
      {counts && (
        <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Card>
            <p className="text-xs text-muted">Clients d&apos;accord pour l&apos;e-mail</p>
            <p className="num mb-1 mt-2 text-h2 font-bold leading-none tracking-[-0.035em] text-fg" data-consenting>
              {nombre(counts.accord ?? 0)}
            </p>
          </Card>
          <Card>
            <p className="text-xs text-muted">À faire revenir</p>
            <p className="num mb-1 mt-2 text-h2 font-bold leading-none tracking-[-0.035em] text-fg">
              {nombre(counts.inactifs ?? 0)}
            </p>
            <p className="text-xs text-muted">pas venus depuis 90 jours</p>
          </Card>
          <Card>
            <p className="text-xs text-muted">Anniversaires à venir</p>
            <p className="num mb-1 mt-2 text-h2 font-bold leading-none tracking-[-0.035em] text-fg">
              {nombre(counts.anniversaire ?? 0)}
            </p>
            <p className="text-xs text-muted">30 prochains jours</p>
          </Card>
          <Card>
            <p className="text-xs text-muted">Habitués</p>
            <p className="num mb-1 mt-2 text-h2 font-bold leading-none tracking-[-0.035em] text-fg">
              {nombre(counts.habitues ?? 0)}
            </p>
            <p className="text-xs text-muted">3 visites et plus</p>
          </Card>
        </div>
      )}
      {manage && counts && suggestCampaigns(counts).length > 0 && (
        <Card className="mb-4" data-suggestions>
          <h2 className="mb-1 text-body font-semibold text-fg">Campagnes suggérées aujourd&apos;hui</h2>
          <p className="mb-3 text-xs text-muted">
            Calculées automatiquement sur vos réservations, la fidélité et les anniversaires. Le message est pré-rempli
            : relisez-le, rien ne part sans vous.
          </p>
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {suggestCampaigns(counts).map(({ template: t, count }) => (
              <li key={t.code}>
                <Link
                  href={`/marketing/nouvelle?modele=${t.code}${scope.selection !== "all" ? `&e=${scope.selection}` : ""}`}
                  className="lift flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-2/60 p-3 text-sm"
                  data-suggestion={t.code}
                >
                  <span className="min-w-0">
                    <span className="block font-medium">{t.title}</span>
                    <span className="block text-xs text-muted">{segmentLabel(t.segment)}</span>
                  </span>
                  <span className="num shrink-0 text-right">
                    <span className="block font-semibold">{nombre(count)}</span>
                    <span className="block text-xs text-muted">{count >= 2 ? "clients" : "client"}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {rows.length === 0 ? (
        <EmptyState
          title="Aucune campagne pour l'instant"
          action={
            manage ? (
              <Link
                href={lienEtablissement("/marketing/nouvelle", est)}
                className="text-sm text-accent hover:underline"
              >
                Préparer une campagne
              </Link>
            ) : undefined
          }
        >
          Les clients donnent leur accord en cochant la case en réservant en ligne, ou vous le notez sur leur fiche
          (Clients). Sans accord, aucun e-mail promotionnel ne part. Ouvertures et clics ne sont mesurés que chez les
          clients qui l&apos;ont aussi accepté.
        </EmptyState>
      ) : (
        <Card className="overflow-hidden !p-0">
          <ul className="divide-y divide-border">
            {rows.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/marketing/${c.id}`}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-4 hover:bg-surface-2 sm:px-6"
                  data-campaign={c.title}
                >
                  <Megaphone className="h-5 w-5 shrink-0 text-muted" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 font-medium">{c.title}</span>
                    <span className="block text-xs text-muted">
                      {segmentLabel(c.segment)}
                      {scope.selection === "all" ? ` · ${c.establishment}` : ""}
                      {c.sentAt ? ` · envoyée le ${stamp(c.sentAt)} à ${pluriel(c.recipientsCount, "client")}` : ""}
                    </span>
                    {c.delivery?.failed ? (
                      <Badge tone="warning" className="mt-1">
                        {pluriel(c.delivery.failed, "e-mail non remis", "e-mails non remis")}
                      </Badge>
                    ) : null}
                  </span>
                  <Badge tone={c.delivery?.pending ? "warning" : c.status === "envoyee" ? "success" : "neutral"}>
                    {c.delivery?.pending ? "Envoi en cours" : c.status === "envoyee" ? "Envoyée" : "Brouillon"}
                  </Badge>
                  {c.results && (
                    <span className="w-full pl-8 text-xs" data-campaign-stats>
                      {c.results.measured > 0 &&
                        `${rate(c.results.opened, c.results.measured)} % d'ouverture · ${rate(c.results.clicked, c.results.measured)} % de clics · ${pluriel(c.results.bookedAfterClick, "réservation")} après un clic · `}
                      {pluriel(c.results.bookings, "réservation")}
                      {c.results.walkIns
                        ? ` · ${pluriel(c.results.walkIns, "client revenu", "clients revenus")} sans réserver`
                        : ""}
                      {c.results.groupRequests ? ` · ${pluriel(c.results.groupRequests, "demande")} de groupe` : ""} en{" "}
                      {RESULT_DAYS} jours · {pluriel(c.results.unsubscribed, "désabonnement")}
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Pager
        page={page}
        pages={pages}
        label="Pages des newsletters"
        className="mt-4"
        href={(n) => {
          const lien = lienEtablissement("/marketing", est);
          return n > 1 ? `${lien}${lien.includes("?") ? "&" : "?"}p=${n}` : lien;
        }}
      />
    </>
  );
}
