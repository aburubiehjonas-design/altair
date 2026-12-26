"use client";
import { HolidayDelivery } from "./holiday-delivery";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import { type OtherItem } from "./editeur-produits";
import { type OrderEditorState } from "./editeur-etat";

/** Changements non enregistrés retrouvés sur l'appareil. */
export function OrderDraftNotice({ o }: { o: OrderEditorState }) {
  const { draft, resume } = o;
  return (
    <Alert tone="warning" title="Des changements non enregistrés ont été retrouvés sur cet appareil">
      <div className="mt-2 flex flex-wrap gap-2" data-order-draft>
        <Button type="button" size="sm" onClick={resume}>
          Reprendre
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={draft.drop}>
          Effacer
        </Button>
      </div>
    </Alert>
  );
}

/** Date de livraison souhaitée et commentaire. */
export function OrderHead({ o, today }: { o: OrderEditorState; today?: string }) {
  const { head, setHead } = o;
  return (
    <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
      <div>
        <Label htmlFor="e-date" required>
          Livraison souhaitée
        </Label>
        <Input
          id="e-date"
          type="date"
          min={today}
          value={head.expectedDate}
          onChange={(e) => setHead({ ...head, expectedDate: e.target.value })}
        />
        <HolidayDelivery date={head.expectedDate} />
      </div>
      <div>
        <Label htmlFor="e-comment">Commentaire pour le fournisseur</Label>
        <Input id="e-comment" value={head.comment} onChange={(e) => setHead({ ...head, comment: e.target.value })} />
      </div>
    </div>
  );
}

/** Recommandations, filtre et recherche. */
export function OrderTools({ o }: { o: OrderEditorState }) {
  const { q, setQ, onlyFilled, setOnlyFilled, loadSuggestions, suggestions } = o;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {suggestions > 0 && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={loadSuggestions}
          title="Stock cible − stock − en cours de livraison, arrondi au colis"
        >
          Charger les recommandations ({suggestions})
        </Button>
      )}
      <Button type="button" variant="secondary" size="sm" onClick={() => setOnlyFilled((x) => !x)}>
        {onlyFilled ? "Afficher tous les produits" : "Masquer les produits sans quantité"}
      </Button>
      <Input
        aria-label="Rechercher un produit"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Rechercher un produit"
        className="h-9 w-56 text-meta max-sm:order-first max-sm:w-full"
      />
    </div>
  );
}

/** Ajouter un produit d'un autre fournisseur ou sans fournisseur. */
export function OrderAddProduct({ o, others }: { o: OrderEditorState; others: OtherItem[] }) {
  const { rows, toAdd, setToAdd, showOthers, setShowOthers, addOther } = o;
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div>
        <Label htmlFor="e-add">Ajouter un autre produit</Label>
        {/* Options dessinées au premier contact (900 produits : ~65 Ko de HTML en moins à l'ouverture). */}
        <Select
          id="e-add"
          value={toAdd}
          onChange={(e) => setToAdd(e.target.value)}
          onFocus={() => setShowOthers(true)}
          onPointerDown={() => setShowOthers(true)}
          onKeyDown={() => setShowOthers(true)}
          className="h-9 w-64 text-meta"
        >
          <option value="">Choisir…</option>
          {showOthers &&
            others
              .filter((o) => !rows.some((r) => r.itemId === o[0]))
              .map((o) => (
                <option key={o[0]} value={o[0]}>
                  {o[1]}
                </option>
              ))}
        </Select>
      </div>
      <Button type="button" variant="secondary" size="sm" onClick={addOther} disabled={!toAdd}>
        Ajouter
      </Button>
    </div>
  );
}
