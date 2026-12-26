import { KeptSelect } from "@/components/ui/kept-select";
import { PhoneTable } from "@/components/ui/phone-table";
import { Ensuite } from "@/components/ui/ensuite";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { addDays, formatEUR, formatQuantity, readableQuantity, type Period } from "@/lib/finance";
import { listProductMappings, listSoldProducts, type SoldProductRow } from "@/lib/services/purchasing/sales-recipes";
import { COURSES, listRecipes } from "@/lib/services/purchasing/recipes";
import { todayParis } from "@/lib/web/scope";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  EmptyState,
  PageHeader,
  buttonClass,
  tableClass,
} from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { FigureCard } from "@/components/finance/figure";
import { loadScope } from "../../scope-data";
import { deleteMappingAction, ignoreProductAction, linkByNameAction, setMappingAction } from "./actions";
import { RecipeChoice } from "./recipe-choice";
import { matchSoldProductsByName } from "@/lib/finance/sales-name-match";
import { pluriel } from "@/lib/format/pluriel";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Ventes ↔ fiches" };

const day = (d: string) => d.split("-").reverse().join("/");
const input = "h-8 rounded-btn border border-border px-2 text-xs text-fg";
const small =
  "inline-flex h-8 items-center justify-center rounded-btn border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";
const courseLabel = (c: string | null) => COURSES.find((x) => x.code === c)?.label ?? "";
const STATE_LABEL: Record<SoldProductRow["state"], string> = {
  mapped: "Associé",
  ignored: "Hors stock",
  unmapped: "Sans fiche",
  failed: "Non calculable",
};

