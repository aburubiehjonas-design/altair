import { Ensuite } from "@/components/ui/ensuite";
import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { PHONE_CARDS_TABLETTE, vide } from "@/components/ui/phone-cards";
import { unitCount } from "@/lib/format/quantite";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { pluriel } from "@/lib/format/pluriel";
import { formatEUR, formatUnitPrice, valuationLabel, type D, type Money } from "@/lib/finance";
import {
  comparableEstablishment,
  theoreticalGap,
  validatedInventories,
} from "@/lib/services/purchasing/theoretical-stock";
import { StockError } from "@/lib/services/purchasing/stock";
import {
  Alert,
  Card,
  CardTitle,
  EmptyState,
  PageHeader,
  Select,
  buttonClass,
  tableClass,
} from "@/components/ui/primitives";
import { FigureCard } from "@/components/finance/figure";
import { Pager } from "@/components/ui/pager";
import { loadScope } from "../../scope-data";

export const metadata: Metadata = { title: "Théorique / réel" };
const day = (d: string) => d.split("-").reverse().join("/");
const missing = <span className="text-xs text-muted">Donnée manquante</span>;
const q = (d: D | null, unit: string) => (d === null ? missing : unitCount(d, unit));
const eur = (m: Money | null) => (m === null ? missing : formatEUR(m));
/**
 * Lignes par page (audit Achats du 21/12/2026, ACH100-02) : 900 produits faisaient une page de 2,8 Mo et bloquaient un
 * téléphone lent 0,7 s. Les plus gros écarts restent en tête (tri par écart valorisé) ; « Tout afficher » garde la liste entière.
 */
const GAP_PAGE = 30;

