import { Fragment } from "react";
import { restaurantDuStock } from "../commun";
import { PhoneFold } from "@/components/ui/phone-fold";
import { requireCentralPurchasingPage } from "@/lib/purchasing/central-guard";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { formatQuantity } from "@/lib/finance";
import { Card, CardTitle, EmptyState, Input, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { SettingsForm } from "../product-forms";
import { ActionForm } from "@/components/ui/action-form";
import { getRotationSettings } from "@/lib/services/purchasing/theoretical-stock";
import { saveStockPreferencesAction } from "../preferences-actions";
import { Pager } from "@/components/ui/pager";
import { trouveMots } from "@/lib/format/sans-accent";
import { closeNames, closeNote } from "@/lib/purchasing/product-search";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Seuils de stock" };

/** Produits par page : 200 produits faisaient un formulaire de 45 000 px au téléphone (audit 360°, C03-010). */
const PAGE = 50;

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // La garde du layout ne suffit pas : Next.js rend la page en parallèle et enverrait ses données avant la redirection.
  await requireCentralPurchasingPage();
  const s = await requirePage("stock.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = await restaurantDuStock(s.ctx, scope);
  const [rows, prefs] = est
    ? await Promise.all([stockLevels(s.ctx, est), getRotationSettings(s.ctx, est)])
    : [[], null];
  const fam = typeof sp.famille === "string" ? sp.famille : "";
  const families = [...new Set(rows.map((r) => r.item.family).filter((f): f is string => !!f))].sort((a, b) =>
    a.localeCompare(b, "fr"),
  );
  const q = (typeof sp.q === "string" ? sp.q : "").trim();
  const names = q ? rows.map((r) => r.item.name) : [];
  const close = q && !names.some((n) => trouveMots(n, q)) ? closeNames(names, q) : null;
  const found = rows.filter(
    (r) => (!fam || r.item.family === fam) && (!q || (close ? close.has(r.item.name) : trouveMots(r.item.name, q))),
  );
  const showAll = sp.tout === "1";
  const pages = Math.max(1, Math.ceil(found.length / PAGE));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(sp.p)) || 1));
  const shown = showAll ? found : found.slice((page - 1) * PAGE, page * PAGE);
  const link = (extra: Record<string, string>) =>
    `/stocks/seuils?${new URLSearchParams({ ...(est ? { e: est } : {}), ...(fam ? { famille: fam } : {}), ...(q ? { q } : {}), ...extra })}`;
  return (
    // Repartir de zéro pour chaque restaurant : une saisie commencée pour l'un restait affichée pour l'autre.
    <Fragment key={est}>
      <PageHeader
        eyebrow="ALTAIR Stocks"
        title="Seuils de stock"
        description="Pour chaque produit : le stock minimum, qui déclenche l'alerte, et le stock cible, qui donne la quantité à commander. Le seuil de surstock est facultatif : vide, ALTAIR prend le réglage de l'établissement."
      />
      {est && prefs && (
        <PhoneFold label="Base des alertes et des quantités" className="max-sm:mb-6">
          {" "}
          <Card className="mb-6">
            <CardTitle hint="Par défaut, ALTAIR se sert du stock compté : dernier inventaire, plus les livraisons, moins les pertes. Le stock théorique enlève aussi les plats vendus. Il réagit plus vite, mais il est juste seulement si vos ventes sont reliées aux fiches. La valeur du stock suit toujours le stock compté.">
              Base des alertes et des quantités à commander
            </CardTitle>
            <ActionForm
              action={saveStockPreferencesAction}
              hidden={{ establishmentId: est }}
              submit="Enregistrer"
              className="flex flex-wrap items-end gap-3 space-y-0"
            >
              <div>
                <label htmlFor="t-basis" className="mb-1.5 block text-meta font-medium text-fg">
                  Stock de référence
                </label>
                <Select id="t-basis" name="levelBasis" defaultValue={prefs.levelBasis} className="h-10 text-sm">
                  <option value="compte">Stock compté (recommandé)</option>
                  <option value="theorique">Stock théorique quand il est calculable</option>
                </Select>
              </div>
            </ActionForm>
            {prefs.levelBasis === "theorique" && (
              <p className="mt-2 text-xs text-muted">
                Un produit sans fiche associée à une vente, ou sans inventaire validé, reste sur le stock compté.
              </p>
            )}
          </Card>
        </PhoneFold>
      )}
      <Card>
        <form method="get" className="mb-4 flex flex-wrap items-end gap-2 max-sm:grid max-sm:grid-cols-2">
          {scope.establishments.length > 1 ? (
            <div>
              <label htmlFor="t-e" className="mb-1.5 block text-meta font-medium text-fg">
                Établissement
              </label>
              <Select id="t-e" name="e" defaultValue={est} className="h-10 text-sm">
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
            <label htmlFor="t-f" className="mb-1.5 block text-meta font-medium text-fg">
              Famille
            </label>
            <Select id="t-f" name="famille" defaultValue={fam} className="h-10 text-sm">
              <option value="">Toutes</option>
              {families.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label htmlFor="t-q" className="mb-1.5 block text-meta font-medium text-fg">
              Produit
            </label>
            <Input id="t-q" name="q" type="search" defaultValue={q} placeholder="Nom" className="h-10 text-sm" />
          </div>
          <SubmitOnChange />
          <button data-soc-fallback className={buttonClass("secondary", "sm") + " h-10"}>
            Afficher
          </button>
        </form>
        <CardTitle hint="Laissez vide pour ne pas suivre de seuil.">
          {found.length} produit{found.length > 1 ? "s" : ""}
        </CardTitle>
        {close && shown.length > 0 && (
          <p role="status" className="mb-3 text-sm text-warning" data-close-names>
            {closeNote(q)}
          </p>
        )}
        {!est || !shown.length ? (
          <EmptyState title="Aucun produit">
            Changez de famille ou de recherche. Vos produits apparaissent ici dès qu&apos;ils sont dans Commander.
          </EmptyState>
        ) : (
          <>
            <SettingsForm
              key={`${est}-${fam}-${q}-${showAll ? "tout" : page}`}
              establishmentId={est}
              rows={shown.map((r) => ({
                itemId: r.item.id,
                name: r.item.name,
                unit: r.item.unit,
                family: r.item.family,
                minStock: r.minStock ? formatQuantity(r.minStock) : "",
                targetStock: r.targetStock ? formatQuantity(r.targetStock) : "",
                overstockDays: r.overstockDays === null ? "" : String(r.overstockDays),
              }))}
            />
            {(pages > 1 || showAll) && (
              <p className="mt-3 text-xs text-muted">Enregistrez les seuils de cette page avant d&apos;en changer.</p>
            )}
            <Pager
              page={page}
              pages={pages}
              href={(n) => link(n > 1 ? { p: String(n) } : {})}
              all={
                pages > 1 || showAll ? { href: link({ tout: "1" }), active: showAll, pagedHref: link({}) } : undefined
              }
            />
          </>
        )}
      </Card>
    </Fragment>
  );
}
