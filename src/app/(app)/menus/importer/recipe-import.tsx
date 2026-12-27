"use client";
import { pluriel } from "@/lib/format/pluriel";
import { envoiRefuse } from "@/lib/web/poids-envoi";
import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import { CheckCircle2, ChevronDown, Download, FileSpreadsheet, Upload } from "lucide-react";
import { importRecipesAction, previewRecipeImportAction, type RecipeImportState } from "./actions";
import { Alert, Badge, Button } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { envoiSansCoupure, MESSAGE_COUPURE } from "@/lib/web/coupure-reseau";

const fr = (v: string | null) => (v ?? "").replace(".", ",");
const MATCH_LABEL = { item: "produit", recipe: "fiche", file: "fiche du fichier", new: "à créer" } as const;

/**
 * Import de fiches techniques (v0.325) : modèle à télécharger, dépôt du fichier, aperçu fiche par fiche
 * (ingrédient relié à quel produit, ce qui bloque), puis création des fiches cochées.
 */
export function RecipeImport() {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [createMissing, setCreateMissing] = useState(true);
  const [state, setState] = useState<RecipeImportState>({ status: "idle" });
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [pending, start] = useTransition();
  const [importing, setImporting] = useState(false);
  const form = (f: File, missing: boolean) => {
    const fd = new FormData();
    fd.append("file", f);
    if (missing) fd.append("createMissing", "1");
    return fd;
  };
  const preview = (f: File | null, missing = createMissing) => {
    setFile(f);
    setSkip(new Set());
    if (!f) {
      setState({ status: "idle" });
      return;
    }
    setImporting(false);
    const refus = envoiRefuse([f]);
    if (refus) return setState({ status: "error", message: refus });
    start(async () =>
      setState(
        await envoiSansCoupure(previewRecipeImportAction(form(f, missing)), {
          status: "error" as const,
          message: MESSAGE_COUPURE,
        }),
      ),
    );
  };
  const doImport = () => {
    if (!file || state.status !== "preview") return;
    setImporting(true);
    const fd = form(file, createMissing);
    for (const r of state.plan.recipes) if (r.status === "ready" && !skip.has(r.name)) fd.append("only", r.name);
    start(async () =>
      setState(await envoiSansCoupure(importRecipesAction(fd), { status: "error" as const, message: MESSAGE_COUPURE })),
    );
  };

  if (state.status === "done") {
    const r = state.result;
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

  const plan = state.status === "preview" ? state.plan : null;
  // Ce qui bloque d'abord : dans un fichier de 100 fiches, la seule à corriger se perdait au milieu des autres.
  const recipes = plan
    ? [...plan.recipes].sort((x, y) => Number(y.status === "blocked") - Number(x.status === "blocked"))
    : [];
  const ready = plan ? plan.recipes.filter((r) => r.status === "ready" && !skip.has(r.name)).length : 0;
  return (
    <div className="space-y-5">
      <ol className="space-y-1 text-sm text-muted">
        <li>
          1. Téléchargez le modèle, ou gardez votre propre fichier : les colonnes sont reconnues par leur titre (Fiche,
          Portions, Prix de vente TTC, Ingrédient, Quantité, Unité, Perte %).
        </li>
        <li>
          2. Une ligne par ingrédient ; le nom de la fiche peut n&apos;être écrit que sur sa première ligne. Unités : L,
          cl, ml, kg, g, pièce, bouteille…
        </li>
        <li>3. Déposez le fichier, vérifiez l&apos;aperçu, importez.</li>
      </ol>
      <div className="flex flex-wrap items-center gap-3">
        <a
          href="/menus/importer/modele"
          download
          className="inline-flex h-10 items-center gap-2 rounded-btn border border-border px-4 text-sm font-medium text-fg hover:bg-surface-2"
        >
          <Download className="h-4 w-4" /> Télécharger le modèle Excel
        </a>
        <input
          ref={input}
          type="file"
          accept=".xlsx,.csv,.txt"
          className="sr-only"
          aria-label="Fichier de fiches techniques"
          onChange={(e) => preview(e.target.files?.[0] ?? null)}
        />
        <Button type="button" onClick={() => input.current?.click()} disabled={pending}>
          <Upload className="h-4 w-4" /> {file ? "Changer de fichier" : "Choisir le fichier"}
        </Button>
        {file && (
          <span className="inline-flex items-center gap-1 text-sm text-muted">
            <FileSpreadsheet className="h-4 w-4" /> {file.name}
          </span>
        )}
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 h-5 w-5"
          checked={createMissing}
          onChange={(e) => {
            setCreateMissing(e.target.checked);
            if (file) preview(file, e.target.checked);
          }}
        />
        <span>
          Créer les produits que je n&apos;ai pas encore{" "}
          <span className="text-muted">(prix à compléter : le coût reste « Donnée manquante » jusque-là)</span>
        </span>
      </label>
      {pending && (
        <p className="text-sm text-muted" aria-live="polite">
          {importing ? "Création des fiches…" : "Lecture du fichier…"}
        </p>
      )}
      {state.status === "error" && <Alert tone="danger" title={state.message} />}
      {plan && (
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
              <li key={r.name} className="flex items-start gap-2 p-3">
                {/* À côté du titre repliable, pas dedans : une case dans un bouton n'est pas annoncée. */}
                {r.status === "ready" && (
                  <input
                    type="checkbox"
                    aria-label={`Importer ${r.name}`}
                    className="mt-0.5 h-5 w-5 shrink-0"
                    checked={!skip.has(r.name)}
                    onChange={(e) =>
                      setSkip((s) => {
                        const n = new Set(s);
                        if (e.target.checked) n.delete(r.name);
                        else n.add(r.name);
                        return n;
                      })
                    }
                  />
                )}
                <details className="group min-w-0 flex-1">
                  <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2">
                    <span className="font-medium">{r.name}</span>
                    <span className="text-xs text-muted">
                      {fr(r.portions)} portion{Number(r.portions) > 1 ? "s" : ""}
                      {r.sellingPriceTtc ? ` · ${fr(r.sellingPriceTtc)} € TTC` : ""}
                      {r.yieldQuantity ? ` · rendement ${fr(r.yieldQuantity)} ${r.yieldUnit}` : ""} · {r.lines.length}{" "}
                      ingrédient{r.lines.length > 1 ? "s" : ""}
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
                      {r.lines.map((l) => (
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
                </details>
              </li>
            ))}
          </ul>
          {!ready && (
            <p className="text-meta text-muted" data-why-off>
              {plan.recipes.some((r) => r.status === "ready")
                ? "Cochez au moins une fiche prête."
                : "Aucune fiche prête : corrigez les lignes signalées dans votre fichier, puis relisez-le."}
            </p>
          )}
          <Button type="button" onClick={doImport} disabled={pending || !ready}>
            <CheckCircle2 className="h-4 w-4" /> Importer {ready} fiche{ready > 1 ? "s" : ""}
          </Button>
        </div>
      )}
    </div>
  );
}
