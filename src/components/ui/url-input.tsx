"use client";
import { type ComponentProps } from "react";
import { completerAdresse } from "@/lib/web/adresse-web";

/**
 * Champ « adresse d'un site » : « www.monresto.fr », copié tel quel d'un navigateur, était refusé (« entrez une URL ») sans dire
 * qu'il manquait « https:// ». Il est complété en quittant le champ, ou en appuyant sur Entrée.
 */
export function UrlInput(props: Omit<ComponentProps<"input">, "type">) {
  const complete = (el: HTMLInputElement) => {
    const next = completerAdresse(el.value);
    if (next === el.value) return;
    // Comme une saisie : un champ suivi par la page reçoit aussi la nouvelle valeur.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, next);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  return (
    <input
      {...props}
      type="url"
      onBlur={(e) => {
        complete(e.currentTarget);
        props.onBlur?.(e);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") complete(e.currentTarget);
        props.onKeyDown?.(e);
      }}
    />
  );
}
