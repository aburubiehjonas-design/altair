"use client";
/** Références cochées : fenêtre de catégorie, de type, de TVA ou de suppression. */
import { X } from "lucide-react";
import { Button, Select, buttonClass } from "@/components/ui/primitives";
import { fermerFenetre, surAnnulation } from "@/lib/web/fermer-fenetre";
import { plural, type ChoixOffres, type OffresProps } from "./offer-bulk-etat";

const TITLES = { family: "Changer de catégorie", category: "Changer de type", vat: "Mettre la TVA" } as const;

export function FenetreOffres({
  c,
  families,
  categories,
  vatOptions,
}: { c: ChoixOffres } & Required<Pick<OffresProps, "families" | "categories" | "vatOptions">>) {
  const { dialog, open, setOpen, n } = c;
  return (
    <dialog
      ref={dialog}
      onCancel={surAnnulation}
      aria-label={open === "delete" ? "Supprimer des références" : TITLES[open ?? "category"]}
      onClose={() => setOpen(null)}
      data-offer-bulk-dialog={open ?? ""}
      className="m-auto w-[min(460px,calc(100vw-2rem))] rounded-3xl border border-border bg-surface p-0 text-fg shadow-float backdrop:bg-fg/30 backdrop:backdrop-blur-sm"
    >
      {open && (
        <>
          <div className="flex items-center justify-between border-b border-border px-6 py-4">
            <h2 className="text-lg font-bold">
              {open === "delete" ? `Supprimer ${plural(n, "référence", "références")} ?` : TITLES[open]}
            </h2>
            <button
              type="button"
              onClick={() => fermerFenetre(dialog.current)}
              aria-label="Fermer"
              className="grid h-10 w-10 place-items-center rounded-full hover:bg-surface-2"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <ContenuFenetre c={c} open={open} families={families} categories={categories} vatOptions={vatOptions} />
          <PiedFenetre c={c} open={open} />
        </>
      )}
    </dialog>
  );
}

/** Ce que l'action va changer, et le choix à faire. */
function ContenuFenetre({
  c,
  open,
  families,
  categories,
  vatOptions,
}: { c: ChoixOffres; open: NonNullable<ChoixOffres["open"]> } & Required<
  Pick<OffresProps, "families" | "categories" | "vatOptions">
>) {
  const { family, setFamily, category, setCategory, vat, setVat, n } = c;
  return (
    <div className="space-y-3 px-6 py-5 text-sm">
      {open === "delete" && (
        <>
          <p>Elles ne seront plus proposées chez ces fournisseurs dans Commandes.</p>
          <p className="text-muted">
            Les produits restent dans vos fiches techniques et inventaires ; les commandes, réceptions et factures
            passées restent intactes.
          </p>
        </>
      )}
      {open === "family" && (
        <>
          <p className="text-muted">
            {plural(n, "référence cochée", "références cochées")} :{" "}
            {n > 1 ? "leurs produits passent" : "son produit passe"} dans la catégorie choisie (les pastilles en haut de
            Mercuriales et de Commander).
          </p>
          <Select
            aria-label="Catégorie"
            value={family}
            onChange={(e) => setFamily(e.target.value)}
            data-offer-bulk-family-select
          >
            <option value="">Sans catégorie (Autres)</option>
            {families.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </Select>
          <p className="text-xs text-muted">
            Une catégorie manque ? Créez-la d&apos;abord avec le bouton « Catégories ».
          </p>
        </>
      )}
      {open === "category" && (
        <>
          <p className="text-muted">
            {plural(n, "référence cochée", "références cochées")} : type de leurs produits, qui range l&apos;inventaire
            (liquide, solide alimentaire, non alimentaire).
          </p>
          <Select
            aria-label="Type de produit"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            data-offer-bulk-category-select
          >
            {categories.map((c) => (
              <option key={c.code} value={c.code}>
                {c.label}
              </option>
            ))}
          </Select>
        </>
      )}
      {open === "vat" && (
        <>
          <p className="text-muted">
            {plural(n, "référence cochée", "références cochées")} : ce taux remplace celui de leurs produits.
          </p>
          <Select
            aria-label="Taux de TVA"
            value={vat}
            onChange={(e) => setVat(e.target.value)}
            data-offer-bulk-vat-select
          >
            {vatOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </>
      )}
      {open !== "delete" && <p className="text-xs text-muted">Toutes les références d&apos;un même produit suivent.</p>}
    </div>
  );
}

function PiedFenetre({ c, open }: { c: ChoixOffres; open: NonNullable<ChoixOffres["open"]> }) {
  const { dialog, family, category, vat, pending, run } = c;
  return (
    <div className="flex justify-end gap-2 border-t border-border px-6 py-4">
      <button type="button" onClick={() => fermerFenetre(dialog.current)} className={buttonClass("ghost", "sm")}>
        Annuler
      </button>
      {open === "delete" ? (
        <Button
          type="button"
          variant="danger"
          size="sm"
          disabled={pending}
          onClick={() => run("delete")}
          data-offer-bulk-confirm
        >
          {pending ? "Suppression…" : "Supprimer"}
        </Button>
      ) : (
        <Button
          type="button"
          size="sm"
          disabled={pending}
          onClick={() => run(open, { family, category, vat }[open])}
          data-offer-bulk-confirm
        >
          {pending ? "Enregistrement…" : "Appliquer"}
        </Button>
      )}
    </div>
  );
}
