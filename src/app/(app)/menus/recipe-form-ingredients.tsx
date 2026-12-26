"use client";
/** Les ingrédients et préparations de la fiche, avec leur coût et la conversion des unités. */
import { deNom } from "@/lib/format/lieu";
import { unitCount } from "@/lib/format/quantite";
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { IngredientSelect } from "./ingredient-select";
import { Alert, Button, Input, Select } from "@/components/ui/primitives";
import {
  CONTENT_UNITS,
  contentLabel,
  conversionIssue,
  conversionIssueMessage,
  convertToItemUnit,
  type ItemContent,
} from "@/lib/finance/stock";
import { setProductContentAction } from "../stocks/product-actions";
import { PORTION_UNIT } from "@/lib/finance/recipe-graph";
import { formatEUR } from "@/lib/finance/money";
import { envoiSansCoupure, MESSAGE_COUPURE } from "@/lib/web/coupure-reseau";
import { type Fiche } from "./recipe-form-etat";
import { type Line, type RecipeItemOption, isNum, norm, pct } from "./recipe-form-commun";
/** Un ingrédient : choix, quantité, unité, perte et coût. */
function LigneIngredient({ f, l, i }: { f: Fiche; l: Line; i: number }) {
  const { items, setLines, allowedSubs, resolve, setContents, contentOf, unitsFor, update, preview, shares } = f;
  const r = resolve(l.source);
  const cost = preview?.lineCosts[i];
  const share = shares[i];
  const content = r.item ? contentOf(r.item) : null;
  const issue = r.item ? conversionIssue(l.unit, r.item.unit, content) : null;
  return (
    <div className="grid grid-cols-[1fr_auto] items-center gap-2 rounded-xl border border-border bg-surface-2/60 p-3 lg:grid-cols-[1fr_7rem_6rem_5rem_6rem_4rem_2.5rem] lg:rounded-none lg:border-0 lg:bg-transparent lg:p-0">
      <IngredientSelect
        index={i + 1}
        source={l.source}
        items={items}
        subs={allowedSubs}
        onChoose={(source) => {
          const u = unitsFor(source);
          update(l.key, { source, unit: u.includes(l.unit) ? l.unit : (u[0] ?? l.unit) });
        }}
      />
      <div className="col-span-2 flex flex-wrap items-center gap-2 lg:contents">
        <Input
          aria-label={`Quantité ${i + 1}`}
          inputMode="decimal"
          value={l.quantity}
          onChange={(e) => update(l.key, { quantity: e.target.value })}
          className="h-10 min-w-0 flex-1 basis-20 text-right text-meta lg:h-9"
          placeholder="0,250"
        />
        <Select
          aria-label={`Unité ${i + 1}`}
          value={l.unit}
          onChange={(e) => update(l.key, { unit: e.target.value })}
          className="h-10 min-w-0 flex-1 basis-20 text-meta lg:h-9"
        >
          {(unitsFor(l.source).length ? unitsFor(l.source) : [l.unit]).map((u) => (
            <option key={u} value={u}>
              {u === PORTION_UNIT ? "portion(s)" : u || "—"}
            </option>
          ))}
        </Select>
        <Input
          aria-label={`Perte de préparation ${i + 1} (%)`}
          inputMode="decimal"
          value={l.waste}
          onChange={(e) => update(l.key, { waste: e.target.value })}
          className="h-10 min-w-0 flex-1 basis-20 text-right text-meta lg:h-9"
          placeholder="Perte %"
          title="Perte de préparation en % du brut (épluchage, parage, cuisson). Renseignée, la quantité est nette."
        />
      </div>
      <span className="num text-sm lg:text-right">
        {cost && l.quantity.trim() ? (
          formatEUR(cost)
        ) : cost === null && l.source ? (
          <span className="text-xs text-warning">{issue ? "unité ?" : "prix ?"}</span>
        ) : (
          "—"
        )}
      </span>
      <span className="num hidden text-right text-xs text-muted lg:block">{share ? pct(share) : ""}</span>
      <button
        type="button"
        onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
        className="grid h-10 w-9 place-items-center justify-self-end rounded-btn text-muted hover:bg-danger/8 hover:text-danger"
        aria-label={`Retirer l'ingrédient ${i + 1}`}
      >
        <Trash2 className="h-4 w-4" />
      </button>
      {r.item && (issue || (content && l.unit !== r.item.unit)) && (
        <UnitNote
          item={r.item}
          unit={l.unit}
          quantity={l.quantity}
          content={content}
          issue={issue}
          onContent={(c) => setContents((m) => ({ ...m, [r.item!.id]: c }))}
        />
      )}
    </div>
  );
}