export default async function MappingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("recipes.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const today = todayParis();
  const period: Period = sp.from || sp.to ? scope.period : { from: addDays(today, -90), to: today };
  const canEdit = hasPermission(s.ctx, "recipes.manage");
  const orgWide = s.ctx.establishmentIds === null;
  const canMap = canEdit && orgWide;
  const [sold, mappings, recipes] = await Promise.all([
    listSoldProducts(s.ctx, scope.establishmentIds, period),
    listProductMappings(s.ctx),
    listRecipes(s.ctx),
  ]);
  const unmapped = sold.rows.filter((r) => r.state === "unmapped");
  const failed = sold.rows.filter((r) => r.state === "failed");
  // Liaison par le nom (20/12/2026) : même nom en caisse et sur la fiche, une seule fiche possible.
  const byName = matchSoldProductsByName(
    unmapped,
    recipes.map((r) => ({ id: r.recipe.id, name: r.recipe.name, course: r.recipe.course })),
  );
  const recipeOptions = recipes
    .filter((r) => r.recipe.course !== "preparation")
    .concat(recipes.filter((r) => r.recipe.course === "preparation"))
    .map((r) => ({
      id: r.recipe.id,
      name: r.recipe.course === "preparation" ? `${r.recipe.name} (préparation)` : r.recipe.name,
    }));
  const mappingForm = (
    label: string,
    uid: string,
    current?: { recipeId: string | null; portionsPerSale: string | null },
    code?: string | null,
  ) => (
    <div className="flex flex-wrap items-end gap-2">
      <ActionForm
        action={setMappingAction}
        hidden={{ label }}
        submit={
          <>
            Associer<span className="sr-only"> {label}</span>
          </>
        }
        pending="…"
        className="flex flex-wrap items-end gap-2 space-y-0"
        buttonClass={small}
      >
        <label className="sr-only" htmlFor={`r-${uid}`}>
          Fiche pour {label}
        </label>
        <RecipeChoice
          id={`r-${uid}`}
          label={label}
          current={current?.recipeId ?? null}
          recipes={recipeOptions}
          className={input + " max-w-56"}
        />
        <label className="sr-only" htmlFor={`p-${uid}`}>
          Portions par vente pour {label}
        </label>
        <input
          id={`p-${uid}`}
          name="portionsPerSale"
          defaultValue={current?.portionsPerSale ? formatQuantity(current.portionsPerSale) : "1"}
          inputMode="decimal"
          aria-label={`Portions par vente pour ${label}`}
          title="Portions de la fiche consommées par unité vendue (ex. 0,5 pour une demi-portion)"
          className={input + " w-16 text-right"}
        />
        <input
          name="code"
          defaultValue={code ?? ""}
          maxLength={60}
          aria-label={`Code article de ${label}`}
          placeholder="Code article"
          title="Code article de la caisse (facultatif) : la vente reste associée même si le libellé change en caisse"
          className={input + " w-28"}
        />
        {current && (
          <KeptSelect
            name="scope"
            defaultValue="aujourdhui"
            aria-label={`Portée du changement pour ${label}`}
            title="Les ventes d'avant gardent l'ancienne association, sauf correction"
            className={input + " max-w-44"}
          >
            <option value="aujourdhui">À partir d&apos;aujourd&apos;hui</option>
            <option value="toujours">Toutes les ventes (correction)</option>
          </KeptSelect>
        )}
      </ActionForm>
      {(!current || current.recipeId) && (
        <ActionForm
          action={ignoreProductAction}
          hidden={{ label, code: code ?? "", scope: current ? "aujourdhui" : "toujours" }}
          submit={
            <>
              Hors stock<span className="sr-only"> : {label}</span>
            </>
          }
          pending="…"
          className="space-y-0"
          buttonClass={small}
        />
      )}
    </div>
  );
  return (
    <>
      <PageHeader
        eyebrow="Fiches techniques"
        title="Ventes ↔ fiches"
        description="Dites à ALTAIR quelle fiche technique correspond à chaque produit vendu en caisse. Il peut alors calculer ce qui sort du stock et comparer vos plats. Les ventes passées en profitent aussi ; aucune vente n'est modifiée."
      />
      {(!canEdit || !orgWide) && (
        <div className="mb-4">
          <Alert
            tone="info"
            title={
              canEdit
                ? "Les correspondances valent pour toute l'organisation : seuls les membres sans restriction d'établissement peuvent les modifier."
                : "Votre rôle permet la consultation des correspondances, pas leur modification."
            }
          />
        </div>
      )}
      {!sold.showAmounts && (
        <p className="mb-4 text-xs text-muted">
          Montants de vente non affichés : votre rôle ne donne pas accès au chiffre d&apos;affaires. Les quantités
          vendues restent visibles.
        </p>
      )}

      <form
        method="get"
        className="mb-6 flex flex-wrap items-end gap-2 max-sm:grid max-sm:grid-cols-2"
        aria-label="Filtrer les ventes"
      >
        {scope.establishments.length > 1 ? (
          <div className="max-sm:col-span-2">
            <label htmlFor="c-e" className="mb-1.5 block text-meta font-medium text-fg">
              Établissement
            </label>
            <KeptSelect
              id="c-e"
              name="e"
              defaultValue={scope.selection}
              className="h-10 max-sm:w-full rounded-btn border border-border px-3 text-meta text-fg"
            >
              <option value="all">Tous</option>
              {scope.establishments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </KeptSelect>
          </div>
        ) : (
          <input type="hidden" name="e" value={scope.selection} />
        )}
        <div>
          <label htmlFor="c-from" className="mb-1.5 block text-meta font-medium text-fg">
            Du
          </label>
          <input
            id="c-from"
            type="date"
            name="from"
            defaultValue={period.from}
            className="h-10 max-sm:w-full rounded-btn border border-border px-3 text-meta text-fg"
          />
        </div>
        <div>
          <label htmlFor="c-to" className="mb-1.5 block text-meta font-medium text-fg">
            Au
          </label>
          <input
            id="c-to"
            type="date"
            name="to"
            defaultValue={period.to}
            className="h-10 max-sm:w-full rounded-btn border border-border px-3 text-meta text-fg"
          />
        </div>
        <SubmitOnChange />
        <button data-soc-fallback className={buttonClass("secondary", "sm") + " h-9"}>
          Afficher
        </button>
      </form>

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <FigureCard figure={sold.coverage} />
        <article className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs">
          <h3 className="text-xs font-medium text-muted">Produits vendus sans fiche</h3>
          {sold.hasV2 ? (
            <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]">{unmapped.length}</p>
          ) : (
            <p className="mt-2 text-sm font-semibold text-muted">Donnée manquante</p>
          )}
          <p className="mt-2 text-xs text-muted">Sur la période, ventes détaillées par produit</p>
        </article>
        <article className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs">
          <h3 className="text-xs font-medium text-muted">Correspondances</h3>
          <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]">{mappings.length}</p>
          <p className="mt-2 text-xs text-muted">
            Pour toute l&apos;organisation, dont {mappings.filter((m) => m.ignored).length} hors stock
          </p>
        </article>
      </div>

      {!sold.hasV2 ? (
        <Card>
          <EmptyState
            title="Aucune vente avec produit et quantité"
            action={
              s.tablet ? undefined : (
                <Link href="/ventes" className={buttonClass("secondary", "sm")}>
                  Importer des ventes
                </Link>
              )
            }
          >
            Vos ventes importées donnent un total, sans le détail des plats. Importez un fichier avec une colonne «
            produit » et une colonne « quantite » (modèle à télécharger dans Ventes) pour relier chaque plat à sa fiche.
          </EmptyState>
        </Card>
      ) : (
        <>
          {byName.length > 0 && (
            <Card className="mb-6" data-section="name-links">
              <CardTitle hint="Même nom en caisse et sur la fiche technique. 1 portion par vente, ventes passées comprises.">
                {pluriel(byName.length, "plat", "plats")} à relier à sa fiche du même nom
              </CardTitle>
              <ul className="mb-4 space-y-1 text-sm">
                {byName.slice(0, 12).map((m) => (
                  <li key={m.key}>
                    {m.label} <span className="text-muted">→ fiche « {m.recipeName} »</span>
                  </li>
                ))}
                {byName.length > 12 && <li className="text-muted">et {byName.length - 12} autres</li>}
              </ul>
              {canMap ? (
                <ActionForm
                  action={linkByNameAction}
                  hidden={{ e: scope.selection, from: period.from, to: period.to }}
                  submit={`Relier ${byName.length > 1 ? `les ${byName.length} plats` : "ce plat"}`}
                  pending="Liaison…"
                  className="space-y-0"
                />
              ) : (
                <p className="text-xs text-muted">
                  Un membre sans restriction d&apos;établissement peut les relier d&apos;un clic.
                </p>
              )}
            </Card>
          )}
          <Card>
            <CardTitle hint="Triés par quantité vendue. « Hors stock » : supplément, service, carte cadeau… (compté comme couvert, sans consommation).">
              Produits vendus sans fiche ({unmapped.length})
            </CardTitle>
            {!unmapped.length ? (
              <p className="text-sm text-muted">Tous les produits vendus de la période ont une correspondance.</p>
            ) : (
              <div className="overflow-x-auto">
                <PhoneTable className={tableClass + " [&_th]:whitespace-nowrap"}>
                  <thead>
                    <tr>
                      <th>Produit vendu</th>
                      <th>Code article</th>
                      <th className="!text-right">Quantité</th>
                      <th className="!text-right">Lignes</th>
                      <th>Dernière vente</th>
                      {sold.showAmounts && <th className="!text-right">CA HT</th>}
                      {canMap && <th>Associer</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {unmapped.map((r, i) => (
                      <tr key={r.key} data-unmapped={r.label}>
                        <td className="min-w-40 font-medium">{r.label}</td>
                        <td className="text-muted">{r.code ?? "—"}</td>
                        <td className="num text-right">{readableQuantity(r.quantity)}</td>
                        <td className="num text-right text-muted">{r.lines}</td>
                        <td className="text-muted">{day(r.lastSale)}</td>
                        {sold.showAmounts && (
                          <td className="num text-right">{r.amountHt ? formatEUR(r.amountHt) : "Donnée manquante"}</td>
                        )}
                        {canMap && (
                          <td>
                            {recipes.length ? (
                              mappingForm(r.label, `u${i}`, undefined, r.code)
                            ) : (
                              <Link
                                href="/menus/nouvelle"
                                className="inline-flex items-center text-xs font-medium text-accent hover:underline"
                              >
                                Créer une fiche
                              </Link>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </PhoneTable>
              </div>
            )}
          </Card>
        </>
      )}

      {failed.length > 0 && (
        <Card className="mt-6">
          <CardTitle hint="Ces produits comptent comme non couverts tant que la fiche n'est pas corrigée.">
            Non calculables ({failed.length})
          </CardTitle>
          <ul className="space-y-1 text-sm">
            {failed.map((r) => (
              <li key={r.key}>
                <span className="font-medium">{r.label}</span> <span className="text-muted">: {r.failure}</span>
                {r.recipeId && (
                  <>
                    {" "}
                    ·{" "}
                    <Link href={`/menus/${r.recipeId}`} className="text-accent hover:underline">
                      ouvrir la fiche
                    </Link>
                  </>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Ensuite telephone>
        <Card className="mt-6">
          <CardTitle hint="Une fiche par produit vendu. Majuscules, accents et espaces ne comptent pas. Si le produit a un code article, le lien reste bon même quand son nom change en caisse.">
            Correspondances ({mappings.length})
          </CardTitle>
          {!mappings.length ? (
            <p className="text-sm text-muted">Aucune correspondance pour l&apos;instant.</p>
          ) : (
            <div className="overflow-x-auto">
              <PhoneTable className={tableClass + " [&_th]:whitespace-nowrap"}>
                <thead>
                  <tr>
                    <th>Produit vendu</th>
                    <th>Code article</th>
                    <th>Fiche</th>
                    <th className="!text-right">Portions / vente</th>
                    {canMap && <th>Modifier</th>}
                    {canMap && <th />}
                  </tr>
                </thead>
                <tbody>
                  {mappings.map((m, i) => (
                    <tr key={m.id} data-mapping={m.matchLabel}>
                      <td className="min-w-40 font-medium">{m.matchLabel}</td>
                      <td className="text-muted">{m.matchCode ?? "—"}</td>
                      <td>
                        {m.ignored ? (
                          <Badge>Hors stock</Badge>
                        ) : (
                          <>
                            <Link href={`/menus/${m.recipeId}`} className="hover:underline">
                              {m.recipeName ?? "Fiche introuvable"}
                            </Link>
                            {m.course && <span className="ml-2 text-xs text-muted">{courseLabel(m.course)}</span>}
                            {m.archived && (
                              <Badge tone="warning" className="ml-2">
                                fiche archivée
                              </Badge>
                            )}
                          </>
                        )}
                      </td>
                      <td className="num text-right">{m.portionsPerSale ? formatQuantity(m.portionsPerSale) : "—"}</td>
                      {canMap && (
                        <td>
                          {mappingForm(
                            m.matchLabel,
                            `m${i}`,
                            { recipeId: m.recipeId, portionsPerSale: m.portionsPerSale },
                            m.matchCode,
                          )}
                        </td>
                      )}
                      {canMap && (
                        <td>
                          <ActionForm
                            action={deleteMappingAction}
                            hidden={{ id: m.id, scope: "aujourdhui" }}
                            submit="Supprimer"
                            pending="…"
                            confirm={`Supprimer la correspondance « ${m.matchLabel} » ? Le produit redeviendra « sans fiche » à partir d'aujourd'hui ; les ventes d'avant gardent leur association.`}
                            className="space-y-0"
                            buttonClass={small}
                          />
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </PhoneTable>
            </div>
          )}
          {sold.rows.length > 0 && (
            <p className="mt-3 text-xs text-muted">
              Période du {day(period.from)} au {day(period.to)} · {pluriel(sold.rows.length, "produit vendu")} dont{" "}
              {pluriel(sold.rows.filter((r) => r.state === "mapped").length, "associé")},{" "}
              {sold.rows.filter((r) => r.state === "ignored").length} hors stock · {STATE_LABEL.failed.toLowerCase()} :{" "}
              {failed.length}.
            </p>
          )}
        </Card>
      </Ensuite>
    </>
  );
}
