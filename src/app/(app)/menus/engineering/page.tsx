import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { MENU_QUADRANTS, addDays, formatEUR, formatQuantity, type Period } from "@/lib/finance";
import { menuEngineering } from "@/lib/services/purchasing/menu-engineering";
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
import { FigureCard } from "@/components/finance/figure";
import { loadScope } from "../../scope-data";
import { pluriel } from "@/lib/format/pluriel";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Rentabilité de la carte" };

const pct = (d: { times(n: number): { toDecimalPlaces(n: number): { toString(): string } } } | null) =>
  d ? `${d.times(100).toDecimalPlaces(1).toString().replace(".", ",")} %` : "—";
const QUADRANT_TONE = { star: "success", plowhorse: "warning", puzzle: "info", dog: "danger" } as const;
const quadrantLabel = (c: string | null) => MENU_QUADRANTS.find((q) => q.code === c)?.label ?? null;

function Method() {
  return (
    <Card className="mt-6">
      <CardTitle>Méthode (Kasavana et Smith)</CardTitle>
      <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
        <li>
          Unité d&apos;analyse : le produit vendu associé à une fiche technique (Menus › Ventes ↔ fiches), par type de
          plat (entrées entre elles, plats entre eux…). Les préparations de base et les produits hors stock sont exclus.
        </li>
        <li>
          Popularité : part des ventes du produit dans son groupe, comparée à 70 % de la part équitable (0,70 ÷ nombre
          de produits classables). Égalité = populaire.
        </li>
        <li>
          Marge unitaire = prix moyen net HT (CA HT ÷ quantité, après remises ; les offerts le font baisser) − coût
          matière actuel de la fiche × portions par vente ; comparée à la marge unitaire moyenne pondérée par les ventes
          du groupe (Σ marge totale ÷ Σ quantité). Égalité = marge haute.
        </li>
        <li>
          Un produit au coût incomplet n&apos;est pas classé et n&apos;entre pas dans les seuils ; un groupe de moins de
          2 produits classables n&apos;est pas classé.
        </li>
        <li>
          Marge sur coût matière au prix d&apos;achat actuel : estimation de gestion, pas un résultat comptable
          (Pennylane reste la comptabilité officielle). Coût actuel appliqué à des ventes passées.
        </li>
      </ul>
    </Card>
  );
}