export default async function GapPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("stock.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.auto
    ? await comparableEstablishment(
        s.ctx,
        scope.establishments.map((e) => e.id),
      )
    : scope.establishmentIds[0];
  const header = (
    <PageHeader
      eyebrow="ALTAIR Stocks"
      title="Théorique / réel"
      description="Entre deux inventaires, ALTAIR compare ce qui est vraiment sorti du stock avec ce que vos ventes et vos pertes expliquent. Le reste est l'écart inexpliqué, compté au prix de l'inventaire final. C'est une estimation de gestion : Pennylane reste la comptabilité officielle."
    />
  );
  if (!est)
    return (
      <>
        {header}
        <EmptyState title="Aucun établissement accessible" />
      </>
    );
  const invs = await validatedInventories(s.ctx, est);
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const closingId = invs.some((i) => i.id === one("fin")) ? one("fin") : invs[0]?.id;
  const closing = invs.find((i) => i.id === closingId);
  const openingCandidates = invs.filter((i) => closing && i.countDate < closing.countDate);
  const openingId = openingCandidates.some((i) => i.id === one("debut")) ? one("debut") : openingCandidates[0]?.id;
  // Inventaire initial demandé mais non antérieur à l'inventaire final : on le signale au lieu de le remplacer en silence.
  const askedOpening = invs.find((i) => i.id === one("debut"));
  const openingReplaced = !!askedOpening && askedOpening.id !== openingId;
  const form = (
    <form
      method="get"
      className="mb-6 flex flex-wrap items-end gap-2 max-sm:grid max-sm:grid-cols-2"
      aria-label="Choisir les inventaires"
    >
      {scope.establishments.length > 1 ? (
        <div className="max-sm:col-span-2">
          <label htmlFor="g-e" className="mb-1.5 block text-meta font-medium text-fg">
            Établissement
          </label>
          <Select id="g-e" name="e" defaultValue={est} className="h-9 text-meta">
            {scope.establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </div>
      ) : (
        <input type="hidden" name="e" value={est} />
      )}
      <div>
        <label htmlFor="g-a" className="mb-1.5 block text-meta font-medium text-fg">
          Inventaire initial
        </label>
        <Select id="g-a" name="debut" defaultValue={openingId} className="h-9 text-meta">
          {invs.map((i) => (
            <option key={i.id} value={i.id}>
              {day(i.countDate)}
              {i.label ? ` · ${i.label}` : ""}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <label htmlFor="g-b" className="mb-1.5 block text-meta font-medium text-fg">
          Inventaire final
        </label>
        <Select id="g-b" name="fin" defaultValue={closingId} className="h-9 text-meta">
          {invs.map((i) => (
            <option key={i.id} value={i.id}>
              {day(i.countDate)}
              {i.label ? ` · ${i.label}` : ""}
            </option>
          ))}
        </Select>
      </div>
      <button className={buttonClass("secondary", "sm") + " h-9"}>Comparer</button>
    </form>
  );
  if (invs.length >= 2 && closing && !openingCandidates.length) {
    return (
      <>
        {header}
        {form}
        <Alert tone="warning" title={`Aucun inventaire validé antérieur au ${day(closing.countDate)}`}>
          L&apos;inventaire final doit être postérieur à l&apos;inventaire initial : choisissez un inventaire final plus
          récent.
        </Alert>
      </>
    );
  }
  if (!openingId || !closingId) {
    return (
      <>
        {header}
        {form}
        <Card>
          <EmptyState
            title="Deux inventaires validés sont nécessaires"
            action={
              <LienIci href="/stocks/inventaires" className={buttonClass("secondary", "sm")}>
                Inventaires
              </LienIci>
            }
          >
            L&apos;écart se mesure entre deux comptages validés du même établissement.
          </EmptyState>
        </Card>
      </>
    );
  }
  let gap: Awaited<ReturnType<typeof theoreticalGap>>;
  try {
    gap = await theoreticalGap(s.ctx, openingId, closingId);
  } catch (e) {
    if (e instanceof StockError)
      return (
        <>
          {header}
          {form}
          <Alert tone="warning" title={e.message} />
        </>
      );
    throw e;
  }
  const f = gap.figures;
  const showAll = one("tout") === "1";
  const pages = Math.max(1, Math.ceil(gap.rows.length / GAP_PAGE));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(one("p")) || 1)));
  const rows = showAll ? gap.rows : gap.rows.slice((page - 1) * GAP_PAGE, page * GAP_PAGE);
  const link = (extra: Record<string, string>) => {
    const u = new URLSearchParams({ e: est, debut: gap.opening.id, fin: gap.closing.id, ...extra });
    return `/stocks/ecarts?${u.toString()}`;
  };
  return (
    <>
      {header}
      {form}
      {openingReplaced && closing && (
        <div className="mb-4">
          <Alert
            tone="info"
            title={`Inventaire initial du ${day(askedOpening!.countDate)} non antérieur à l'inventaire final du ${day(closing.countDate)} : comparaison depuis le ${day(gap.opening.countDate)}.`}
          />
        </div>
      )}
      <div className="mb-6 grid grid-cols-2 gap-2 sm:gap-4 lg:grid-cols-3">
        <FigureCard compact figure={f.actual} />
        <FigureCard compact figure={f.theoretical} />
        <FigureCard compact figure={f.lost} />
        <FigureCard compact figure={f.unexplained} emphasis />
        <FigureCard compact figure={f.coverage} />
        <FigureCard compact figure={gap.rotation.figure} />
      </div>
      <Ensuite telephone>
        <Card>
          <CardTitle
            hint={`Du ${day(gap.opening.countDate)} au ${day(gap.closing.countDate)} (${pluriel(gap.periodDays, "jour")}) · valorisation : ${valuationLabel(gap.method)} · tri par écart valorisé.`}
          >
            {gap.rows.length} produit{gap.rows.length > 1 ? "s" : ""}
          </CardTitle>
          {!gap.rows.length ? (
            <p className="text-sm text-muted">Aucun produit compté ni mouvement sur la période.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className={`${tableClass} ${PHONE_CARDS_TABLETTE}`}>
                <thead>
                  <tr>
                    <th>Produit</th>
                    <th className="text-right">Stock initial</th>
                    <th className="text-right">Entrées</th>
                    <th
                      className="text-right"
                      title="Transferts reçus moins transferts envoyés (inclus dans les entrées)"
                    >
                      dont transferts
                    </th>
                    <th className="text-right">Stock final</th>
                    <th className="text-right">Réel</th>
                    <th className="text-right">Pertes</th>
                    <th className="text-right">Théorique</th>
                    <th className="text-right">Écart inexpliqué</th>
                    <th className="text-right">Coût unitaire</th>
                    <th className="text-right">Écart valorisé</th>
                    <th className="text-right">Rotation</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.item.id} data-gap={r.item.name}>
                      <td>
                        <Link href={`/stocks/produits/${r.item.id}?e=${est}`} className="font-medium hover:text-accent">
                          {r.item.name}
                        </Link>
                        {r.warnings.length > 0 && (
                          <ul className="mt-0.5 text-xs text-warning">
                            {r.warnings.map((w) => (
                              <li key={w}>{w}</li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td data-label="Stock initial" className="num text-right">
                        {q(r.opening, r.item.unit)}
                      </td>
                      <td data-label="Entrées" className="num text-right">
                        {q(r.purchased, r.item.unit)}
                      </td>
                      <td
                        data-label="dont transferts"
                        className={`num text-right text-muted ${vide(r.transfers.isZero())}`}
                      >
                        {r.transfers.isZero() ? "—" : q(r.transfers, r.item.unit)}
                      </td>
                      <td data-label="Stock final" className="num text-right">
                        {/* Tour 87 : jamais compté à la fin = inconnu ; « 0 kg » et une consommation inventée s'affichaient. */}
                        {r.countedAtClose || !r.countedAtOpen ? q(r.closing, r.item.unit) : missing}
                      </td>
                      <td data-label="Réel" className="num text-right">
                        {r.uncountedAtClose ? missing : q(r.actual, r.item.unit)}
                      </td>
                      <td data-label="Pertes" className="num text-right">
                        {q(r.lost, r.item.unit)}
                      </td>
                      <td data-label="Théorique" className="num text-right">
                        <div className="min-w-0">
                          {r.covered ? (
                            q(r.theoretical, r.item.unit)
                          ) : (
                            <span className="text-xs text-muted">non couvert</span>
                          )}
                        </div>
                      </td>
                      <td
                        data-label="Écart inexpliqué"
                        className={`num text-right font-medium ${vide(!r.covered || r.uncountedAtClose)}`}
                      >
                        <div className="min-w-0">
                          {r.uncountedAtClose ? (
                            missing
                          ) : r.covered ? (
                            q(r.unexplained, r.item.unit)
                          ) : (
                            <span className="text-xs text-muted">—</span>
                          )}
                        </div>
                      </td>
                      <td data-label="Coût unitaire" className="num text-right text-muted">
                        {r.unitCost ? formatUnitPrice(r.unitCost.toDecimalPlaces(4)) : missing}
                      </td>
                      <td
                        data-label="Écart valorisé"
                        className={`num text-right ${vide(!r.covered || r.uncountedAtClose)}`}
                      >
                        <div className="min-w-0">
                          {r.uncountedAtClose ? (
                            missing
                          ) : r.covered ? (
                            eur(r.values.unexplained)
                          ) : (
                            <span className="text-xs text-muted">—</span>
                          )}
                        </div>
                      </td>
                      <td data-label="Rotation" className="num text-right text-muted">
                        {r.rotation && !r.uncountedAtClose
                          ? `${r.rotation.toString().replace(".", ",")} (${r.daysOfStock!.toString().replace(".", ",")} j)`
                          : missing}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <MotsDuTableau
                mots={{
                  Réel: "Ce qui est vraiment sorti du stock : stock initial + entrées − stock final.",
                  Pertes: "Ce que vous avez déclaré jeté, cassé ou perdu.",
                  Théorique: "Ce que vos ventes auraient dû consommer, d'après vos fiches techniques.",
                  "Écart inexpliqué":
                    "Ce qui est sorti du stock sans vente ni perte déclarée. Au-dessus de 0 : portions trop généreuses, repas du personnel, oubli, vol ou ventes pas encore importées.",
                  "Écart valorisé": "Le même écart, en euros.",
                  Rotation:
                    "Combien de fois le stock s'est renouvelé sur la période. Entre parenthèses, le nombre de jours que dure votre stock.",
                }}
              />
              <Pager
                className="mt-4"
                page={page}
                pages={pages}
                href={(n) => link(n > 1 ? { p: String(n) } : {})}
                all={
                  pages > 1 || showAll ? { href: link({ tout: "1" }), active: showAll, pagedHref: link({}) } : undefined
                }
              />
              <p className="mt-3 text-xs text-muted">
                Réel = stock initial + entrées (factures hors commande − avoirs, réceptions) − stock final. Inexpliqué =
                réel − pertes − théorique : positif, plus consommé qu&apos;attendu (portions, gaspillage non déclaré,
                vol, ventes non importées). Produit laissé vide à la fin : hors des totaux ; laissé vide au début : pris
                à 0. Théorique : composition actuelle des fiches appliquée aux ventes de la période. Estimation de
                gestion, Pennylane reste la comptabilité officielle.
              </p>
            </div>
          )}
        </Card>
      </Ensuite>
    </>
  );
}
