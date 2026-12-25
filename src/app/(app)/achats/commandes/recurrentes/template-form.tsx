"use client";
import { NumberFault, numberFault } from "@/components/purchasing/number-fault";
import { unitCount } from "@/lib/format/quantite";
import { useActionState, useMemo, useState } from "react";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import { Stepper } from "@/components/ui/stepper";
import { IDLE } from "@/components/ui/action-form";
import { DraftFound, clearingDraft, useKeptDraft } from "@/components/ui/kept-draft";
import { parseTemplateDraft } from "@/lib/purchasing/form-drafts";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { OpenedSince } from "@/components/ui/opened-since";
import { WEEKDAYS } from "@/lib/purchasing/order-day";
import { frNum, isNum, normNum } from "@/lib/ui/quantity-input";
import { saveTemplateAction } from "./actions";
import { packKey } from "@/lib/purchasing/cart-packs";
import { SearchHits } from "@/components/purchasing/search-hits";
import { sansCoupure } from "@/lib/web/coupure-reseau";

type Item = {
  id: string;
  name: string;
  unit: string;
  packSize: string | null;
  packLabel: string | null;
  supplierId: string | null;
};

export function TemplateForm({
  id,
  establishments,
  suppliers,
  items,
  initial,
  draftKey,
}: {
  id: string | null;
  establishments: { id: string; name: string }[];
  suppliers: { id: string; name: string }[];
  items: Item[];
  initial: {
    establishmentId: string;
    supplierId: string;
    name: string;
    weekdays: number[];
    lines: { itemId: string; amount: string; name?: string; archived?: boolean }[];
  };
  /** Saisie gardée sur l'appareil sous cette clé jusqu'à l'enregistrement. */
  draftKey: string;
}) {
  const send = useMemo(() => clearingDraft(draftKey, saveTemplateAction), [draftKey]);
  const [s, a, p] = useActionState(sansCoupure(send, { uneFois: true }), IDLE);
  const aSubmit = useKeptSubmit(s, a);
  const [head, setHead] = useState({
    establishmentId: initial.establishmentId,
    supplierId: initial.supplierId,
    name: initial.name,
  });
  const [days, setDays] = useState<number[]>(initial.weekdays);
  const [lines, setLines] = useState(initial.lines.map((l) => ({ itemId: l.itemId, amount: frNum(l.amount) })));
  const draft = useKeptDraft(draftKey, JSON.stringify(initial), { head, days, lines }, parseTemplateDraft);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  /** Produits du modèle archivés depuis : ils gardent leur nom, sans être proposés à nouveau. */
  const archived = useMemo(
    () => new Map(initial.lines.filter((l) => l.archived).map((l) => [l.itemId, l])),
    [initial.lines],
  );
  const nameOf = (itemId: string) => byId.get(itemId)?.name ?? archived.get(itemId)?.name ?? "Produit archivé";
  const free = useMemo(() => {
    const taken = new Set(lines.map((l) => l.itemId));
    return items
      .filter((x) => !taken.has(x.id))
      .map((x) => ({ value: x.id, name: x.name, hint: x.unit, supplierId: x.supplierId }));
  }, [items, lines]);
  const faulty = lines.filter((l) => !isNum(l.amount));
  const invalid = faulty.length > 0;
  const payload = JSON.stringify({
    ...head,
    weekdays: days,
    lines: lines
      .filter((l) => isNum(l.amount))
      .map((l) => {
        const it = byId.get(l.itemId);
        return { itemId: l.itemId, amount: normNum(l.amount), pack: it && packKey(it.unit, it.packSize) };
      }),
  });
  return (
    <form data-brouillon="" action={a} onSubmit={aSubmit} className="space-y-5">
      {draft.found && (
        <DraftFound
          title="Une commande récurrente commencée a été retrouvée sur cet appareil"
          onTake={() => {
            setHead(draft.found!.head);
            setDays(draft.found!.days);
            setLines(draft.found!.lines);
          }}
          onDrop={draft.drop}
        />
      )}
      {id && <input type="hidden" name="id" value={id} />}
      {id && <OpenedSince />}
      <input type="hidden" name="payload" value={payload} />
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <Label htmlFor="t-name" required>
            Nom
          </Label>
          <Input
            id="t-name"
            value={head.name}
            onChange={(e) => setHead({ ...head, name: e.target.value })}
            placeholder="Ex. Crèmerie du lundi"
            required
            maxLength={80}
          />
        </div>
        <div>
          <Label htmlFor="t-sup" required>
            Fournisseur
          </Label>
          <Select
            id="t-sup"
            required
            value={head.supplierId}
            onChange={(e) => setHead({ ...head, supplierId: e.target.value })}
          >
            <option value="">Choisir un fournisseur…</option>
            {suppliers.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="t-est" required>
            Établissement
          </Label>
          <Select
            id="t-est"
            value={head.establishmentId}
            onChange={(e) => setHead({ ...head, establishmentId: e.target.value })}
          >
            {establishments.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
        </div>
      </div>
      <fieldset>
        <legend className="mb-2 text-meta font-medium text-fg">Préparer le brouillon automatiquement le</legend>
        <div className="flex flex-wrap gap-2">
          {WEEKDAYS.map((d) => {
            const on = days.includes(d.n);
            return (
              <button
                key={d.n}
                type="button"
                aria-pressed={on}
                onClick={() => setDays((x) => (on ? x.filter((y) => y !== d.n) : [...x, d.n].sort()))}
                className={`h-11 min-w-14 rounded-btn border px-3 text-sm font-semibold ${on ? "border-accent bg-accent text-white" : "border-border bg-surface text-fg hover:border-border-strong"}`}
              >
                {d.short}
              </button>
            );
          })}
        </div>
        <p className="mt-1 text-xs text-muted">
          Aucun jour coché : la liste sert de modèle, préparée seulement quand vous cliquez « Préparer maintenant ».
        </p>
      </fieldset>
      <ul className="divide-y divide-border/60 rounded-xl border border-border">
        {lines.map((l, i) => {
          const it = byId.get(l.itemId);
          return (
            <li key={l.itemId} data-ligne={l.itemId} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
              {/* Nom sur toute la largeur au téléphone (il se coupait en « Prod uit », audit 23/12, tour 10). */}
              <div className="min-w-0 max-sm:basis-full sm:flex-1">
                <p className="font-medium">{nameOf(l.itemId)}</p>
                <p className="text-xs text-muted">
                  {!it
                    ? "Archivé : laissé de côté à la préparation"
                    : it.packSize
                      ? `${it.packLabel ?? "colis"} de ${unitCount(it.packSize, it.unit)}`
                      : it.unit}
                </p>
              </div>
              <Stepper
                label={`Quantité ${nameOf(l.itemId)}`}
                value={l.amount}
                onChange={(v) => setLines((x) => x.map((y, k) => (k === i ? { ...y, amount: v } : y)))}
                invalid={!isNum(l.amount) || undefined}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setLines((x) => x.filter((_, k) => k !== i))}
              >
                Retirer
              </Button>
            </li>
          );
        })}
        {!lines.length && (
          <li className="px-3 py-4 text-sm text-muted">Ajoutez les produits que vous commandez d&apos;habitude.</li>
        )}
      </ul>
      <div className="space-y-2" data-template-add>
        <p className="text-meta font-medium">Ajouter un produit</p>
        <SearchHits
          adding
          label="Rechercher un produit à ajouter"
          noun="produit"
          options={free}
          suggestions={head.supplierId ? free.filter((x) => x.supplierId === head.supplierId) : []}
          onChoose={(itemId) => setLines((x) => [...x, { itemId, amount: "1" }])}
        />
      </div>
      {faulty[0] && (
        <NumberFault
          id={faulty[0].itemId}
          name={nameOf(faulty[0].itemId)}
          why={numberFault(faulty[0].amount, "quantité")}
          others={faulty.length - 1}
        />
      )}
      <Button type="submit" disabled={p || invalid}>
        {p ? "Enregistrement…" : "Enregistrer la commande récurrente"}
      </Button>
      <div aria-live="polite">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
    </form>
  );
}
