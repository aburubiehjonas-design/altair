/** Produit : messages de retour et proposition de compter en litres ou en kilos. */
import { packName } from "@/lib/purchasing/count-units";
import { unitCount } from "@/lib/format/quantite";
import { FormPending } from "@/components/ui/form-pending";
import { D, formatQuantity } from "@/lib/finance";
import { Alert, Button } from "@/components/ui/primitives";
import { convertContentUnitAction } from "../../product-actions";
import { contentUnitPlan } from "@/lib/services/purchasing/product-content-unit";
import { type Article } from "./commun";

/** Produit créé, unité convertie, ou conversion refusée. */
export function Avis({
  item,
  cree,
  contenance,
}: {
  item: Article;
  cree: boolean;
  /** Résultat du changement d'unité (paramètre de l'adresse). */ contenance: string | string[] | undefined;
}) {
  return (
    <>
      {cree && (
        <div className="mb-4">
          <Alert tone="success" title="Produit créé." />
        </div>
      )}
      {contenance === "1" && (
        <div className="mb-4" data-content-unit-done>
          <Alert
            tone="success"
            title={`Compté en ${item.unit} : 1 ${packName(item.packLabel) ?? "colis"} = ${unitCount(item.packSize ?? "1", item.unit)}.`}
          >
            Le prix, les seuils de stock, les fiches techniques et les commandes en cours sont convertis. Recomptez ce
            produit au prochain inventaire : son dernier comptage était dans l&apos;ancienne unité.
          </Alert>
        </div>
      )}
      {contenance === "doublon" && (
        <div className="mb-4">
          <Alert tone="danger" title="Conversion impossible : ce produit existe déjà dans cette unité.">
            Archivez ou renommez l&apos;un des deux, puis recommencez.
          </Alert>
        </div>
      )}
      {contenance === "partage" && (
        <div className="mb-4">
          <Alert
            tone="danger"
            title="Un autre établissement a une commande en cours ou des seuils de stock pour ce produit : demandez à un responsable de tous les établissements."
          />
        </div>
      )}
      {contenance === "erreur" && (
        <div className="mb-4">
          <Alert tone="danger" title="Conversion impossible : indiquez d'abord la contenance (ex. 1 fût = 30 L)." />
        </div>
      )}
    </>
  );
}

/** Un produit suivi en fûts ou en sacs peut se compter dans l'unité de son contenu. */
export function CompterEn({ item }: { item: Article }) {
  // « Compter en litres » (Jonas, 15/12/2026 : « il fallait mettre 90 litres pour 3 fûts »).
  const plan = contentUnitPlan(item);
  if (!plan) return null;
  const f = formatQuantity(plan.factor);
  return (
    <div
      className="mb-4 flex flex-col gap-3 rounded-2xl border border-accent/40 bg-accent-soft p-4 sm:flex-row sm:items-center"
      data-content-unit
    >
      <p className="min-w-0 flex-1 text-sm">
        <span className="font-semibold">Compter en {plan.to === "L" ? "litres" : "kilos"} ?</span> 1 {plan.from} = {f}{" "}
        {plan.to} : 3 {plan.from}s commandés deviennent {formatQuantity(new D(plan.factor).times(3).toString())}{" "}
        {plan.to} en stock et à la réception.
      </p>
      <form action={convertContentUnitAction}>
        <FormPending />
        <input type="hidden" name="id" value={item.id} />
        <Button type="submit" className="w-full sm:w-auto">
          Compter en {plan.to}
        </Button>
      </form>
    </div>
  );
}
