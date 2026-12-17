"use client";
import { useState } from "react";
import { Input, Select } from "./primitives";

/**
 * Choix d'une famille dans la liste existante (v0.259) ; « Nouvelle famille… » ouvre une saisie, que le serveur ramène à une
 * famille existante si elle lui ressemble (fautes, pluriel, accents).
 */
export function FamilySelect({
  id,
  name = "family",
  families,
  defaultValue,
  emptyLabel = "Sans famille",
}: {
  id: string;
  name?: string;
  families: string[];
  defaultValue?: string | null;
  emptyLabel?: string;
}) {
  const list = [...new Set([...families.filter(Boolean), ...(defaultValue ? [defaultValue] : [])])].sort((a, b) =>
    a.localeCompare(b, "fr"),
  );
  const [value, setValue] = useState(defaultValue ?? "");
  const creating = value === "__new__";
  return (
    <div className="space-y-2" data-family-select>
      <Select id={id} name={creating ? undefined : name} value={value} onChange={(e) => setValue(e.target.value)}>
        <option value="">{emptyLabel}</option>
        {list.map((f) => (
          <option key={f} value={f}>
            {f}
          </option>
        ))}
        <option value="__new__">Nouvelle famille…</option>
      </Select>
      {creating && (
        <Input
          name={name}
          maxLength={60}
          autoFocus
          required
          placeholder="Nom de la nouvelle famille"
          aria-label="Nom de la nouvelle famille"
        />
      )}
    </div>
  );
}
