import { deLieu } from "@/lib/format/lieu";
import "./allergenes.css";
import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { Printer } from "lucide-react";
import QRCode from "qrcode";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { allergenMatrix, getAllergenPage } from "@/lib/services/haccp/allergen-matrix";
import { ALLERGENS } from "@/lib/recipes/allergens";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, CardTitle, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { CopyButton } from "@/components/ui/copy-button";
import { PrintButton } from "@/components/ui/print-button";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { setAllergenPageAction } from "./actions";
import { MatrixRows, ServedDishes, type DishAllergens } from "./matrix-rows";
import { publicOrigin } from "@/lib/http/public-origin";
import { pluriel } from "@/lib/format/pluriel";
import { dateFr } from "@/lib/format/premier-du-mois";

export const metadata: Metadata = { title: "Matrice des allergènes" };

const fmt = (d: Date) => dateFr({ timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" }).format(d);

export default async function AllergenMatrixPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("recipes.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const { dishes, updatedAt, toVerify } = await allergenMatrix(s.ctx);
  const page = est ? await getAllergenPage(s.ctx, est.id) : null;
  const canManage = hasPermission(s.ctx, "recipes.manage");
  const h = await headers();
  const origin = publicOrigin(h);
  const url = page?.enabled ? `${origin}/allergenes/${page.token}` : null;
  const qr = url ? await QRCode.toString(url, { type: "svg", margin: 1 }) : null;
  const toCheck = dishes.filter((d) => d.undeclared.length);
  // Chaque produit nommé s'ouvre sur ses cases à cocher ; une fiche vide ou en boucle reste du texte (C03-266).
  const productOf = new Map(toVerify.map((i) => [i.name, i.id]));
  const toCheckNames = [...new Set(toCheck.flatMap((d) => d.undeclared))];
  const canOpenProduct = hasPermission(s.ctx, "stock.manage");
  const hiddenOnPage = new Set(page?.hiddenRecipeIds ?? []);
  const rows: DishAllergens[] = dishes.map((d) => ({
    id: d.id,
    name: d.name,
    course: d.courseLabel,
    cells: ALLERGENS.map((a) => (d.contains.includes(a.code) ? "c" : d.traces.includes(a.code) ? "t" : "-")).join(""),
    undeclared: d.undeclared.join(", "),
    hidden: hiddenOnPage.has(d.id),
  }));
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
            <PrintButton label="Imprimer la matrice" pdf={est && `/menus/allergenes/pdf?e=${est.id}`} />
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
                {toCheckNames.slice(0, 12).map((name, i) => (
                  <span key={name}>
                    {i > 0 && ", "}
                    {canOpenProduct && productOf.has(name) ? (
                      <Link
                        href={`/stocks/produits/${productOf.get(name)}?allergenes=1#allergenes`}
                        className="font-medium text-accent underline underline-offset-2"
                        data-allergen-product
                      >
                        {name}
                      </Link>
                    ) : (
                      name
                    )}
                  </span>
                ))}
                {toCheckNames.length > 12 ? "…" : ""}.
              </Alert>
            </div>
          )}
          <div className="overflow-x-auto rounded-[var(--radius-card)] border border-border bg-surface shadow-xs print:overflow-visible print:rounded-none print:border-0 print:shadow-none">
            <p className="hidden p-2 text-sm print:block">
              <strong>{est?.name ?? ""}</strong> · Allergènes à déclaration obligatoire (règlement UE 1169/2011) · Édité
              le {today}
              {updatedAt ? ` · fiches mises à jour le ${fmt(updatedAt)}` : ""}
            </p>
            <table className="matrice-allergenes w-full min-w-[900px] border-collapse text-sm print:min-w-0 print:text-xs">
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
                <MatrixRows dishes={rows} />
              </tbody>
            </table>
            <p className="px-3 py-2.5 text-xs text-muted">
              <span className="allergenes-legende">● contient · ○ peut contenir (traces) · </span>Édité le {today}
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
            Une adresse publique, sans connexion, qui affiche la carte {deLieu(est.name)} avec ses allergènes. Le client
            coche ce qu&apos;il ne mange pas et voit les plats qui lui conviennent. Un plat «&nbsp;à vérifier&nbsp;»
            n&apos;y est jamais annoncé comme convenable&nbsp;: le client lit «&nbsp;Demandez au personnel&nbsp;».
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
                  data-page-publique
                  rel="noopener noreferrer"
                  className="block break-all font-medium text-accent hover:underline"
                >
                  {url}
                </a>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={`/menus/allergenes/pdf?e=${est.id}&qr=1`}
                    target="_blank"
                    rel="noopener"
                    className={buttonClass("secondary", "sm")}
                    data-qr-poster
                  >
                    <Printer className="h-4 w-4" aria-hidden /> Affichette à imprimer
                  </a>
                  <CopyButton text={url} label="Copier l'adresse" haut />
                </div>
                <p className="text-xs text-muted">L&apos;affichette montre ce QR en grand, à poser en salle.</p>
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
          {canManage && page?.enabled && dishes.length > 0 && (
            <ServedDishes dishes={rows} establishmentId={est.id} establishmentName={est.name} />
          )}
        </Card>
      )}
    </>
  );
}
