"use client";
import { startTransition, useActionState, useState } from "react";
import { Button, Input, Label, Select } from "@/components/ui/primitives";
import { useChanged } from "@/lib/react/use-changed";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { setProductFamilyAction, type ProductState } from "./product-actions";

/** Famille du produit en un geste (v0.229) : liste des familles existantes, « Nouvelle famille… » ouvre un champ. Enregistré au choix. */
export function FamilyPicker({
  itemId,
  family,
  families,
}: {
  itemId: string;
  family: string | null;
  families: string[];
}) {
  const [s, act, pending] = useActionState(sansCoupure(setProductFamilyAction), {
    status: "idle",
    message: null,
  } as ProductState);
  const [value, setValue] = useState(family ?? "");
  // Nouvelle famille enregistrée : la liste la montre, au lieu de rester sur « Nouvelle famille… » (C12-281).
  const [answered, changed] = [useChanged(s), useChanged(family)];
  if (changed || (answered && s.status === "success" && value === "__new__")) setValue(family ?? "");
  const list = [...new Set([...families, ...(family ? [family] : [])])].sort((a, b) => a.localeCompare(b, "fr"));
  const send = (fd: FormData) => startTransition(() => act(fd));
  return (
    <form action={send} className="space-y-2" data-family-picker>
      <input type="hidden" name="id" value={itemId} />
      <Label htmlFor="fam-pick">Famille</Label>
      <Select
        id="fam-pick"
        name="family"
        value={value}
        disabled={pending}
        onChange={(e) => {
          setValue(e.target.value);
          if (e.target.value !== "__new__") {
            const fd = new FormData(e.currentTarget.form!);
            fd.set("family", e.target.value);
            send(fd);
          }
        }}
      >
        <option value="">Sans famille</option>
        {list.map((f) => (
          <option key={f} value={f}>
            {f}
          </option>
        ))}
        <option value="__new__">Nouvelle famille…</option>
      </Select>
      {value === "__new__" && (
        <div className="flex gap-2">
          <Input
            name="newFamily"
            maxLength={60}
            autoFocus
            placeholder="Ex. Poissons"
            aria-label="Nom de la nouvelle famille"
          />
          <Button type="submit" size="sm" disabled={pending}>
            OK
          </Button>
        </div>
      )}
      {s.message && (
        <p role="status" className={s.status === "error" ? "text-xs text-danger" : "text-xs text-success"}>
          {s.message}
        </p>
      )}
    </form>
  );
}
