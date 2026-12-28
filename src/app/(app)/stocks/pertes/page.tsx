import { Pager } from "@/components/ui/pager";
import { pageParam } from "@/lib/web/params";
import { unitCount } from "@/lib/format/quantite";
import { PHONE_CARDS_TROIS } from "@/components/ui/phone-cards";
import type { Metadata } from "next";
import { lossUnits } from "@/lib/purchasing/loss-units";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { LOSS_REASONS } from "@/lib/services/purchasing/products-commun";
import { listLosses } from "@/lib/services/purchasing/stocks-pertes";
import { listItems } from "@/lib/services/purchasing/stock";
import { itemDisplayPhotos } from "@/lib/services/purchasing/product-photo-library";
import { productImage } from "@/lib/purchasing/product-images";
import { Money, formatEUR, formatQuantity } from "@/lib/finance";
import { serviceDay } from "@/lib/team/clock";
import { Alert, Badge, EmptyState } from "@/components/ui/primitives";
import { ModalButton } from "@/components/ui/modal-button";
import { ModuleHeader, ProductThumb } from "@/components/purchasing/module-header";
import { StatusTabs } from "@/components/purchasing/status-tabs";
import { ScopeFilter } from "@/components/shell/period-filter";
import { FirstProducts } from "@/components/purchasing/first-products";
import { loadScope } from "../../scope-data";
import { CancelLossForm, LossForm } from "../loss-forms";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Déclarations" };
const day = (d: string) => d.split("-").reverse().join("/");
/** Libellés des onglets (« DLC dépassée » pour la péremption, comme sur les écrans de référence du porteur). */
const TAB_LABEL: Record<string, string> = {
  peremption: "DLC dépassée",
  repas_personnel: "Repas personnel",
  offert: "Offert client",
};
const reasonLabel = (c: string) => TAB_LABEL[c] ?? LOSS_REASONS.find((r) => r.code === c)?.label ?? c;
/** Déclarations par page : une longue liste devenait interminable au téléphone. */
const PAGE = 30;
const MAIN = ["casse", "peremption", "repas_personnel", "offert"];

/**
 * Déclarations (pertes, v0.208) : onglets par motif avec leur nombre, liste des déclarations, « Nouvelle déclaration » en fenêtre.
 * Chaque perte sort du stock et est valorisée au dernier prix connu ; elle ne s'ajoute pas aux charges (achats déjà comptés).
 */
