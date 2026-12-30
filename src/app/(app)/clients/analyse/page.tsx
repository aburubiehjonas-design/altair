import { PhoneFold } from "@/components/ui/phone-fold";
import type { Metadata } from "next";
import Link from "next/link";
import { Mail, Star } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { customerAnalysis } from "@/lib/services/reservations/customer-analytics";
import { todayParis } from "@/lib/web/scope";
import { FigureCard, FigureInline } from "@/components/finance/figure";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { MoisChart } from "./mois-chart";
import { PhoneMore } from "@/components/ui/phone-more";
import { loadScope } from "../../scope-data";
import { nombre } from "@/lib/format/nombre";
import { pluriel } from "@/lib/format/pluriel";
import { lienEtablissement } from "@/lib/web/lien-etablissement";
import { dateFr } from "@/lib/format/premier-du-mois";

export const metadata: Metadata = { title: "Analyse de la clientèle" };
const DAY = dateFr({ timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
const MONTH = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", month: "short", year: "2-digit" });
const fmt = (iso: string) => DAY.format(new Date(`${iso}T12:00:00Z`));
const monthLabel = (m: string) => MONTH.format(new Date(`${m}-15T12:00:00Z`));

export default async function CustomerAnalysisPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("customers.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: true });
  const a = await customerAnalysis(s.ctx, scope.selection, todayParis());
  const f = a.figures;
  const order = ["active", "new", "returning", "frequency", "gap", "noShow", "identified", "value"].filter((k) => f[k]);
  const canCampaign = hasPermission(s.ctx, "marketing.manage");
  return (
    <>
      <PageHeader
        eyebrow="Marketing · Clients"
        title="Analyse de la clientèle"
        description={`Sur les ${a.days} derniers jours (${fmt(a.period.from)} → ${fmt(a.period.to)}), calculée automatiquement sur les réservations rattachées aux fiches clients${f.identified ? " et croisée avec les ventes importées" : ""}. Aucune saisie.`}
      />
      <h2 className="sr-only">Chiffres clés</h2>
      <div className="mb-6 grid grid-cols-2 gap-2 sm:gap-4 xl:grid-cols-4">
        {order.map((k) => (
          <FigureCard key={k} figure={f[k]!} compact />
        ))}
      </div>

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
        <Card className="min-w-0">
          <CardTitle hint="Clients identifiés, valeurs estimées">Nouveaux clients et clients de retour</CardTitle>
          <MoisChart mois={a.monthly} />
          <PhoneFold label="Chiffres mois par mois">
            <div className="overflow-x-auto">
              <table
                className="w-full border-separate border-spacing-0 text-sm [&_tbody_tr:hover_td]:bg-surface-2/50 [&_tbody_tr:last-child_td]:border-b-0 [&_td]:border-b [&_td]:border-border/70 [&_th:first-child]:rounded-l-lg [&_th:last-child]:rounded-r-lg [&_th]:border-b [&_th]:border-border [&_th]:bg-surface-2/70"
                data-monthly
              >
                <thead>
                  <tr className="text-left text-xs text-muted">
                    <th className="px-3 py-2.5 font-semibold">Mois</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Nouveaux</th>
                    <th className="px-3 py-2.5 text-right font-semibold">De retour</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Visites</th>
                  </tr>
                </thead>
                <tbody>
                  {a.monthly.map((m) => (
                    <tr key={m.month}>
                      <td className="whitespace-nowrap px-3 py-2 first-letter:uppercase">{monthLabel(m.month)}</td>
                      <td className="px-3 py-2 text-right">
                        <FigureInline figure={m.newClients} estimate={false} />
                      </td>
                      <td className="px-3 py-2 text-right">
                        <FigureInline figure={m.returningClients} estimate={false} />
                      </td>
                      <td className="px-3 py-2 text-right">
                        <FigureInline figure={m.visits} estimate={false} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </PhoneFold>
        </Card>

        <div className="grid min-w-0 gap-6">
          <Card className="min-w-0" data-at-risk>
            <CardTitle
              hint="3 visites ou plus, pas revenus depuis 90 jours, sans réservation ni groupe à venir"
              action={
                canCampaign && a.atRisk.length > 0 ? (
                  <Link
                    href={lienEtablissement(
                      "/marketing/nouvelle?modele=inactifs",
                      scope.selection === "all" ? null : scope.selection,
                    )}
                    className="whitespace-nowrap text-sm text-accent hover:underline"
                  >
                    Préparer une campagne
                  </Link>
                ) : undefined
              }
            >
              Habitués à faire revenir
            </CardTitle>
            {a.atRiskTotal > a.atRisk.length && (
              <p className="mb-2 text-xs text-muted" data-at-risk-total>
                {nombre(a.atRisk.length)} habitués affichés sur {nombre(a.atRiskTotal)}, les derniers venus
                d&apos;abord.
              </p>
            )}
            {a.regulars === 0 ? (
              <EmptyState title="Pas encore d'habitué">
                Aucun client n&apos;est encore venu 3 fois avec une réservation : la liste se remplira toute seule.
              </EmptyState>
            ) : a.atRisk.length === 0 ? (
              <EmptyState title="Aucun habitué perdu de vue">
                Tous les clients venus 3 fois ou plus sont revenus ces 90 derniers jours, ou ont déjà prévu de revenir.
              </EmptyState>
            ) : (
              <PhoneMore count={a.atRisk.length} step={10} partout>
                <ul className="divide-y divide-border">
                  {a.atRisk.map((c) => (
                    <li key={c.customerId}>
                      <Link
                        href={`/clients/${c.customerId}`}
                        className="flex flex-wrap items-center gap-2 py-2.5 text-sm hover:text-accent"
                      >
                        {/* Largeur minimale : sans elle, le nom s'écrivait une lettre par ligne au téléphone (C04-199). */}
                        <span className="min-w-0 flex-1 basis-40 font-medium wrap-break-word">
                          {c.name}
                          {c.vip && <Star className="ml-1 inline h-3.5 w-3.5 text-accent" aria-label="VIP" />}
                        </span>
                        <span className="text-xs text-muted">
                          {c.visits} visites · dernière le {fmt(c.lastVisit)}
                        </span>
                        {c.reachable ? (
                          <Badge tone="success">
                            <Mail className="mr-0.5 inline h-3.5 w-3.5" aria-hidden />
                            joignable
                          </Badge>
                        ) : (
                          <Badge tone="neutral">sans accord e-mail</Badge>
                        )}
                      </Link>
                    </li>
                  ))}
                </ul>
              </PhoneMore>
            )}
          </Card>

          <Card className="min-w-0" data-top-clients>
            <CardTitle hint="Visites honorées sur 12 mois">Meilleurs clients</CardTitle>
            {a.top.length === 0 ? (
              <EmptyState title="Pas encore de client identifié">
                Les clients apparaissent dès qu&apos;une réservation rattachée à leur fiche est honorée.
              </EmptyState>
            ) : (
              <PhoneMore count={a.top.length} step={10} partout>
                <ul className="divide-y divide-border">
                  {a.top.map((c, i) => (
                    <li key={c.customerId}>
                      <Link
                        href={`/clients/${c.customerId}`}
                        className="flex items-center gap-2 py-2.5 text-sm hover:text-accent"
                      >
                        <span className="num w-6 text-muted">{i + 1}.</span>
                        <span className="min-w-0 flex-1 truncate font-medium">
                          {c.name}
                          {c.vip && <Star className="ml-1 inline h-3.5 w-3.5 text-accent" aria-label="VIP" />}
                        </span>
                        <span className="text-xs text-muted">
                          {pluriel(c.visitsInWindow, "visite")} · {c.coversInWindow} couv.
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </PhoneMore>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
