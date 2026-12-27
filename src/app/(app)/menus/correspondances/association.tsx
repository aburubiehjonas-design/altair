/** Ventes ↔ fiches : associer un produit vendu à une fiche, ou le mettre hors stock. */
import { deNom } from "@/lib/format/lieu";
import { KeptSelect } from "@/components/ui/kept-select";
import { formatQuantity } from "@/lib/finance";
import { ActionForm } from "@/components/ui/action-form";
import { OpenedSince } from "@/components/ui/opened-since";
import { ignoreProductAction, setMappingAction } from "./actions";
import { RecipeChoice } from "./recipe-choice";
import { input, small, type Fiche } from "./commun";

/** Fiche, portions par vente, code article et portée du changement. */
export function Association({
  label,
  uid,
  recipes,
  current,
  code,
}: {
  label: string;
  uid: string;
  recipes: Fiche[];
  current?: { recipeId: string | null; portionsPerSale: string | null };
  code?: string | null;
}) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <ActionForm
        action={setMappingAction}
        hidden={{ label }}
        submit={
          <>
            Associer<span className="sr-only"> {label}</span>
          </>
        }
        pending="…"
        className="flex flex-wrap items-end gap-2 space-y-0"
        buttonClass={small}
      >
        <OpenedSince />
        <label className="sr-only" htmlFor={`r-${uid}`}>
          Fiche pour {label}
        </label>
        <RecipeChoice
          id={`r-${uid}`}
          label={label}
          current={current?.recipeId ?? null}
          recipes={recipes}
          className={input + " max-w-56"}
        />
        <label className="sr-only" htmlFor={`p-${uid}`}>
          Portions par vente pour {label}
        </label>
        <input
          id={`p-${uid}`}
          name="portionsPerSale"
          defaultValue={current?.portionsPerSale ? formatQuantity(current.portionsPerSale) : "1"}
          inputMode="decimal"
          aria-label={`Portions par vente pour ${label}`}
          title="Portions de la fiche consommées par unité vendue (ex. 0,5 pour une demi-portion)"
          className={input + " w-16 text-right"}
        />
        <input
          name="code"
          defaultValue={code ?? ""}
          maxLength={60}
          aria-label={`Code article ${deNom(label)}`}
          placeholder="Code article"
          title="Code article de la caisse (facultatif) : la vente reste associée même si le libellé change en caisse"
          className={input + " w-28"}
        />
        {current && (
          <KeptSelect
            name="scope"
            defaultValue="aujourdhui"
            aria-label={`Portée du changement pour ${label}`}
            title="Les ventes d'avant gardent l'ancienne association, sauf correction"
            className={input + " max-w-44"}
          >
            <option value="aujourdhui">À partir d&apos;aujourd&apos;hui</option>
            <option value="toujours">Toutes les ventes (correction)</option>
          </KeptSelect>
        )}
      </ActionForm>
      {(!current || current.recipeId) && (
        <ActionForm
          action={ignoreProductAction}
          hidden={{ label, code: code ?? "", scope: current ? "aujourdhui" : "toujours" }}
          submit={
            <>
              Hors stock<span className="sr-only"> : {label}</span>
            </>
          }
          pending="…"
          className="space-y-0"
          buttonClass={small}
        >
          <OpenedSince />
        </ActionForm>
      )}
    </div>
  );
}
