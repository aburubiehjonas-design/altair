import { unitCount } from "@/lib/format/quantite";
import { requireCentralPurchasingPage } from "@/lib/purchasing/central-guard";
import type { Metadata } from "next";
import { pluriel } from "@/lib/format/pluriel";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { formatEUR } from "@/lib/finance";
import { stockRotation, type RotationRow } from "@/lib/services/purchasing/theoretical-stock";
import { todayParis } from "@/lib/web/scope";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  EmptyState,
  Label,
  PageHeader,
  Select,
  buttonClass,
  tableClass,
} from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { FigureCard } from "@/components/finance/figure";
import { loadScope } from "../../scope-data";
import { saveRotationAction } from "./actions";
import { Pager } from "@/components/ui/pager";
import { PhoneFold } from "@/components/ui/phone-fold";
import { PHONE_CARDS_TROIS, vide } from "@/components/ui/phone-cards";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Rotation du stock" };
const day = (d: string) => d.split("-").reverse().join("/");
/** Produits par page : 210 lignes faisaient 15 500 px au téléphone (C03-022). */
const PAGE = 30;
const missing = <span className="text-xs text-muted">Donnée manquante</span>;
const STATE: Record<RotationRow["state"], React.ReactNode> = {
  ok: <Badge tone="success">OK</Badge>,
  surstock: <Badge tone="warning">Surstock</Badge>,
  dormant: <Badge tone="warning">Stock dormant</Badge>,
  non_couvert: <Badge>Non couvert</Badge>,
  missing: <Badge>Donnée manquante</Badge>,
};

