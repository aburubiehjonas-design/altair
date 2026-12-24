import { KeptSelect } from "@/components/ui/kept-select";
import { ProductPicker } from "@/components/purchasing/product-picker";
import { PHONE_CARDS } from "@/components/ui/phone-cards";
import { unitCount } from "@/lib/format/quantite";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  CLOSE_REASONS,
  EXPIRY_KINDS,
  expiryKindLabel,
  listExpiryLots,
  type ExpiryRow,
} from "@/lib/services/haccp/stock-expiry";
import { listItems } from "@/lib/services/purchasing/stock";
import { D } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import {
  Badge,
  Card,
  CardTitle,
  EmptyState,
  Input,
  Label,
  PageHeader,
  Select,
  buttonClass,
  tableClass,
} from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { loadScope } from "../../scope-data";
import { saveStockPreferencesAction } from "../preferences-actions";
import { addExpiryLotAction, closeExpiryLotAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Dates limites" };
const day = (d: string) => d.split("-").reverse().join("/");
const small = buttonClass("secondary", "sm") + " h-8 text-xs";

function stateBadge(r: ExpiryRow) {
  if (r.state === "perime")
    return (
      <Badge tone={r.lot.kind === "dlc" ? "danger" : "warning"}>
        {r.lot.kind === "dlc" ? "DLC dépassée" : "DDM dépassée"}
      </Badge>
    );
  if (r.state === "bientot")
    return <Badge tone="warning">{r.daysLeft === 0 ? "Aujourd'hui" : `Dans ${r.daysLeft} j`}</Badge>;
  if (r.state === "ecoule_probable") return <Badge>Probablement écoulé</Badge>;
  return <Badge tone="success">Dans {r.daysLeft} j</Badge>;
}

export default async function ExpiryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("stock.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishmentIds[0];
  const header = (
    <PageHeader
      eyebrow="ALTAIR Stocks"
      title="Dates limites"
      description="Les produits reçus avec une date limite : DLC (à ne jamais dépasser) ou DDM (à consommer de préférence avant, l'ancienne DLUO). Ce qu'il en reste est estimé : vérifiez toujours l'étiquette. Un produit à DLC dépassée ne doit pas être servi."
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
  const today = todayParis();
  const [data, items] = await Promise.all([
    listExpiryLots(s.ctx, est, today),
    canManage ? listItems(s.ctx) : Promise.resolve([]),
  ]);
  const urgent = data.rows.filter((r) => r.state === "perime" || r.state === "bientot");
  return (
    <>
      {header}
      <form method="get" className="mb-6 flex flex-wrap items-end gap-2">
        <div>
          <label htmlFor="d-e" className="mb-1.5 block text-meta font-medium text-fg">
            Établissement
          </label>
          <Select id="d-e" name="e" defaultValue={est} className="h-9 text-meta">
            {scope.establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </div>
        <SubmitOnChange />
        <button data-soc-fallback className={buttonClass("secondary", "sm") + " h-9"}>
          Afficher
        </button>
      </form>
      <div className="mb-6 grid grid-cols-2 gap-3 max-sm:[&>*]:p-4 max-sm:[&>*:last-child]:col-span-2 sm:grid-cols-3 sm:gap-4">
        <Card>
          <p className="text-xs text-muted">Dates dépassées</p>
          <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]">
            {data.rows.filter((r) => r.state === "perime").length}
          </p>
          <p className="mt-1 text-xs text-muted">Lots dont il resterait du stock (estimation)</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">À surveiller</p>
          <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]">
            {data.rows.filter((r) => r.state === "bientot").length}
          </p>
          <p className="mt-1 text-xs text-muted">
            {data.alertDays === 0
              ? "Date limite aujourd'hui"
              : `Date limite dans ${pluriel(data.alertDays, "jour")} ou moins`}
          </p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Lots suivis</p>
          <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]">{data.rows.length}</p>
          <p className="mt-1 text-xs text-muted">Non clos</p>
        </Card>
      </div>

      <Card className="mb-6">
        <CardTitle hint="Trié du plus urgent au moins urgent. « Probablement écoulé » : le stock actuel est couvert par des lots plus récents ; clôturez-le après vérification.">
          {urgent.length ? `${pluriel(urgent.length, "lot")} à traiter` : "Lots suivis"}
        </CardTitle>
        {!data.rows.length ? (
          <EmptyState title="Aucun lot avec date limite">
            Renseignez la DLC ou la DDM à la réception d&apos;une commande (Achats › Commandes), ou ajoutez un lot
            ci-dessous.
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className={`${tableClass} ${PHONE_CARDS}`}>
              <thead>
                <tr>
                  <th>Produit</th>
                  <th>Date limite</th>
                  <th>État</th>
                  <th className="text-right">Reçu</th>
                  <th className="text-right">Reste estimé</th>
                  <th>Réception</th>
                  <th>Lot</th>
                  {canManage && <th>Clore</th>}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.lot.id} id={`lot-${r.lot.id}`} data-expiry={r.item.name}>
                    <td>
                      <Link href={`/stocks/produits/${r.item.id}?e=${est}`} className="font-medium hover:text-accent">
                        {r.item.name}
                      </Link>
                    </td>
                    <td data-label="Date limite" className="num">
                      <div className="min-w-0 max-md:text-right">
                        <span className="text-xs text-muted">{expiryKindLabel(r.lot.kind)}</span> {day(r.lot.expiresOn)}
                      </div>
                    </td>
                    <td data-label="État">{stateBadge(r)}</td>
                    <td data-label="Reçu" className="num text-right">
                      {unitCount(r.lot.quantity, r.item.unit)}
                    </td>
                    <td data-label="Reste estimé" className="num text-right">
                      <div className="min-w-0 max-md:text-right">
                        {r.remaining === null ? (
                          <span
                            data-manque="Produit jamais compté, ou laissé vide au dernier inventaire : stock inconnu."
                            className="text-xs text-muted"
                            title="Produit jamais compté, ou laissé vide au dernier inventaire : stock inconnu"
                          >
                            Donnée manquante
                          </span>
                        ) : (
                          unitCount(r.remaining, r.item.unit)
                        )}
                      </div>
                    </td>
                    <td data-label="Réception" className="text-muted">
                      <div className="min-w-0 max-md:text-right">
                        {day(r.lot.receivedOn)}
                        {r.lot.orderLineId && <span className="ml-1 text-xs">commande</span>}
                      </div>
                    </td>
                    <td data-label="Lot" className="text-muted">
                      {r.lot.lotNumber ?? "—"}
                    </td>
                    {canManage && (
                      <td>
                        <div className="flex flex-wrap items-center gap-2">
                          <ActionForm
                            action={closeExpiryLotAction}
                            hidden={{ id: r.lot.id }}
                            submit="Clore"
                            pending="…"
                            confirm={`Clore ce lot de ${r.item.name} ? Il sort des dates limites et ne peut pas être rouvert.`}
                            className="flex items-center gap-1 space-y-0"
                            buttonClass={small}
                          >
                            <KeptSelect
                              name="reason"
                              aria-label={`Motif de clôture ${r.item.name}`}
                              defaultValue={r.state === "perime" ? "perte" : "ecoule"}
                              className="h-8 rounded-btn border border-border px-2 text-xs text-fg"
                            >
                              {CLOSE_REASONS.map((c) => (
                                <option key={c.code} value={c.code}>
                                  {c.label}
                                </option>
                              ))}
                            </KeptSelect>
                          </ActionForm>
                          {(r.state === "perime" || r.state === "bientot") && (
                            <Link
                              href={`/stocks/pertes?${new URLSearchParams({
                                e: est,
                                produit: r.item.id,
                                // Motif « DLC dépassée » : la perte clôt aussi le lot.
                                ...(r.state === "perime" ? { motif: "peremption" } : {}),
                                quantite: new D(r.remaining ?? r.lot.quantity).toFixed(4),
                              })}`}
                              className="text-xs text-accent hover:underline"
                            >
                              Déclarer une perte
                            </Link>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-xs text-muted">
          Clore un lot ne modifie pas le stock : un produit jeté se déclare en perte (motif « péremption ») pour sortir
          du stock.
        </p>
      </Card>

      {canManage && (
        <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
          <Card>
            <CardTitle hint="Pour une livraison sans bon de commande, ou une préparation maison étiquetée.">
              Ajouter un lot
            </CardTitle>
            {!items.length ? (
              <EmptyState title="Aucun produit">
                Aucun produit dans votre catalogue Achats pour l&apos;instant : ils apparaissent ici dès qu&apos;ils
                sont dans Commander.
              </EmptyState>
            ) : (
              <ActionForm
                action={addExpiryLotAction}
                uneFois
                hidden={{ establishmentId: est }}
                submit="Ajouter le lot"
                reset
                className="grid items-end gap-3 space-y-0 sm:grid-cols-3 [&>button]:h-10 sm:[&>[aria-live]]:col-span-3"
              >
                <div className="sm:col-span-3">
                  <Label htmlFor="x-item" required>
                    Produit
                  </Label>
                  <ProductPicker
                    id="x-item"
                    items={items.map((i) => ({ id: i.id, name: i.name, unit: i.unit }))}
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="x-kind" required>
                    Type de date
                  </Label>
                  <Select id="x-kind" name="kind" defaultValue="dlc">
                    {EXPIRY_KINDS.map((k) => (
                      <option key={k.code} value={k.code}>
                        {k.label} : {k.long}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="x-exp" required>
                    Date limite
                  </Label>
                  <Input id="x-exp" type="date" name="expiresOn" required />
                </div>
                <div>
                  <Label htmlFor="x-rec" required>
                    Reçu le
                  </Label>
                  <Input id="x-rec" type="date" name="receivedOn" defaultValue={today} max={today} required />
                </div>
                <div>
                  <Label htmlFor="x-qty" required>
                    Quantité reçue (unité de stock)
                  </Label>
                  <Input id="x-qty" name="quantity" inputMode="decimal" required />
                </div>
                <div>
                  <Label htmlFor="x-lot">N° de lot</Label>
                  <Input id="x-lot" name="lotNumber" maxLength={60} />
                </div>
              </ActionForm>
            )}
          </Card>
          <Card>
            <CardTitle hint="Préférence de l'établissement, pas une règle sanitaire.">
              Préavis de l&apos;alerte
            </CardTitle>
            <ActionForm
              action={saveStockPreferencesAction}
              hidden={{ establishmentId: est }}
              submit="Enregistrer"
              className="flex flex-wrap items-end gap-3 space-y-0"
            >
              <div>
                <label htmlFor="x-days" className="mb-1.5 block text-meta font-medium text-fg">
                  Jours avant la date limite (0 à 30)
                </label>
                <input
                  id="x-days"
                  name="expiryAlertDays"
                  defaultValue={data.alertDays}
                  inputMode="numeric"
                  className="h-10 w-full rounded-btn border border-border px-3 text-sm text-fg"
                />
              </div>
            </ActionForm>
            <p className="mt-2 text-xs text-muted">
              L&apos;alerte apparaît dans le centre d&apos;alertes et peut déclencher une automatisation (« Produit
              périmé ou proche de sa date limite »).
            </p>
          </Card>
        </div>
      )}
    </>
  );
}
