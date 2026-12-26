"use client";
/** Photos par lot : aperçu de ce qui sera posé, image par image. */
import { queNom } from "@/lib/format/lieu";
import { PhoneTable } from "@/components/ui/phone-table";
import { Img } from "@/components/ui/img";
import { ImagePlus } from "lucide-react";
import { Badge, Card, buttonClass, tableClass } from "@/components/ui/primitives";
import { type LotMatch } from "@/lib/services/purchasing/product-photo-lot-rules";
import { shortName } from "./lot-lecture";
import { SKIP, STATUS, type Lot, type Product } from "./lot-etat";

/** Ordre d'affichage de l'aperçu : ce qui sera posé, puis ce qui demande votre choix. */
const ORDER: Record<LotMatch["status"], number> = {
  place: 0,
  plusieurs: 1,
  aucun_produit: 2,
  photo_restaurant: 3,
  deja_en_place: 4,
  doublon: 5,
};

const link = "text-xs font-semibold text-accent underline underline-offset-2 hover:no-underline disabled:opacity-50";

export function ApercuLot({
  l,
  plan,
  counts,
  products,
}: {
  l: Lot;
  plan: LotMatch[];
  counts: NonNullable<Lot["counts"]>;
  products: Product[];
}) {
  const { busy, byPath, toPlace, apply } = l;
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm">
          <strong>{toPlace.length}</strong> sur {plan.length} image{plan.length > 1 ? "s" : ""} seront posées.
          {counts.aucun_produit ? ` ${counts.aucun_produit} sans produit à ce nom.` : ""}
          {counts.plusieurs ? ` ${counts.plusieurs} avec plusieurs produits possibles.` : ""}
          {counts.photo_restaurant ? ` ${counts.photo_restaurant} gardent votre photo.` : ""}
        </p>
        <button
          type="button"
          className={buttonClass("primary", "sm") + " h-10"}
          disabled={!!busy || !toPlace.length}
          onClick={() => void apply()}
          data-photo-lot-apply
        >
          <ImagePlus className="h-4 w-4" aria-hidden /> Poser {toPlace.length} photo{toPlace.length > 1 ? "s" : ""}
        </button>
      </div>
      <PhoneTable className={tableClass + " mt-4"}>
        <thead>
          <tr>
            <th>Image</th>
            <th>Fichier</th>
            <th>Produit</th>
            <th>Résultat</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          {[...plan]
            .sort((a, b) => ORDER[a.status] - ORDER[b.status])
            .map((m) => (
              <tr key={m.file} data-photo-lot-row={m.status}>
                <td>
                  <Img
                    src={byPath.get(m.file)?.url}
                    alt=""
                    className="h-12 w-12 rounded-lg border border-border object-cover"
                  />
                </td>
                <td className="text-xs">{shortName(m.file)}</td>
                <td>
                  <ProduitVise l={l} m={m} />
                </td>
                <td>
                  <Resultat l={l} m={m} />
                </td>
                <td>
                  <Actions l={l} m={m} />
                </td>
              </tr>
            ))}
        </tbody>
      </PhoneTable>
      <datalist id="photo-lot-produits">
        {products.map((p) => (
          <option key={p.id} value={p.name} />
        ))}
      </datalist>
    </Card>
  );
}

/** Produit retrouvé, ou à choisir en tapant son nom. */
function ProduitVise({ l, m }: { l: Lot; m: LotMatch }) {
  const { editing, setEditing, taken, setTaken, chosenOf, viser } = l;
  return (
    <>
      {editing === m.file ? (
        <input
          autoFocus
          list="photo-lot-produits"
          aria-label={`Produit pour ${shortName(m.file)}`}
          placeholder="Tapez le nom du produit…"
          className="h-10 w-full min-w-48 rounded-btn border border-border bg-surface px-2 text-sm"
          onChange={(e) => viser(m, e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setEditing(null);
              setTaken(null);
            }
          }}
          data-photo-lot-choose
        />
      ) : null}
      {editing === m.file && taken ? (
        <p className="mt-1 text-xs font-semibold text-danger" role="alert" data-photo-lot-taken>
          {taken}
        </p>
      ) : null}
      {editing === m.file ? null : chosenOf(m) ? (
        <strong>{chosenOf(m)!.name}</strong>
      ) : "itemName" in m && m.status !== "doublon" ? (
        m.itemName
      ) : m.status === "plusieurs" ? (
        <span className="text-xs text-muted">{m.candidates.join(" · ")}</span>
      ) : m.status === "doublon" ? (
        <span className="text-xs text-muted">même nom ou même image {queNom(shortName(m.itemName))}</span>
      ) : (
        <span className="text-xs text-muted">Donnée manquante : choisissez le produit avec « Changer »</span>
      )}
    </>
  );
}

/** Ce qui arrivera à cette image. */
function Resultat({ l, m }: { l: Lot; m: LotMatch }) {
  const { overrides, chosenOf } = l;
  return overrides[m.file] === SKIP ? (
    <Badge tone="neutral">Ne sera pas posée</Badge>
  ) : chosenOf(m) ? (
    <Badge tone="success">
      {chosenOf(m)!.photo === "restaurant" ? "Remplacera votre photo" : "Sera posée (choisi)"}
    </Badge>
  ) : (
    <Badge tone={STATUS[m.status].tone}>
      {m.status === "place" && m.replaces !== "aucune"
        ? m.replaces === "lot"
          ? "Remplace la photo du lot précédent"
          : "Remplace votre photo"
        : STATUS[m.status].label}
    </Badge>
  );
}

/** Déposer quand même, changer de produit, ne pas poser, annuler. */
function Actions({ l, m }: { l: Lot; m: LotMatch }) {
  const { busy, overrides, editing, changer, setChoice, willPlace } = l;
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1">
      {m.status === "photo_restaurant" && !overrides[m.file] && (
        <button
          type="button"
          className={link}
          disabled={!!busy}
          onClick={() => setChoice(m.file, m.itemId)}
          data-photo-lot-force
        >
          Déposer quand même
        </button>
      )}
      {m.status !== "doublon" && m.status !== "deja_en_place" && (
        <button type="button" className={link} disabled={!!busy} onClick={() => changer(m.file)} data-photo-lot-change>
          {editing === m.file ? "Fermer" : "Changer"}
        </button>
      )}
      {willPlace(m) && (
        <button type="button" className={link} disabled={!!busy} onClick={() => setChoice(m.file, SKIP)}>
          Ne pas poser
        </button>
      )}
      {overrides[m.file] && (
        <button type="button" className={link} disabled={!!busy} onClick={() => setChoice(m.file, null)}>
          Annuler
        </button>
      )}
    </div>
  );
}