export default async function RotationPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // La garde du layout ne suffit pas : Next.js rend la page en parallèle et enverrait ses données avant la redirection.
  await requireCentralPurchasingPage();
  const s = await requirePage("stock.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishmentIds[0];
  const header = (
    <PageHeader
      eyebrow="ALTAIR Stocks"
      title="Rotation du stock"
      description="Combien de jours chaque produit peut tenir, au rythme de vos dernières ventes. Avec un seuil de surstock, cette page signale les produits en trop ; sans seuil, rien n'est signalé."
    />
  );
  if (!est)
    return (
      <>
        {header}
        <EmptyState title="Aucun établissement accessible" />
      </>
    );
  const canManage = hasPermission(s.ctx, "stock.manage");
  const r = await stockRotation(s.ctx, est, todayParis());
  const pages = Math.max(1, Math.ceil(r.rows.length / PAGE));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(sp.p)) || 1));
  const surstock = r.rows.filter((x) => x.state === "surstock").length,
    dormant = r.rows.filter((x) => x.state === "dormant").length;
  // Un « 0 » ne se dit que si des produits ont vraiment été calculés : sans stock compté ni vente, la donnée manque (C03-249).
  const inconnus = r.rows.filter((x) => x.state === "missing" || x.state === "non_couvert").length;
  const rienCalcule = inconnus === r.rows.length;
  const horsCalcul = !rienCalcule && inconnus > 0 ? ` · ${pluriel(inconnus, "produit")} hors calcul` : "";
  return (
    <>
      {header}
      {scope.establishments.length > 1 && (
        <form method="get" className="mb-6 flex flex-wrap items-end gap-2">
          <div>
            <label htmlFor="r-e" className="mb-1.5 block text-meta font-medium text-fg">
              Établissement
            </label>
            <Select id="r-e" name="e" defaultValue={est} className="h-10 text-sm">
              {scope.establishments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </Select>
          </div>
          <SubmitOnChange />
          <button data-soc-fallback className={buttonClass("secondary", "sm") + " h-10"}>
            Afficher
          </button>
        </form>
      )}
      <div className="space-y-3">
        {r.warnings.map((w) => (
          <Alert key={w} tone="info" title={w} />
        ))}
        {!r.alertable && !r.stale && r.detailedSales && r.coverage.value !== null && (
          <Alert
            tone="warning"
            title="Couverture des ventes par les fiches inférieure à 80 % : les jours de couverture sont surestimés, aucune alerte de surstock n'est émise."
          />
        )}
      </div>
      <h2 className="sr-only">Vue d&apos;ensemble</h2>
      <div className="my-6 grid gap-4 sm:grid-cols-3">
        <FigureCard figure={r.coverage} />
        <Card>
          <p className="text-xs text-muted">Produits en surstock</p>
          <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]">
            {r.settings.overstockDays === null && !r.rows.some((x) => x.threshold !== null) ? (
              "Aucun seuil"
            ) : rienCalcule ? (
              <Manque />
            ) : (
              surstock
            )}
          </p>
          <p className="mt-1 text-xs text-muted">Plus de jours de stock que votre réglage{horsCalcul}</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Stocks dormants</p>
          <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]">
            {rienCalcule ? <Manque /> : dormant}
          </p>
          <p className="mt-1 text-xs text-muted">
            Stock positif, aucune consommation théorique sur {r.days} jours{horsCalcul}
          </p>
        </Card>
      </div>

      <PhoneFold label="Réglages de l'établissement" className="max-sm:mb-6">
        <Card className="mb-6">
          <CardTitle hint="Seuil vide = aucune alerte de surstock (aucun seuil n'est inventé). Un seuil propre à un produit se règle dans Seuils de stock.">
            Réglages de l&apos;établissement
          </CardTitle>
          {canManage ? (
            <ActionForm
              action={saveRotationAction}
              hidden={{ establishmentId: est }}
              lus={{
                overstockDays: String(r.settings.overstockDays ?? ""),
                lookbackDays: String(r.settings.lookbackDays),
              }}
              submit="Enregistrer les réglages"
              className="flex flex-wrap items-end gap-3 space-y-0"
            >
              <div>
                <Label
                  htmlFor="r-over"
                  aide="Cette page signale un produit quand son stock dure plus longtemps que ce nombre de jours. Vide : rien n'est signalé."
                >
                  Trop de stock au-delà de (jours)
                </Label>
                <input
                  id="r-over"
                  name="overstockDays"
                  defaultValue={r.settings.overstockDays ?? ""}
                  inputMode="numeric"
                  placeholder="Aucun"
                  className="h-10 w-full rounded-btn border border-border bg-field px-3 text-sm text-fg shadow-xs placeholder:text-muted sm:w-56"
                />
              </div>
              <div>
                <Label
                  htmlFor="r-look"
                  aide="ALTAIR regarde ce que vous avez utilisé sur ces jours pour dire combien de temps dure le stock."
                >
                  Consommation calculée sur (jours)
                </Label>
                <input
                  id="r-look"
                  name="lookbackDays"
                  defaultValue={r.settings.lookbackDays}
                  inputMode="numeric"
                  className="h-10 w-full rounded-btn border border-border bg-field px-3 text-sm text-fg shadow-xs placeholder:text-muted sm:w-56"
                />
              </div>
            </ActionForm>
          ) : (
            <p className="text-sm text-muted">
              Alerte de trop de stock :{" "}
              {r.settings.overstockDays === null ? "aucun" : `${r.settings.overstockDays} jours`} · consommation
              calculée sur {r.settings.lookbackDays} jours.
            </p>
          )}
        </Card>
      </PhoneFold>

      <Card>
        <CardTitle
          hint={`Consommation du ${day(r.period.from)} au ${day(r.period.to)} (${r.days} jours) · ${r.mention}`}
        >
          {r.rows.length} produit{r.rows.length > 1 ? "s" : ""}
        </CardTitle>
        {!r.rows.length ? (
          <EmptyState title="Aucun produit">Aucun stock n&apos;a encore été compté.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table
              className={`${tableClass} ${PHONE_CARDS_TROIS} [&_th.text-right]:text-right max-md:[&_td:has(>span.text-muted:not(.rounded-full))]:col-span-2`}
            >
              <thead>
                <tr>
                  <th>Produit</th>
                  <th className="text-right">Stock</th>
                  <th className="text-right">Conso. théorique / jour</th>
                  <th className="text-right">Jours de couverture</th>
                  <th className="text-right">Seuil</th>
                  <th className="text-right">Valeur HT</th>
                  <th>État</th>
                </tr>
              </thead>
              <tbody>
                {r.rows.slice((page - 1) * PAGE, page * PAGE).map((x) => (
                  <tr key={x.row.item.id} data-rotation={x.row.item.name}>
                    <td className="min-w-40">
                      <Link
                        href={`/stocks/produits/${x.row.item.id}?e=${est}`}
                        className="font-medium hover:text-accent"
                      >
                        {x.row.item.name}
                      </Link>
                    </td>
                    <td data-label="Stock" className="num text-right md:whitespace-nowrap">
                      {x.stock === null ? (
                        missing
                      ) : (
                        <span
                          title={
                            x.stockSource === "theorique"
                              ? "Stock théorique (stock en continu − ventes × fiches)"
                              : "Stock en continu (dernier inventaire + entrées − pertes)"
                          }
                        >
                          {unitCount(x.stock, x.row.item.unit)}
                          {x.stockSource === "theorique" && <span className="ml-1 text-xs text-muted">théo.</span>}
                        </span>
                      )}
                    </td>
                    <td
                      data-label="Conso. théorique / jour"
                      className={`num text-right ${vide(x.state === "non_couvert")}`}
                    >
                      {x.state === "non_couvert" ? (
                        <span className="text-xs text-muted">non couvert</span>
                      ) : x.daily === null ? (
                        missing
                      ) : (
                        unitCount(x.daily, x.row.item.unit)
                      )}
                    </td>
                    <td
                      data-label="Jours de couverture"
                      className={`num text-right font-medium ${vide(x.state === "non_couvert")}`}
                    >
                      {x.state === "dormant" ? (
                        <span className="text-xs font-normal text-muted">aucune consommation théorique</span>
                      ) : x.state === "non_couvert" ? (
                        <span className="text-xs font-normal text-muted">non couvert</span>
                      ) : x.days === null ? (
                        missing
                      ) : (
                        `${x.days.toString().replace(".", ",")} j`
                      )}
                    </td>
                    <td data-label="Seuil" className={`num text-right text-muted ${vide(x.threshold === null)}`}>
                      {x.threshold === null ? "—" : `${x.threshold} j`}
                    </td>
                    <td data-label="Valeur HT" className={`num text-right ${vide(!x.row.value)}`}>
                      {x.row.value ? formatEUR(x.row.value) : "—"}
                    </td>
                    <td data-label="État">{STATE[x.state]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={page} pages={pages} href={(p) => `/stocks/rotation?e=${est}&p=${p}`} />
            <p className="mt-3 text-xs text-muted">
              Jours de couverture = stock (théorique s&apos;il est connu, sinon compté) ÷ consommation théorique moyenne
              par jour, arrondis à 0,1. « Non couvert » : aucune fiche associée à un produit vendu n&apos;utilise ce
              produit. Rotation entre deux inventaires : onglet Théorique / réel.
            </p>
          </div>
        )}
      </Card>
    </>
  );
}

const Manque = () => <span className="text-base font-semibold tracking-normal text-muted">Donnée manquante</span>;
