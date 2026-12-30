import { PHONE_CARDS_TROIS, vide } from "@/components/ui/phone-cards";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { listTrackedItems } from "@/lib/services/purchasing/purchases-analyse";
import { organizationPriceRises } from "@/lib/services/purchasing/price-rises";
import { EXPENSE_CATEGORIES, fmtThreshold, formatUnitPrice, hasNoRise } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { ChangeBadge } from "@/components/purchases/change-badge";
import { FigureInline } from "@/components/finance/figure";
import { Button, Card, CardTitle, EmptyState, Input, PageHeader, tableClass } from "@/components/ui/primitives";
import { Pager } from "@/components/ui/pager";
import { pageParam, param } from "@/lib/web/params";
import { trouveMots } from "@/lib/format/sans-accent";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Historique des prix" };
const day = (d: string) => d.split("-").reverse().join("/");
/** 20 articles par page (C03-022, C03-073) : 97 articles faisaient 31 000 px au téléphone. */
const PAGE = 20;

export default async function PricesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.view");
  const sp = await searchParams;
  const q = param(sp.q).trim();
  const [tracked, rises] = await Promise.all([listTrackedItems(s.ctx), organizationPriceRises(s.ctx, todayParis())]);
  const { control } = rises;
  const items = q ? tracked.filter((i) => trouveMots(`${i.name} ${i.last.supplier ?? ""}`, q)) : tracked;
  const pages = Math.max(1, Math.ceil(items.length / PAGE));
  const page = pageParam(sp.p, pages);
  const shown = items.slice((page - 1) * PAGE, page * PAGE);
  const threshold = control.riseThresholdPct;
  const rising = rises.rows.filter((r) => r.alert);
  const hint = `Hausse de plus de ${fmtThreshold(threshold)} % sur ${control.riseWindowDays} jours`;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Historique des prix"
        description={
          <>
            Prix unitaires HT relevés sur les factures, réceptions et mercuriales. « Dernier achat » compare les deux
            derniers prix payés ; « Sur la fenêtre » compare au prix connu il y a {control.riseWindowDays} jours (seuil{" "}
            {fmtThreshold(threshold)} %,{" "}
            <LienIci href="/achats/reglages" className="underline">
              réglable
            </LienIci>
            ).{rises.differents && " Certains restaurants ont un autre seuil : leurs alertes le suivent."} L&apos;impact
            annuel est une estimation de gestion, pas un résultat comptable.
          </>
        }
        actions={
          <div className="flex items-center gap-3">
            <LienIci
              href="/achats/prix/pennylane"
              className="inline-flex h-10 items-center justify-center rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
            >
              Prix depuis Pennylane
            </LienIci>
            <Link
              href={isCentralPurchasing(s.user) ? "/achats" : "/achats/mercuriales"}
              className="text-sm text-muted hover:text-fg"
            >
              ← {isCentralPurchasing(s.user) ? "Achats" : "Mercuriales"}
            </Link>
          </div>
        }
      />
      {rising.length > 0 && (
        <Card className="mb-6 border-danger/25">
          <CardTitle
            hint={hint}
            action={
              <Link href="/achats/prix/hausses" className="text-sm font-semibold text-accent hover:underline">
                Impact et négociation →
              </Link>
            }
          >
            {pluriel(rising.length, "article")} en hausse
          </CardTitle>
          <ul className="flex flex-wrap gap-2">
            {rising.map((r) => (
              <li key={r.item.id}>
                <Link
                  href={`/achats/prix/${r.item.id}`}
                  className="inline-flex items-center gap-2 rounded-btn border border-border bg-surface px-3 py-1.5 text-sm shadow-xs hover:border-border-strong hover:bg-surface-2"
                >
                  {r.item.name} <ChangeBadge pct={r.measure.pct?.toFixed(1) ?? null} thresholdPct={threshold} />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card>
        <CardTitle
          hint={
            q
              ? `${items.length} sur ${pluriel(tracked.length, "article suivi")}`
              : pluriel(tracked.length, "article suivi")
          }
        >
          Articles
        </CardTitle>
        {tracked.length > PAGE && (
          <form method="get" className="mb-4 flex max-w-xl gap-2" role="search">
            <Input
              name="q"
              type="search"
              defaultValue={q}
              placeholder="Article ou fournisseur"
              aria-label="Rechercher un article"
            />
            <Button type="submit" variant="secondary" className="shrink-0">
              Rechercher
            </Button>
          </form>
        )}
        {tracked.length > 0 && !items.length ? (
          <EmptyState title="Aucun article trouvé">
            <Link href="/achats/prix" className="underline">
              Voir tous les articles
            </Link>
          </EmptyState>
        ) : !items.length ? (
          <EmptyState title="Aucun prix relevé">
            Il se remplit tout seul à chaque livraison reçue et à chaque facture.
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className={`${tableClass} ${PHONE_CARDS_TROIS} md:max-xl:[&_td]:px-1.5 md:max-xl:[&_th]:px-1.5`}>
              <thead>
                <tr>
                  <th>Article</th>
                  <th className="text-right">Dernier prix HT</th>
                  <th>Fournisseur, date</th>
                  <th className="text-right">Précédent</th>
                  <th className="text-right">Dernier achat</th>
                  <th className="text-right">Sur {control.riseWindowDays} jours</th>
                  <th className="text-right">Impact annuel</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((i) => {
                  const r = rises.byItem.get(i.itemId);
                  return (
                    <tr key={i.itemId}>
                      <td>
                        <Link href={`/achats/prix/${i.itemId}`} className="group block min-w-32" title={i.name}>
                          <span className="line-clamp-2 break-words font-medium group-hover:text-accent">{i.name}</span>
                          <span className="block text-xs text-muted">
                            {EXPENSE_CATEGORIES.find((c) => c.code === i.category)?.label}
                          </span>
                        </Link>
                      </td>
                      <td className="num text-right md:whitespace-nowrap" data-label="Dernier prix HT">
                        {formatUnitPrice(i.last.price)} / {i.unit}
                      </td>
                      <td className="case-large text-xs" data-label="Fournisseur, date">
                        <span className="min-w-0">
                          <span className="line-clamp-2 break-words" title={i.last.supplier ?? undefined}>
                            {i.last.supplier}
                          </span>
                          <span className="block text-muted">
                            {day(i.last.date)} · {pluriel(i.purchases, "relevé")}
                          </span>
                        </span>
                      </td>
                      <td
                        className={`num text-right text-muted whitespace-nowrap ${vide(!i.previous)}`}
                        data-label="Précédent"
                      >
                        {i.previous ? formatUnitPrice(i.previous.price) : "—"}
                      </td>
                      <td className={`text-right ${vide(i.changePct === null)}`} data-label="Dernier achat">
                        <ChangeBadge pct={i.changePct} thresholdPct={threshold} />
                      </td>
                      <td
                        className={`text-right ${vide(!r?.measure.pct)}`}
                        title={r?.measure.method}
                        data-label={`Sur ${control.riseWindowDays} jours`}
                      >
                        {r ? (
                          <ChangeBadge pct={r.measure.pct?.toFixed(1) ?? null} thresholdPct={threshold} />
                        ) : (
                          <span className="text-xs text-muted">Donnée manquante</span>
                        )}
                      </td>
                      <td
                        className={`case-ligne text-right whitespace-nowrap ${vide(!!r && hasNoRise(r.measure))}`}
                        data-label="Impact annuel"
                      >
                        {r && hasNoRise(r.measure) ? (
                          <span className="text-muted">—</span>
                        ) : r ? (
                          <FigureInline figure={r.impact} prefix="+" />
                        ) : (
                          <span className="text-xs text-muted">Donnée manquante</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Pager
              page={page}
              pages={pages}
              href={(p) => `/achats/prix?${new URLSearchParams({ ...(q ? { q } : {}), p: String(p) })}`}
            />
          </div>
        )}
      </Card>
    </>
  );
}
