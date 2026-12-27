"use client";
/** Inscription : une case, sa faute et sa marque « auto ». */
import { type Dispatch, type ReactNode, type SetStateAction } from "react";
import { ChevronDown } from "lucide-react";
import { Input, Label } from "@/components/ui/primitives";
import { EmailInput } from "@/components/ui/email-input";
import type { Inscription } from "./signup-etat";

/** Cases facultatives repliées : toute la ligne s'ouvre au doigt, et une flèche la distingue d'une case à remplir. */
export const MoreSummary = ({ children }: { children: ReactNode }) => (
  <summary className="flex min-h-11 items-center justify-between gap-2 px-3 text-sm font-medium text-muted">
    {children}
    <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden />
  </summary>
);

const Auto = () => (
  <span
    className="ml-1.5 rounded-full bg-success/12 px-1.5 py-px align-middle text-xs font-semibold text-success"
    data-auto-tag
  >
    auto
  </span>
);

/** Les cases du formulaire, avec la faute à corriger et les cases remplies par l'annuaire. */
export function faireChamps(
  { faute, champFautif, corrige }: Pick<Inscription, "faute" | "champFautif" | "corrige">,
  auto: ReadonlySet<string>,
  setAuto: Dispatch<SetStateAction<ReadonlySet<string>>>,
) {
  const enFaute = (id: string) => champFautif === id && corrige !== faute;
  const surFaute = (id: string) =>
    enFaute(id) ? { "aria-invalid": true, "aria-describedby": `${id}-erreur` } : undefined;
  const messageFaute = (id: string) =>
    enFaute(id) && (
      <p id={`${id}-erreur`} role="alert" className="mt-1 text-sm text-danger" data-signup-erreur>
        {faute.error}
      </p>
    );
  const field = (
    id: string,
    label: string,
    max: number,
    extra: Record<string, string | boolean> = {},
    help?: ReactNode,
  ) => {
    const Champ = extra.type === "email" ? EmailInput : Input;
    return (
      <div>
        <Label htmlFor={id} required={!!extra.required}>
          {label}
          {auto.has(id) && <Auto />}
        </Label>
        <Champ
          id={id}
          name={id}
          maxLength={max}
          {...extra}
          {...surFaute(id)}
          className={auto.has(id) ? "border-success/50 bg-success/6" : undefined}
          onInput={() =>
            auto.has(id) &&
            setAuto((s) => {
              const n = new Set(s);
              n.delete(id);
              return n;
            })
          }
        />
        {messageFaute(id)}
        {help && <p className="mt-1 text-xs text-muted">{help}</p>}
      </div>
    );
  };
  return { field, surFaute, messageFaute };
}
export type Champs = ReturnType<typeof faireChamps>;

export const legend = (n: number, t: string) => (
  <legend className="mb-3 flex items-center gap-2 text-base font-semibold text-fg">
    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent-soft text-xs text-accent">
      {n}
    </span>
    {t}
  </legend>
);
