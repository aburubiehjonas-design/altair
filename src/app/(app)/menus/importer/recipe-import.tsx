"use client";
import { Download, FileSpreadsheet, Upload } from "lucide-react";
import { Alert, Button } from "@/components/ui/primitives";
import { ApercuFiches, ImportFini } from "./recipe-import-parties";
import { useImportFiches } from "./recipe-import-etat";

/**
 * Import de fiches techniques (v0.325) : modèle à télécharger, dépôt du fichier, aperçu fiche par fiche
 * (ingrédient relié à quel produit, ce qui bloque), puis création des fiches cochées.
 */
export function RecipeImport({ canCreateProducts }: { canCreateProducts: boolean }) {
  const etat = useImportFiches(canCreateProducts);
  const { input, file, createMissing, setCreateMissing, state, pending, importing, preview } = etat;
  if (state.status === "done") return <ImportFini result={state.result} />;
  const plan = state.status === "preview" ? state.plan : null;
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
          onChange={(e) => {
            const f = e.target.files?.[0];
            // Champ vidé : le même fichier corrigé puis rechoisi doit être relu, le navigateur ne disait rien (C12-289).
            e.target.value = "";
            if (f) preview(f);
          }}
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
      {canCreateProducts ? (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 h-5 w-5"
            checked={createMissing}
            // Changée pendant l'import, la case relançait un aperçu qui remplaçait le résultat (C12-292).
            disabled={pending && importing}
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
      ) : (
        // Créer un produit demande le droit des stocks : proposée quand même, la case faisait refuser tout l'import (CMD-383).
        <p className="text-sm text-muted" data-creation-produits-refusee>
          Un ingrédient que vous n&apos;avez pas encore bloque sa fiche : demandez à la personne qui gère les stocks de
          créer le produit d&apos;abord.
        </p>
      )}
      {pending && (
        <p className="text-sm text-muted" aria-live="polite">
          {importing ? "Création des fiches…" : "Lecture du fichier…"}
        </p>
      )}
      {state.status === "error" && <Alert tone="danger" title={state.message} />}
      {plan && <ApercuFiches plan={plan} etat={etat} />}
    </div>
  );
}