export default async function LossesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("stock.view");
  const sp = await searchParams;
  // La nuit du 1er, la liste s'ouvre sur le mois du service qui finit : la perte juste notée s'y voit (C11-173).
  const scope = await loadScope(s.ctx, sp, { today: serviceDay(new Date()) });
  const preItem = typeof sp.produit === "string" ? sp.produit : undefined;
  const preQuantity =
    typeof sp.quantite === "string" && /^\d{1,9}(\.\d{1,4})?$/.test(sp.quantite)
      ? formatQuantity(sp.quantite)
      : undefined;
  const canManage = hasPermission(s.ctx, "stock.manage");
  const [losses, items, own] = await Promise.all([
    listLosses(s.ctx, scope.establishmentIds, scope.period),
    canManage ? listItems(s.ctx) : [],
    itemDisplayPhotos(s.ctx),
  ]);
  const motif = typeof sp.motif === "string" && LOSS_REASONS.some((r) => r.code === sp.motif) ? sp.motif : "";
  const live = losses.rows.filter((r) => !r.loss.cancelledAt);
  const count = (c: string) => live.filter((r) => r.loss.reason === c).length;
  const tabs = [...MAIN, ...LOSS_REASONS.map((r) => r.code).filter((c) => !MAIN.includes(c) && count(c) > 0)];
  const href = (k: string) => {
    const p = new URLSearchParams();
    if (k) p.set("motif", k);
    if (scope.selection !== "all") p.set("e", scope.selection);
    if (typeof sp.from === "string") p.set("from", sp.from);
    if (typeof sp.to === "string") p.set("to", sp.to);
    return `/stocks/pertes${p.size ? `?${p}` : ""}`;
  };
  const rows = losses.rows.filter((r) => !motif || r.loss.reason === motif);
  // Une perte annulée ne compte plus : seule sur l'onglet, elle affichait « 0,00 € » au lieu de « Donnée manquante ».
  const counted = rows.filter((r) => !r.loss.cancelledAt);
  const valued = counted.filter((r) => r.loss.value);
  const shownValue = Money.sum(valued.map((r) => Money.of(r.loss.value!)));
  const unvalued = counted.length - valued.length;
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const page = pageParam(sp.p, pages);
  const shown = rows.slice((page - 1) * PAGE, page * PAGE);
  return (
    <>
      <ModuleHeader title="Déclarations" back={hasPermission(s.ctx, "purchases.view") ? undefined : null}>
        {canManage && items.length > 0 && scope.establishments.length > 0 && (
          <ModalButton
            label="Nouvelle déclaration"
            title="Nouvelle déclaration"
            id="nouvelle-declaration"
            startOpen={!!preItem && items.some((i) => i.id === preItem)}
          >
            <LossForm
              establishments={scope.establishments}
              items={items.map((i) => ({ id: i.id, name: i.name, unit: i.unit, units: lossUnits(i) }))}
              reasons={LOSS_REASONS.map((r) => ({ code: r.code, label: reasonLabel(r.code) }))}
              defaults={{
                establishmentId: scope.selection === "all" ? scope.establishments[0]!.id : scope.selection,
                // Perte notée à la fermeture, après minuit : elle est du service qui finit (C11-173).
                lossDate: serviceDay(new Date()),
                reason: motif || undefined,
                quantity: preQuantity,
                itemId: preItem && items.some((i) => i.id === preItem) ? preItem : undefined,
              }}
            />
          </ModalButton>
        )}
      </ModuleHeader>
      <StatusTabs
        label="Motif"
        active={motif}
        items={[
          { key: "", label: "Toutes", count: live.length, href: href("") },
          ...tabs.map((c) => ({ key: c, label: reasonLabel(c), count: count(c), href: href(c) })),
        ]}
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <ScopeFilter
          action="/stocks/pertes"
          establishments={scope.establishments}
          selected={scope.selection}
          from={scope.period.from}
          to={scope.period.to}
          hidden={motif ? { motif } : undefined}
        />
        {/* Rien de déclaré : il ne manque aucune donnée, la liste vide le dit déjà. */}
        {counted.length > 0 && (
          <p className="text-sm text-muted">
            Valeur HT de l&apos;onglet :{" "}
            <span className="num font-semibold text-fg">
              {valued.length ? formatEUR(shownValue) : "Donnée manquante"}
            </span>
            {valued.length > 0 && unvalued > 0 && `, hors ${pluriel(unvalued, "perte")} sans prix connu`}
          </p>
        )}
      </div>
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}
      {canManage && !items.length && (
        <div className="mb-4">
          <Alert tone="info" title="Aucun produit pour l'instant">
            <p className="mb-3">Une perte se déclare sur un produit : ajoutez d&apos;abord les vôtres.</p>
            <FirstProducts />
          </Alert>
        </div>
      )}
      {!rows.length ? (
        <EmptyState title="Aucune déclaration sur cette période">
          Les pertes (casse, DLC dépassée, repas du personnel, offert…) apparaissent ici ; chacune sort du stock et est
          valorisée au dernier prix connu.
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-3xl border border-border bg-surface shadow-xs" data-loss-list>
          <table className={`w-full text-sm md:min-w-[720px] ${PHONE_CARDS_TROIS} max-md:[&_tbody_tr]:px-4`}>
            <thead>
              <tr className="border-b border-border text-left text-xs font-semibold uppercase tracking-[0.08em] text-muted">
                <th className="px-5 py-3">Produit</th>
                <th className="px-3 py-3">Date</th>
                <th className="px-3 py-3">Motif</th>
                <th className="px-3 py-3 text-right">Quantité</th>
                <th className="px-3 py-3 text-right">Valeur HT</th>
                <th className="px-3 py-3">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map(({ loss, name, unit, establishmentName }) => (
                <tr
                  key={loss.id}
                  className={`border-b border-border last:border-0 ${loss.cancelledAt ? "text-muted [&_img]:opacity-50" : ""}`}
                >
                  <td className="px-5 py-3">
                    <span className="flex items-center gap-3">
                      <ProductThumb src={productImage(name, null, null, own.get(loss.itemId))} size="md" />
                      <span className="min-w-0">
                        <Link
                          href={`/stocks/produits/${loss.itemId}?e=${loss.establishmentId}`}
                          className="font-semibold hover:text-accent"
                        >
                          {name}
                        </Link>
                        <span className="block text-xs text-muted">
                          {[establishmentName, loss.comment].filter(Boolean).join(" · ")}
                        </span>
                        {/* Au téléphone, date, motif et quantité tiennent sur une ligne : une déclaration par quart d'écran. */}
                        <span className="num block text-sm md:hidden">
                          {day(loss.lossDate)} · {reasonLabel(loss.reason)} ·{" "}
                          <span className="whitespace-nowrap">{unitCount(loss.quantity, unit)}</span>
                        </span>
                        {loss.cancelledAt && (
                          <span className="block text-xs md:hidden">
                            <Badge>annulée</Badge> {loss.cancelReason}
                          </span>
                        )}
                      </span>
                    </span>
                  </td>
                  <td className="num px-3 py-3 max-md:hidden!" data-label="Date">
                    {day(loss.lossDate)}
                  </td>
                  <td className="px-3 py-3 max-md:hidden!" data-label="Motif">
                    <Badge tone="neutral">{reasonLabel(loss.reason)}</Badge>
                    {loss.cancelledAt && (
                      <p className="mt-1 text-xs">
                        <Badge>annulée</Badge> {loss.cancelReason}
                      </p>
                    )}
                  </td>
                  <td className="num px-3 py-3 text-right max-md:hidden!" data-label="Quantité">
                    {unitCount(loss.quantity, unit)}
                  </td>
                  <td className="num px-3 py-3 case-large text-right font-semibold max-md:-my-2 max-md:self-center">
                    <span className="font-normal text-muted md:hidden">Valeur HT : </span>
                    {loss.value ? (
                      formatEUR(Money.of(loss.value))
                    ) : (
                      <span
                        data-manque="Aucun prix d'achat connu pour ce produit."
                        className="text-xs font-normal text-muted"
                      >
                        Donnée manquante
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right max-md:-my-2">
                    {canManage && !loss.cancelledAt && <CancelLossForm id={loss.id} name={name} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <Pager
          className="mt-4"
          page={page}
          pages={pages}
          label="Pages des déclarations"
          href={(n) => {
            const h = href(motif);
            return n > 1 ? `${h}${h.includes("?") ? "&" : "?"}p=${n}` : h;
          }}
        />
      )}
      {unvalued > 0 && (
        <p className="mt-3 text-xs text-warning">
          {pluriel(unvalued, "perte")} sans prix connu, non valorisée{unvalued > 1 ? "s" : ""}.
        </p>
      )}
      <p className="mt-3 text-xs text-muted">
        Une perte sort du stock et est valorisée au dernier prix connu ; elle ne s&apos;ajoute pas aux charges, les
        achats étant déjà comptés.
      </p>
    </>
  );
}
