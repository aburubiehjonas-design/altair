"use client";
import { useActionState, useEffect, useMemo, useState } from "react";
import { Printer } from "lucide-react";
import { Alert, Input, Label, Select } from "@/components/ui/primitives";
import type { FormState } from "@/components/ui/action-form";
import { KITCHEN_LABEL_KINDS, LABEL_FORMATS, SERVICES, labelDlc, type KitchenLabelKind } from "@/lib/haccp/kitchen-labels";
import { allergenLabel } from "@/lib/recipes/allergens";
import { printLabelAction } from "./actions";

const idle: FormState = { status: "idle", message: null };
const frDay = (iso: string) => iso.split("-").reverse().join("/");
const FORMAT_KEY = "altair.etiquettes.format";

export interface LabelRecipe { id: string; name: string; course: string; shelfLifeDays: number | null; storageNote: string | null; allergens: string[]; traces: string[] }
export interface LabelItem { id: string; name: string; openedShelfLifeDays: number | null; allergens: string[]; traces: string[] }

export function LabelForm({ establishmentId, recipes, items, canManage, today, defaultService, initialKind = "production", initialRecipeId = "" }: {
  establishmentId: string; recipes: LabelRecipe[]; items: LabelItem[]; canManage: boolean; today: string; defaultService: "midi" | "soir"; initialKind?: KitchenLabelKind; initialRecipeId?: string;
}) {
  const [s, dispatch, pending] = useActionState(printLabelAction, idle);
  const [kind, setKind] = useState<KitchenLabelKind>(initialKind);
  const [recipeId, setRecipeId] = useState(initialRecipeId);
  const [itemId, setItemId] = useState("");
  const [days, setDays] = useState("");
  const [originalDlc, setOriginalDlc] = useState("");
  const [format, setFormat] = useState("62x100");
  useEffect(() => { try { const f = localStorage.getItem(FORMAT_KEY); if (f && LABEL_FORMATS.some((x) => x.code === f)) setFormat(f); } catch { /* stockage indisponible */ } }, []);
  useEffect(() => {
    if (s.status === "success" && s.link) { try { window.open(s.link, "_blank", "noopener"); } catch { /* fenêtre bloquée : le bouton reste affiché */ } }
  }, [s]);

  const recipe = recipes.find((r) => r.id === recipeId) ?? null;
  const item = items.find((i) => i.id === itemId) ?? null;
  const saved = kind === "ouverture" ? item?.openedShelfLifeDays ?? null : kind === "production" ? recipe?.shelfLifeDays ?? null : 5;
  // La durée enregistrée sur la fiche ou le produit s'affiche dès qu'on le choisit.
  useEffect(() => { setDays(saved === null || kind === "temoin" ? "" : String(saved)); }, [saved, kind]);
  const allergens = kind === "ouverture" ? item?.allergens ?? [] : recipe?.allergens ?? [];
  const traces = kind === "ouverture" ? item?.traces ?? [] : recipe?.traces ?? [];
  const n = days.trim() === "" ? saved : Number(days);
  const preview = useMemo(() => labelDlc({ kind, day: today, days: n === null || Number.isNaN(n) ? null : n, originalDlc: originalDlc || null }), [kind, today, n, originalDlc]);
  const courses = useMemo(() => [...new Set(recipes.map((r) => r.course))], [recipes]);
  const big = "h-12 text-base";

  return (
    <form action={dispatch} className="space-y-4">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <input type="hidden" name="kind" value={kind} />
      <div className="grid grid-cols-3 gap-2" role="group" aria-label="Type d'étiquette">
        {KITCHEN_LABEL_KINDS.map((k) => (
          <button key={k.code} type="button" onClick={() => setKind(k.code)} aria-pressed={kind === k.code}
            className={`min-h-14 rounded-xl border px-2 text-sm font-semibold touch-manipulation ${kind === k.code ? "border-accent bg-accent-soft text-fg" : "border-border bg-surface text-muted shadow-xs hover:border-border-strong hover:bg-surface-2 hover:text-fg"}`}>
            {k.short}
          </button>
        ))}
      </div>
      <p className="text-xs text-muted">{KITCHEN_LABEL_KINDS.find((k) => k.code === kind)!.hint}</p>

      {kind !== "ouverture" ? (
        <div>
          <Label htmlFor="lb-recipe" required={kind === "production"}>{kind === "production" ? "Préparation (fiche technique)" : "Plat"}</Label>
          <Select id="lb-recipe" name="recipeId" value={recipeId} onChange={(e) => setRecipeId(e.target.value)} className={big} required={kind === "production"}>
            <option value="">Choisir…</option>
            {courses.map((c) => (
              <optgroup key={c} label={c === "preparation" ? "Préparations" : c.charAt(0).toUpperCase() + c.slice(1)}>
                {recipes.filter((r) => r.course === c).map((r) => <option key={r.id} value={r.id}>{r.name}{r.shelfLifeDays ? ` · J+${r.shelfLifeDays}` : ""}</option>)}
              </optgroup>
            ))}
          </Select>
          {!recipes.length && <p className="mt-1 text-xs text-warning">Aucune fiche technique : créez-la dans Menus pour imprimer sa composition.</p>}
          {kind === "temoin" && !recipeId && <Input name="productLabel" placeholder="ou nom du plat servi" aria-label="Nom du plat" className={`mt-2 ${big}`} maxLength={160} />}
        </div>
      ) : (
        <div>
          <Label htmlFor="lb-item">Produit entamé</Label>
          <Select id="lb-item" name="itemId" value={itemId} onChange={(e) => setItemId(e.target.value)} className={big}>
            <option value="">Choisir…</option>
            {items.map((i) => <option key={i.id} value={i.id}>{i.name}{i.openedShelfLifeDays ? ` · J+${i.openedShelfLifeDays}` : ""}</option>)}
          </Select>
          {!itemId && <Input name="productLabel" placeholder="ou nom du produit" aria-label="Nom du produit" className={`mt-2 ${big}`} maxLength={160} />}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        {kind !== "temoin" ? (
          <div>
            <Label htmlFor="lb-days" required={saved === null}>{kind === "ouverture" ? "Jours après ouverture" : "Jours de conservation"}</Label>
            <Input id="lb-days" name="days" inputMode="numeric" pattern="[0-9]*" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, "").slice(0, 2))} placeholder={saved === null ? "ex. 3" : String(saved)} className={big} />
          </div>
        ) : (
          <div>
            <Label htmlFor="lb-service">Service</Label>
            <Select id="lb-service" name="service" defaultValue={defaultService} className={big}>
              {SERVICES.map((x) => <option key={x.code} value={x.code}>{x.label}</option>)}
            </Select>
          </div>
        )}
        <div>
          <Label htmlFor="lb-day">{kind === "ouverture" ? "Ouvert le" : kind === "temoin" ? "Service du" : "Fabriqué le"}</Label>
          <Input id="lb-day" name="day" type="date" defaultValue={today} max={today} className={big} />
        </div>
      </div>

      {kind === "ouverture" && (
        <div className="grid grid-cols-2 gap-3">
          <div><Label htmlFor="lb-odlc">DLC d&apos;origine</Label><Input id="lb-odlc" name="originalDlc" type="date" value={originalDlc} onChange={(e) => setOriginalDlc(e.target.value)} className={big} /></div>
          <div><Label htmlFor="lb-slot">Lot fournisseur</Label><Input id="lb-slot" name="supplierLot" maxLength={60} className={big} placeholder="facultatif" /></div>
        </div>
      )}
      {kind === "production" && (
        <div><Label htmlFor="lb-qty">Quantité</Label><Input id="lb-qty" name="quantity" maxLength={40} className={big} placeholder="ex. 2 L, 4 portions (facultatif)" /></div>
      )}

      <div className="rounded-xl border border-border bg-surface-2/60 p-4 text-sm text-fg" aria-live="polite">
        {preview ? (
          <p><span className="text-muted">{kind === "temoin" ? "À garder jusqu'au" : kind === "ouverture" ? "DLC secondaire" : "DLC"}</span>{" "}
            <strong className="num text-lg font-bold tracking-tight">{frDay(preview.dlc)}</strong>{preview.capped && <span className="ml-2 text-xs text-warning">plafonnée à la DLC d&apos;origine</span>}</p>
        ) : <p className="text-muted">Indiquez la durée de conservation décidée par l&apos;équipe : ALTAIR ne l&apos;invente pas.</p>}
        <p className="mt-1">
          <span className="text-muted">Allergènes </span>
          {allergens.length ? allergens.map((a) => <strong key={a} className="mr-1 inline-block rounded-full bg-danger/8 px-2 text-[13px] font-semibold text-danger">{allergenLabel(a)}</strong>)
            : <span className="text-muted">{kind === "ouverture" ? (item ? "aucun déclaré sur la fiche produit" : "—") : recipe ? "aucun déclaré" : "—"}</span>}
          {traces.length > 0 && <span className="ml-1 text-xs text-muted">· traces : {traces.map(allergenLabel).join(", ")}</span>}
        </p>
        {kind === "production" && recipe?.storageNote && <p className="mt-1 text-xs text-muted">{recipe.storageNote}</p>}
      </div>

      <div className="grid grid-cols-[1fr_auto] gap-3">
        <div>
          <Label htmlFor="lb-format">Rouleau</Label>
          <Select id="lb-format" name="format" value={format} onChange={(e) => { setFormat(e.target.value); try { localStorage.setItem(FORMAT_KEY, e.target.value); } catch { /* stockage indisponible */ } }} className={big}>
            {LABEL_FORMATS.map((f) => <option key={f.code} value={f.code}>{f.label}</option>)}
          </Select>
        </div>
        <div className="w-24">
          <Label htmlFor="lb-copies">Nombre</Label>
          <Input id="lb-copies" name="copies" type="number" min={1} max={50} defaultValue={1} className={big} />
        </div>
      </div>
      {canManage && kind !== "temoin" && days !== "" && Number(days) > 0 && Number(days) !== saved && (recipe || item) && (
        <label className="flex items-center gap-2 text-[13px] font-medium text-fg/90"><input type="checkbox" name="remember" className="h-5 w-5" /> Mémoriser J+{days} pour « {kind === "ouverture" ? item?.name : recipe?.name} »</label>
      )}
      <button type="submit" disabled={pending} className="inline-flex h-14 w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 text-base font-semibold text-white shadow-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none touch-manipulation">
        <Printer className="h-5 w-5" aria-hidden /> {pending ? "Préparation…" : "Imprimer l'étiquette"}
      </button>
      <div aria-live="polite">
        {s.status === "error" && s.message && <Alert tone="danger" title={s.message} />}
        {s.status === "success" && s.link && (
          <div className="space-y-2">
            <Alert tone="success" title="Étiquette enregistrée">{s.message}</Alert>
            <a href={s.link} target="_blank" rel="noopener" className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-border bg-surface px-4 text-sm font-semibold text-accent shadow-xs hover:border-border-strong hover:bg-surface-2">
              <Printer className="h-4 w-4" aria-hidden /> Ouvrir le PDF et imprimer
            </a>
          </div>
        )}
      </div>
    </form>
  );
}
