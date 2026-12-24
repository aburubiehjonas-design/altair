"use client";
import { useLayoutEffect, useRef, type ComponentProps } from "react";

/**
 * Liste déroulante non contrôlée dont la remise à zéro suit `defaultValue`. React met à jour la valeur de départ d'un champ
 * texte ou d'une case, mais jamais celle d'une liste : après un enregistrement, le formulaire remis à zéro montrait l'ancien
 * choix, et un second envoi le remettait sans rien dire (C06-071).
 */
export function KeptSelect({ defaultValue, ref, ...props }: ComponentProps<"select">) {
  const node = useRef<HTMLSelectElement | null>(null);
  const wanted = props.value !== undefined || Array.isArray(defaultValue) ? null : String(defaultValue ?? "");
  const previous = useRef(wanted);
  useLayoutEffect(() => {
    const el = node.current;
    const before = previous.current;
    previous.current = wanted;
    if (!el || wanted === null || before === wanted) return;
    const options = [...el.options];
    if (!options.some((o) => o.value === wanted)) return;
    // Un choix en cours, différent de l'ancienne valeur, n'est pas remplacé.
    const shown = el.value === before ? wanted : el.value;
    for (const o of options) o.defaultSelected = o.value === wanted;
    el.value = shown;
  }, [wanted]);
  return (
    <select
      {...props}
      defaultValue={defaultValue}
      ref={(el) => {
        node.current = el;
        if (typeof ref === "function") return ref(el);
        if (ref) ref.current = el;
      }}
    />
  );
}
