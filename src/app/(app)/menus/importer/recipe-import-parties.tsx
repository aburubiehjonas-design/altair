"use client";
/** Morceaux d'affichage de l'import de fiches : aperçu, fiche lue, résultat. L'état est dans `recipe-import-etat.ts`. */
import { pluriel } from "@/lib/format/pluriel";
import Link from "next/link";
import { CheckCircle2, ChevronDown } from "lucide-react";
import { Alert, Badge, Button } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import type { RecipeImportPlan, RecipeImportResult } from "@/lib/services/purchasing/recipe-import";
import type { ImportFiches } from "./recipe-import-etat";

type Fiche = RecipeImportPlan["recipes"][number];
const fr = (v: string | null) => (v ?? "").replace(".", ",");
const MATCH_LABEL = { item: "produit", recipe: "fiche", file: "fiche du fichier", new: "à créer" } as const;

export function ImportFini({ result: r }: { result: RecipeImportResult }) {
  return (
    <div className="space-y-4">
      <Alert
        tone="success"
        title={`${r.created.length} fiche${r.created.length > 1 ? "s" : ""} créée${r.created.length > 1 ? "s" : ""}`}
      >
        {r.productsCreated > 0 && (
          <p>
            {r.productsCreated} produit{r.productsCreated > 1 ? "s" : ""} créé{r.productsCreated > 1 ? "s" : ""} :
            indiquez leur prix (ou saisissez une facture) pour que le coût se calcule.
          </p>
        )}
        {r.skipped.length > 0 && <p>Non importées : {r.skipped.join(", ")}.</p>}
      </Alert>
      {r.failed.length > 0 && (
        <Alert tone="danger" title="Fiches refusées">
          {r.failed.map((f) => (
            <p key={f.name}>
              {f.name} : {f.reason}
            </p>
          ))}
        </Alert>
      )}
      <ul className="space-y-1 text-sm">
        {r.created.map((c) => (
          <li key={c.id}>
            <Link className="text-accent underline-offset-2 hover:underline" href={`/menus/${c.id}`}>
              {c.name}
            </Link>
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Link href="/menus" className="text-sm font-medium text-accent">
          Voir toutes les fiches
        </Link>
      </div>
    </div>
  );
}

function LignesFiche({ lines }: { lines: Fiche["lines"] }) {
  return (
    <table className="mt-2 w-full text-xs">
      <thead className="text-left text-muted">
        <tr>
          <th className="py-1 font-medium">Ligne</th>
          <th className="font-medium">Ingrédient du fichier</th>
          <th className="pr-4 text-right font-medium">Quantité</th>
          <th className="font-medium">Relié à</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l) => (
          <tr key={l.row} className={cn("border-t border-border", l.problem && "text-warning")}>
            <td className="py-1 text-muted">{l.row}</td>
            <td>{l.ingredient}</td>
            <td className="num pr-4 text-right whitespace-nowrap">
              {fr(l.quantity)} {l.unit ?? ""}
            </td>
            <td>
              {l.match ? (
                <>
                  {l.match.name}{" "}
                  <span className="text-muted">
                    ({MATCH_LABEL[l.match.kind]}, {l.match.unit})
                  </span>
                </>
              ) : (
                <span>—</span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function TitreFiche({ r }: { r: Fiche }) {
  return (
    <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2">
      <span className="font-medium">{r.name}</span>
      <span className="text-xs text-muted">
        {fr(r.portions)} portion{Number(r.portions) > 1 ? "s" : ""}
        {r.sellingPriceTtc ? ` · ${fr(r.sellingPriceTtc)} € TTC` : ""}
        {r.yieldQuantity ? ` · rendement ${fr(r.yieldQuantity)} ${r.yieldUnit}` : ""} · {r.lines.length} ingrédient
        {r.lines.length > 1 ? "s" : ""}
      </span>
      <Badge tone={r.status === "ready" ? "success" : r.status === "exists" ? "neutral" : "warning"}>
        {r.status === "ready" ? "Prête" : r.status === "exists" ? "Existe déjà" : "À corriger"}
      </Badge>
      <ChevronDown className="ml-auto h-4 w-4 shrink-0 text-muted group-open:rotate-180" aria-hidden />
      {r.portionsAssumed && r.status !== "exists" && (
        <span className="w-full text-xs text-warning">
          Portions absentes du fichier : comptée pour 1. À corriger sur la fiche si elle en donne plus.
        </span>
      )}
      {r.categoryUnknown && r.status !== "exists" && (
        <span className="w-full text-xs text-warning">
          Catégorie « {r.category} » absente de votre carte : la fiche sera sans catégorie.
        </span>
      )}
      {/* Ce qui bloque se lit sans ouvrir la fiche : rien ne disait qu'elle s'ouvrait (C03-300). */}
      {r.problems.length > 0 && (
        <ul className="w-full space-y-0.5 text-xs text-warning">
          {r.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
    </summary>
  );
}

function FicheLue({ r, checked, onCheck }: { r: Fiche; checked: boolean; onCheck: (on: boolean) => void }) {
  return (
    <li className="flex items-start gap-2 p-3">
      {/* À côté du titre repliable, pas dedans : une case dans un bouton n'est pas annoncée. */}
      {r.status === "ready" && (
        <input
          type="checkbox"
          aria-label={`Importer ${r.name}`}
          className="mt-0.5 h-5 w-5 shrink-0"
          checked={checked}
          onChange={(e) => onCheck(e.target.checked)}
        />
      )}
      <details className="group min-w-0 flex-1">
        <TitreFiche r={r} />
        <LignesFiche lines={r.lines} />
      </details>
    </li>
  );
}

/** Ce qui sera créé, fiche par fiche, et le bouton qui importe. */
export function ApercuFiches({ plan, etat }: { plan: RecipeImportPlan; etat: ImportFiches }) {
  const { skip, setSkip, pending, doImport, failure } = etat;
  // Ce qui bloque d'abord : dans un fichier de 100 fiches, la seule à corriger se perdait au milieu des autres.
  const recipes = [...plan.recipes].sort((x, y) => Number(y.status === "blocked") - Number(x.status === "blocked"));
  const ready = plan.recipes.filter((r) => r.status === "ready" && !skip.has(r.name)).length;
  return (
    <div className="space-y-3">
      <p className="text-sm">
        <strong>{plan.recipes.length}</strong> fiche{plan.recipes.length > 1 ? "s" : ""} lue
        {plan.recipes.length > 1 ? "s" : ""} :{" "}
        {pluriel(plan.recipes.filter((r) => r.status === "ready").length, "prête")},{" "}
        {plan.recipes.filter((r) => r.status === "blocked").length} à corriger,{" "}
        {plan.recipes.filter((r) => r.status === "exists").length} déjà dans ALTAIR.
        {plan.newProducts.length > 0 && (
          <>
            {" "}
            {plan.newProducts.length} produit{plan.newProducts.length > 1 ? "s" : ""} à créer :{" "}
            {plan.newProducts
              .slice(0, 5)
              .map((p) => p.name)
              .join(", ")}
            {plan.newProducts.length > 5 && ` et ${pluriel(plan.newProducts.length - 5, "autre")}`}.
          </>
        )}
      </p>
      <p className="text-xs text-muted">
        TVA à la création : 20 % pour les boissons alcoolisées reconnues, 10 % pour le reste. Vérifiez-la sur chaque
        fiche.
      </p>
      <ul className="divide-y divide-border rounded-xl border border-border">
        {recipes.map((r) => (
          <FicheLue
            key={r.name}
            r={r}
            checked={!skip.has(r.name)}
            onCheck={(on) =>
              setSkip((s) => {
                const n = new Set(s);
                if (on) n.delete(r.name);
                else n.add(r.name);
                return n;
              })
            }
          />
        ))}
      </ul>
      {!ready && (
        <p className="text-meta text-muted" data-why-off>
          {plan.recipes.some((r) => r.status === "ready")
            ? "Cochez au moins une fiche prête."
            : "Aucune fiche prête : corrigez les lignes signalées dans votre fichier, puis relisez-le."}
        </p>
      )}
      {failure && <Alert tone="danger" title={failure} />}
      <Button type="button" onClick={doImport} disabled={pending || !ready}>
        <CheckCircle2 className="h-4 w-4" /> Importer {ready} fiche{ready > 1 ? "s" : ""}
      </Button>
    </div>
  );
}