/** La liste des ingrédients pour la recette entière. */
export function Ingredients({ f }: { f: Fiche }) {
  const { items, lines, allowedSubs, add } = f;
  return (
    <section>
      <h3 className="mb-3 text-body font-semibold text-fg">Ingrédients et préparations (pour la recette entière)</h3>
      {!items.length && !allowedSubs.length ? (
        <Alert tone="info" title="Aucun produit disponible">
          Créez d&apos;abord vos produits dans Stock, ou saisissez une facture d&apos;achat.
        </Alert>
      ) : (
        <div className="space-y-2">
          <div
            className="hidden grid-cols-[1fr_7rem_6rem_5rem_6rem_4rem_2.5rem] gap-2 px-0.5 text-xs font-semibold text-muted lg:grid"
            aria-hidden
          >
            <span>Ingrédient</span>
            <span className="text-right">Quantité</span>
            <span>Unité</span>
            <span className="text-right" title="Perte de préparation (épluchage, parage, cuisson)">
              Perte %
            </span>
            <span className="text-right">Coût</span>
            <span className="text-right">Part</span>
            <span />
          </div>
          {lines.map((l, i) => (
            <LigneIngredient key={l.key} f={f} l={l} i={i} />
          ))}
          <Button type="button" variant="secondary" size="sm" onClick={add}>
            <Plus className="h-4 w-4" /> Ajouter un ingrédient
          </Button>
          <p className="text-xs text-muted">
            Unité : dosez en L, cl, ml, kg ou g, même un produit acheté à la bouteille ou à la pièce. ALTAIR convertit
            seul vers l&apos;unité d&apos;achat (ex. 4 cl d&apos;une bouteille de 75 cl) ; il ne convertit jamais un
            poids en volume sans densité connue.
          </p>
          <p className="text-xs text-muted">
            Perte % : part perdue à la préparation (ex. 20 % pour des carottes épluchées). Renseignée, la quantité
            saisie est nette et ALTAIR compte le brut (nette ÷ (1 − perte)) dans le coût, le stock et les commandes.
          </p>
          {allowedSubs.length > 0 && (
            <p className="text-xs text-muted">
              Les préparations (fond, sauce, pâte…) sont vos autres fiches : leur coût et leurs allergènes sont repris
              automatiquement.
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * Sous une ligne : la conversion faite (« 1 bouteille = 75 cl · 4 cl = 0,053 bouteille ») ou ce qui manque.
 * Bouteille sans contenance : saisie sur place, enregistrée sur le produit (repris par toutes les fiches).
 */
function UnitNote({
  item,
  unit,
  quantity,
  content,
  issue,
  onContent,
}: {
  item: RecipeItemOption;
  unit: string;
  quantity: string;
  content: ItemContent | null;
  issue: ReturnType<typeof conversionIssue>;
  onContent: (c: ItemContent) => void;
}) {
  const [q, setQ] = useState("");
  const [u, setU] = useState<string>(["kg", "g"].includes(unit) ? unit : unit === "L" || unit === "ml" ? unit : "cl");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    const r = await envoiSansCoupure(setProductContentAction(item.id, q, u), {
      ok: false as const,
      message: MESSAGE_COUPURE,
      content: null,
    });
    setBusy(false);
    if (r.ok && r.content) onContent(r.content);
    else setErr(r.message ?? "Contenance non enregistrée.");
  };
  if (!issue && content) {
    let conv: string | null = null;
    if (isNum(quantity)) {
      try {
        conv = unitCount(convertToItemUnit(norm(quantity), unit, item.unit, content).toDecimalPlaces(4), item.unit);
      } catch {
        conv = null;
      }
    }
    return (
      <p className="col-span-2 text-xs text-muted lg:col-span-7">
        {contentLabel(item.unit, content)}
        {content.detected ? " (lu dans le nom du produit)" : ""}
        {conv ? ` · ${quantity.trim()} ${unit} = ${conv}` : ""}
      </p>
    );
  }
  if (!issue) return null;
  return (
    <div className="col-span-2 rounded-btn bg-warning/8 px-3 py-2 text-xs text-fg lg:col-span-7" role="status">
      <p>{conversionIssueMessage(issue, item.name, item.unit, unit)}</p>
      {issue === "content" && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span>1 {item.unit} =</span>
          <Input
            aria-label={`Volume ou poids d'une ${item.unit} ${deNom(item.name)}`}
            inputMode="decimal"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="75"
            className="h-9 w-20 text-right text-meta"
          />
          <Select aria-label="Unité" value={u} onChange={(e) => setU(e.target.value)} className="h-9 w-20 text-meta">
            {CONTENT_UNITS.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </Select>
          <Button type="button" size="sm" variant="secondary" disabled={busy || !q.trim()} onClick={save}>
            {busy ? "Enregistrement…" : "Enregistrer sur le produit"}
          </Button>
          {err && (
            <span role="alert" className="text-danger">
              {err}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
