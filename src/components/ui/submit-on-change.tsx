"use client";
import { useEffect, useRef } from "react";

/**
 * À placer dans un formulaire GET (v0.431, audit R-05) : un menu ou une date s'appliquent dès qu'on les change.
 * Le bouton « Afficher » disparaît, sauf s'il reste un champ texte (recherche) à valider.
 */
export function SubmitOnChange() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const onChange = (e: Event) => {
      const t = e.target as HTMLInputElement | HTMLSelectElement;
      if (
        t.tagName === "SELECT" ||
        ["date", "month", "week", "radio", "checkbox"].includes((t as HTMLInputElement).type)
      )
        form.requestSubmit();
    };
    form.addEventListener("change", onChange);
    const hasText = !!form.querySelector('input[type="text"], input[type="search"], input:not([type])');
    const button = form.querySelector<HTMLButtonElement>('button[type="submit"], button:not([type])');
    if (button && !hasText) button.hidden = true;
    return () => {
      form.removeEventListener("change", onChange);
      if (button) button.hidden = false;
    };
  }, []);
  return <span ref={ref} hidden />;
}
