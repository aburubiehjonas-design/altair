import { requireCentralPurchasingPage } from "@/lib/purchasing/central-guard";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { stockLevels } from "@/lib/services/purchasing/products";
import { formatQuantity } from "@/lib/finance";
import { Card, CardTitle, EmptyState, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { SettingsForm } from "../product-forms";
import { ActionForm } from "@/components/ui/action-form";
import { getRotationSettings } from "@/lib/services/purchasing/theoretical-stock";
import { saveStockPreferencesAction } from "../preferences-actions";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Seuils de stock" };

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
  const est = scope.establishmentIds[0];
  const [rows, prefs] = est
    ? await Promise.all([stockLevels(s.ctx, est), getRotationSettings(s.ctx, est)])
    : [[], null];
  const fam = typeof sp.famille === "string" ? sp.famille : "";
  const families = [...new Set(rows.map((r) => r.item.family).filter((f): f is string => !!f))].sort((a, b) =>
    a.localeCompare(b, "fr"),
  );
  const shown = rows.filter((r) => !fam || r.item.family === fam);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Stocks"
        title="Seuils de stock"
        description="Mise à jour en masse du stock minimum (alerte) et du stock cible (quantité à commander) de chaque produit, par établissement. Le seuil de surstock (jours de couverture) est facultatif : vide, le réglage de l'établissement s'applique."
      />
      {est && prefs && (
        <Card className="mb-6">
          <CardTitle hint="Par défaut, le stock compté (dernier inventaire + entrées − pertes) fixe les états « rupture » et « sous le minimum » et les quantités à commander. Le stock théorique retire en plus les ventes × fiches depuis le dernier inventaire : plus réactif, mais une estimation, fiable seulement si les ventes sont bien associées aux fiches. La valeur du stock reste au stock compté.">
            Base des alertes et des quantités à commander
          </CardTitle>
          <ActionForm
            action={saveStockPreferencesAction}
            hidden={{ establishmentId: est }}
            submit="Enregistrer"
            className="flex flex-wrap items-end gap-3 space-y-0"
          >
            <div>
              <label htmlFor="t-basis" className="mb-1.5 block text-meta font-medium text-fg/90">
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
      )}
      <Card>
        <form method="get" className="mb-4 flex flex-wrap items-end gap-2">
          <div>
            <label htmlFor="t-e" className="mb-1.5 block text-meta font-medium text-fg/90">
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
          <div>
            <label htmlFor="t-f" className="mb-1.5 block text-meta font-medium text-fg/90">
              Famille
            </label>
            <Select id="t-f" name="famille" defaultValue={fam} className="h-10 text-sm">
              <option value="">Toutes</option>
              {families.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </Select>
          </div>
          <SubmitOnChange />
          <button data-soc-fallback className={buttonClass("secondary", "sm") + " h-10"}>
            Afficher
          </button>
        </form>
        <CardTitle hint="Laissez vide pour ne pas suivre de seuil.">
          {shown.length} produit{shown.length > 1 ? "s" : ""}
        </CardTitle>
        {!est || !shown.length ? (
          <EmptyState title="Aucun produit" />
        ) : (
          <SettingsForm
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
        )}
      </Card>
    </>
  );
}
