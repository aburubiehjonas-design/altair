import type { Metadata } from "next";
import { headers } from "next/headers";
import QRCode from "qrcode";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { allergenMatrix, getAllergenPage } from "@/lib/services/haccp/allergen-matrix";
import { ALLERGENS } from "@/lib/recipes/allergens";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { PrintButton } from "@/components/ui/print-button";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { setAllergenPageAction, setAllergenPageDishesAction } from "./actions";
import { publicOrigin } from "@/lib/http/public-origin";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Matrice des allergènes" };

const fmt = (d: Date) =>
  d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" });

export default async function AllergenMatrixPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("recipes.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const { dishes, updatedAt } = await allergenMatrix(s.ctx);
  const page = est ? await getAllergenPage(s.ctx, est.id) : null;
  const canManage = hasPermission(s.ctx, "recipes.manage");
  const h = await headers();
  const origin = publicOrigin(h);
  const url = page?.enabled ? `${origin}/allergenes/${page.token}` : null;
  const qr = url ? await QRCode.toString(url, { type: "svg", margin: 1 }) : null;
  const toCheck = dishes.filter((d) => d.undeclared.length);
  const hiddenOnPage = new Set(page?.hiddenRecipeIds ?? []);
  const today = fmt(new Date());
  return (
    <>
      <PageHeader
        eyebrow="Fiches techniques"
        title="Matrice des allergènes"
        description="Les 14 allergènes à déclarer pour chaque plat, calculés depuis vos fiches techniques. Une recette change ? Le tableau suit aussitôt. Imprimez-le avec sa date pour la salle et les contrôles, ou posez le QR sur les tables."
        actions={
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            {est && (
              <EstablishmentPicker action="/menus/allergenes" establishments={scope.establishments} selected={est.id} />
            )}
            <PrintButton label="Imprimer la matrice" />
          </div>
        }
      />
      <style>{"@media print { @page { size: A4 landscape; margin: 10mm; } }"}</style>
      {!dishes.length ? (
        <EmptyState title="Aucun plat vendu">
          Ajoutez un prix de vente à vos fiches techniques (hors préparations de base) pour qu&apos;elles apparaissent
          ici.
        </EmptyState>
      ) : (
        <div className="space-y-6">
          {toCheck.length > 0 && (
            <div className="print:hidden">
              <Alert
                tone="warning"
                title={`${pluriel(toCheck.length, "plat")} ${toCheck.length > 1 ? "contiennent" : "contient"} des produits aux allergènes non vérifiés`}
              >
                Vérifiez sur l&apos;étiquette du fournisseur, cochez les allergènes de ces produits puis « J&apos;ai
                vérifié les allergènes » (même s&apos;ils n&apos;en ont aucun). D&apos;ici là, ces plats ne sont jamais
                présentés comme sans allergène :{" "}
                {[...new Set(toCheck.flatMap((d) => d.undeclared))].slice(0, 12).join(", ")}
                {new Set(toCheck.flatMap((d) => d.undeclared)).size > 12 ? "…" : ""}.
              </Alert>
            </div>
          )}
          <div className="overflow-x-auto rounded-[var(--radius-card)] border border-border bg-surface shadow-xs print:overflow-visible print:rounded-none print:border-0 print:shadow-none">
            <p className="hidden p-2 text-sm print:block">
              <strong>{est?.name ?? ""}</strong> · Allergènes à déclaration obligatoire (règlement UE 1169/2011) · Édité
              le {today}
              {updatedAt ? ` · fiches mises à jour le ${fmt(updatedAt)}` : ""}
            </p>
            <table className="w-full min-w-[900px] border-collapse text-sm print:min-w-0 print:text-xs">
              <thead>
                <tr className="border-b border-border">
                  <th
                    scope="col"
                    className="sticky left-0 z-10 bg-surface px-3 py-2.5 text-left align-bottom text-xs font-semibold text-muted"
                  >
                    Plat
                  </th>
                  {ALLERGENS.map((a) => (
                    <th
                      key={a.code}
                      scope="col"
                      className="h-28 w-8 p-1 align-bottom text-xs font-semibold text-muted print:h-20"
                    >
                      <span className="inline-block -rotate-[60deg] origin-bottom-left translate-x-3 whitespace-nowrap">
                        {a.label}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {dishes.map((d, i) => (
                  // K-580 : la matrice imprimée suit la carte de l'établissement (plats décochés plus bas = pas imprimés).
                  <tr
                    key={d.id}
                    data-not-served={hiddenOnPage.has(d.id) || undefined}
                    className={`border-b border-border/60 ${i % 2 ? "bg-surface-2/40" : ""} ${hiddenOnPage.has(d.id) ? "print:hidden" : ""}`}
                  >
                    <th scope="row" className="sticky left-0 z-10 bg-surface px-3 py-2 text-left font-normal">
                      <span className="font-medium text-fg">{d.name}</span>{" "}
                      <span className="text-xs text-muted">{d.courseLabel}</span>
                      {hiddenOnPage.has(d.id) && <span className="ml-1 text-xs text-muted">· pas servi ici</span>}
                      {d.undeclared.length > 0 && (
                        <span
                          className="ml-1 text-xs text-warning"
                          title={`Allergènes non vérifiés : ${d.undeclared.join(", ")}`}
                        >
                          à vérifier
                        </span>
                      )}
                    </th>
                    {ALLERGENS.map((a) => {
                      const c = d.contains.includes(a.code),
                        t = d.traces.includes(a.code);
                      return (
                        <td
                          key={a.code}
                          className="p-1 text-center"
                          aria-label={`${a.label} : ${c ? "contient" : t ? "traces" : "non"}`}
                        >
                          {c ? (
                            <span className="font-bold text-danger">●</span>
                          ) : t ? (
                            <span className="text-warning">○</span>
                          ) : (
                            <span className="text-border-strong">·</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="px-3 py-2.5 text-xs text-muted">
              ● contient · ○ peut contenir (traces) · Édité le {today}
              {updatedAt ? ` · dernière modification des fiches le ${fmt(updatedAt)}` : ""}. Information à vérifier par
              l&apos;exploitant ; en cas d&apos;allergie, le client le signale au personnel.
            </p>
          </div>
        </div>
      )}
      {est && (
        <Card className="mt-6 max-w-3xl print:hidden">
          <CardTitle>Page allergènes pour les clients</CardTitle>
          <p className="text-sm text-muted">
            Une adresse publique, sans connexion, qui affiche la carte de {est.name} avec ses allergènes. Le client
            coche ce qu&apos;il ne mange pas et voit les plats qui lui conviennent. Les produits « à vérifier » n&apos;y
            sont jamais signalés : complétez-les d&apos;abord.
          </p>
          {url && qr ? (
            <div className="mt-3 flex flex-wrap items-start gap-4">
              <div
                className="h-36 w-36 rounded-xl border border-border bg-white p-2"
                dangerouslySetInnerHTML={{ __html: qr }}
                role="img"
                aria-label="QR code de la page allergènes"
              />
              <div className="min-w-0 space-y-2 text-sm">
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="break-all font-medium text-accent hover:underline"
                >
                  {url}
                </a>
                <p className="text-xs text-muted">
                  Imprimez cette page ou faites une capture du QR pour le poser en salle.
                </p>
              </div>
            </div>
          ) : (
            <p className="mt-2 text-sm text-muted">Page désactivée.</p>
          )}
          {canManage && (
            <div className="mt-3 flex flex-wrap gap-2">
              {!page?.enabled && (
                <ActionForm
                  action={setAllergenPageAction}
                  hidden={{ establishmentId: est.id, do: "activer" }}
                  submit="Activer la page publique"
                />
              )}
              {page?.enabled && (
                <ActionForm
                  action={setAllergenPageAction}
                  hidden={{ establishmentId: est.id, do: "nouvelle_adresse" }}
                  submit="Changer d'adresse"
                  confirm="Changer d'adresse ? Le QR déjà affiché ne fonctionnera plus : il faudra imprimer le nouveau et le mettre à la place."
                  buttonClass="inline-flex h-10 items-center justify-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50"
                />
              )}
              {page?.enabled && (
                <ActionForm
                  action={setAllergenPageAction}
                  hidden={{ establishmentId: est.id, do: "desactiver" }}
                  submit="Désactiver"
                  confirm="Désactiver la page ? Les clients qui scannent le QR ne verront plus vos allergènes. Vous pourrez la réactiver : le même QR fonctionnera de nouveau."
                  buttonClass="inline-flex h-10 items-center justify-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50"
                />
              )}
            </div>
          )}
          {/* A-20 (v0.561) : la carte est commune à la société ; chaque établissement montre seulement ses plats. */}
          {canManage && page?.enabled && dishes.length > 0 && (
            <details className="mt-4 rounded-btn border border-border p-3" data-allergen-dishes>
              <summary className="cursor-pointer text-sm font-semibold text-fg">
                Plats servis à {est.name} ({dishes.length - hiddenOnPage.size} sur {dishes.length})
              </summary>
              <ActionForm
                action={setAllergenPageDishesAction}
                lus={{
                  plat: dishes
                    .filter((d) => !hiddenOnPage.has(d.id))
                    .map((d) => d.id)
                    .join(","),
                }}
                hidden={{ establishmentId: est.id }}
                submit="Enregistrer les plats"
                className="mt-3 space-y-3"
              >
                <p className="text-xs text-muted">
                  Décochez les plats que ce restaurant ne sert pas : ils disparaissent de sa page publique. Un nouveau
                  plat apparaît par défaut.
                </p>
                <ul className="grid gap-1 sm:grid-cols-2">
                  {dishes.map((d) => (
                    <li key={d.id}>
                      <input type="hidden" name="liste" value={d.id} />
                      <label className="flex min-h-11 items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          name="plat"
                          value={d.id}
                          defaultChecked={!hiddenOnPage.has(d.id)}
                          className="h-5 w-5"
                        />
                        <span>
                          {d.name} <span className="text-xs text-muted">{d.courseLabel}</span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </ActionForm>
            </details>
          )}
        </Card>
      )}
    </>
  );
}
