"use client";
import { deNom } from "@/lib/format/lieu";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { useActionState, useState, useTransition } from "react";
import { RotateCcw } from "lucide-react";
import { IconPicker } from "@/components/ui/icon-picker";
import { IDLE } from "@/components/ui/action-form";
import { setFamilyIconAction } from "./actions";

type Fam = { family: string; count: number; icon: string; chosen: boolean };

/** Une famille : l'icône s'enregistre dès qu'elle est choisie dans la grille. */
function Row({ f, icons }: { f: Fam; icons: readonly string[] }) {
  const [state, save] = useActionState(sansCoupure(setFamilyIconAction), IDLE);
  const [pending, start] = useTransition();
  const [icon, setIcon] = useState(f.icon);
  const submit = (next: string) => {
    const d = new FormData();
    d.set("family", f.family);
    d.set("icon", next);
    start(() => save(d));
  };
  return (
    <li className="flex items-center gap-3 py-2" data-family-icon={f.family}>
      <IconPicker
        icons={icons}
        value={icon}
        label={`Icône ${deNom(f.family)}`}
        disabled={pending}
        onChange={(i) => {
          setIcon(i);
          submit(i);
        }}
      />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{f.family}</p>
        <p className="text-xs text-muted">
          {f.count} produit{f.count > 1 ? "s" : ""}
          {f.chosen ? "" : " · icône automatique"}
        </p>
      </div>
      {f.chosen && (
        <button
          type="button"
          disabled={pending}
          onClick={() => submit("")}
          aria-label={`Icône automatique pour ${f.family}`}
          title="Revenir à l'icône automatique"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-btn text-muted hover:bg-surface-2 hover:text-fg"
        >
          <RotateCcw className="h-4 w-4" />
        </button>
      )}
      {state.status === "error" && state.message && (
        <p role="alert" className="text-xs text-danger">
          {state.message}
        </p>
      )}
    </li>
  );
}

export function FamilyIcons({ families, icons }: { families: Fam[]; icons: readonly string[] }) {
  return (
    <ul className="grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3" data-family-icons>
      {families.map((f) => (
        <Row key={`${f.family}:${f.icon}:${f.chosen}`} f={f} icons={icons} />
      ))}
    </ul>
  );
}