export default async function MenuEngineeringPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("recipes.view");
  const sp = await searchParams;
  if (!hasPermission(s.ctx, "sales.view")) {
    return (
      <>
        <PageHeader eyebrow="Fiches techniques" title="Rentabilité de la carte" />
        <Alert
          tone="info"
          title="Votre rôle ne donne pas accès au chiffre d'affaires (droit « consulter les ventes ») : la matrice de menu engineering, qui affiche prix moyens et marges, n'est pas disponible."
        >
          Les fiches techniques et les correspondances Ventes ↔ fiches restent consultables. Demandez l&apos;accès aux
          ventes à la direction si nécessaire.
        </Alert>
        <Method />
      </>
    );
  }
  const scope = await loadScope(s.ctx, sp);
  const today = todayParis();
  const period: Period = sp.from || sp.to ? scope.period : { from: addDays(today, -29), to: today };
  const m = await menuEngineering(s.ctx, scope.establishmentIds, period);
  return (
    <>
      <PageHeader
        eyebrow="Fiches techniques"
        title="Rentabilité de la carte"
        description="Popularité × marge unitaire de chaque produit vendu, par type de plat : Étoiles, Chevaux de labour, Énigmes et Poids morts. Estimation de gestion, pas un résultat comptable."
      />
      <form method="get" className="mb-6 flex flex-wrap items-end gap-2" aria-label="Période et périmètre">
        <div>
          <label htmlFor="m-e" className="mb-1.5 block text-meta font-medium text-fg/90">
            Établissement
          </label>
          <select
            id="m-e"
            name="e"
            defaultValue={scope.selection}
            className="h-9 rounded-btn border border-border px-3 text-meta text-fg"
          >
            {scope.establishments.length > 1 && <option value="all">Tous</option>}
            {scope.establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="m-from" className="mb-1.5 block text-meta font-medium text-fg/90">
            Du
          </label>
          <input
            id="m-from"
            type="date"
            name="from"
            defaultValue={period.from}
            className="h-9 rounded-btn border border-border px-3 text-meta text-fg"
          />
        </div>
        <div>
          <label htmlFor="m-to" className="mb-1.5 block text-meta font-medium text-fg/90">
            Au
          </label>
          <input
            id="m-to"
            type="date"
            name="to"
            defaultValue={period.to}
            className="h-9 rounded-btn border border-border px-3 text-meta text-fg"
          />
        </div>
        <SubmitOnChange />
        <button className={buttonClass("secondary", "sm") + " h-9"}>Afficher</button>
      </form>
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <FigureCard figure={m.coverage} />
      </div>

      {!m.hasSales ? (
        <Card>
          <EmptyState
            title="Aucune vente avec produit et quantité sur la période"
            action={
              s.tablet ? undefined : (
                <Link href="/ventes" className={buttonClass("secondary", "sm")}>
                  Importer des ventes
                </Link>
              )
            }
          >
            La matrice utilise les ventes au format ALTAIR v2 (colonnes « produit » et « quantite ») associées à une
            fiche dans Ventes ↔ fiches.
          </EmptyState>
        </Card>
      ) : !m.groups.length ? (
        <Card>
          <EmptyState
            title="Aucun produit vendu associé à une fiche"
            action={
              <Link href="/menus/correspondances" className={buttonClass("secondary", "sm")}>
                Associer les produits
              </Link>
            }
          />
        </Card>
      ) : (
        m.groups.map((g) => {
          const figs = m.groupFigures.find((f) => f.group === g.group)!;
          return (
            <section key={g.group} className="mb-8" data-group={g.group}>
              <h2 className="mb-4 text-lead font-bold tracking-[-0.01em] text-fg">{g.label}</h2>
              {g.popularityThreshold === null && (
                <Alert
                  tone="warning"
                  title="Groupe non classable : moins de 2 produits classables (coût connu, ventes nettes positives)."
                />
              )}
              <div className="mb-4 grid gap-4 sm:grid-cols-3">
                <FigureCard figure={figs.popularity} />
                <FigureCard figure={figs.margin} />
                <FigureCard figure={figs.count} />
              </div>
              {g.popularityThreshold !== null && (
                <div className="mb-4 grid gap-4 sm:grid-cols-2" aria-label={`Matrice ${g.label}`}>
                  {MENU_QUADRANTS.map((q) => {
                    const xs = g.items.filter((i) => i.quadrant === q.code);
                    return (
                      <Card key={q.code} data-quadrant={q.code}>
                        <div className="flex items-center justify-between">
                          <h3 className="text-body font-semibold text-fg">{q.plural}</h3>
                          <Badge tone={QUADRANT_TONE[q.code]}>{xs.length}</Badge>
                        </div>
                        <p className="mt-1 text-xs text-muted">
                          {q.popular ? "Populaire" : "Peu populaire"} · marge {q.highMargin ? "haute" : "basse"} ·{" "}
                          {q.advice}
                        </p>
                        <p className="mt-2 text-sm">
                          {xs.length ? (
                            xs.map((i) => i.label).join(", ")
                          ) : (
                            <span className="text-muted">Aucun produit</span>
                          )}
                        </p>
                      </Card>
                    );
                  })}
                </div>
              )}
              <div className="overflow-x-auto rounded-[var(--radius-card)] border border-border bg-surface shadow-xs">
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th>Produit</th>
                      <th className="!text-right">Quantité</th>
                      <th className="!text-right">Part</th>
                      <th className="!text-right">Seuil popularité</th>
                      <th className="!text-right">Prix moyen HT</th>
                      <th className="!text-right">Coût matière</th>
                      <th className="!text-right">Marge unitaire</th>
                      <th className="!text-right">Marge totale</th>
                      <th>Quadrant</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.items.map((i) => (
                      <tr key={i.key} data-menu-item={i.label}>
                        <td className="font-medium">{i.label}</td>
                        <td className="num text-right">{formatQuantity(i.quantity)}</td>
                        <td className="num text-right">{pct(i.share)}</td>
                        <td className="num text-right text-muted">{pct(g.popularityThreshold)}</td>
                        <td className="num text-right">{formatEUR(i.unitPrice)}</td>
                        <td className="num text-right">
                          {i.unitCost ? (
                            formatEUR(i.unitCost)
                          ) : (
                            <span className="text-xs text-muted">Donnée manquante</span>
                          )}
                        </td>
                        <td className="num text-right">
                          {i.unitMargin ? (
                            formatEUR(i.unitMargin)
                          ) : (
                            <span className="text-xs text-muted">Donnée manquante</span>
                          )}
                        </td>
                        <td className="num text-right">
                          {i.totalMargin ? (
                            formatEUR(i.totalMargin)
                          ) : (
                            <span className="text-xs text-muted">Donnée manquante</span>
                          )}
                        </td>
                        <td>
                          {i.quadrant ? (
                            <Badge tone={QUADRANT_TONE[i.quadrant]}>{quadrantLabel(i.quadrant)}</Badge>
                          ) : (
                            <span className="text-xs text-muted">{i.reason ?? "non classé"}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {g.marginThreshold && (
                <p className="mt-2 text-xs text-muted">
                  Marge unitaire moyenne pondérée du groupe : {formatEUR(g.marginThreshold)} HT ·{" "}
                  {pluriel(g.n, "produit classable")}.
                </p>
              )}
            </section>
          );
        })
      )}

      {(m.notAnalysed.length > 0 || m.excluded.length > 0) && (
        <Card className="mt-6">
          <CardTitle>Non classés</CardTitle>
          <ul className="space-y-1 text-sm">
            {m.excluded.map((e) => (
              <li key={`x-${e.key}`}>
                <span className="font-medium">{e.label}</span> <span className="text-muted">: {e.reason}</span>
              </li>
            ))}
            {m.notAnalysed.map((e) => (
              <li key={`n-${e.label}`}>
                <span className="font-medium">{e.label}</span> <span className="text-muted">: {e.reason}</span>
              </li>
            ))}
          </ul>
          {m.notAnalysed.some((e) => e.reason === "sans fiche associée") && (
            <p className="mt-2 text-xs">
              <Link
                href="/menus/correspondances"
                className="inline-flex items-center font-medium text-accent hover:underline"
              >
                Associer les produits vendus à leurs fiches
              </Link>
            </p>
          )}
        </Card>
      )}
      <p className="mt-4 text-xs text-muted">{m.mentions.join(" ")}</p>
      <Method />
    </>
  );
}
