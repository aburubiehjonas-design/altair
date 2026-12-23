"use client";
import { useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";

/**
 * À placer dans un formulaire branché directement sur une action serveur (`<form action={…}>` sans ActionForm) : ses
 * boutons d'envoi sont désactivés tant que l'action n'a pas répondu, pour qu'un deuxième appui ne l'exécute pas deux fois.
 */
export function FormPending() {
  const { pending } = useFormStatus();
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!pending || !form) return;
    const buttons = [...form.querySelectorAll<HTMLButtonElement>("button:not([type=button]):not([type=reset])")].filter(
      (b) => !b.disabled,
    );
    form.setAttribute("aria-busy", "true");
    for (const b of buttons) b.disabled = true;
    return () => {
      form.removeAttribute("aria-busy");
      for (const b of buttons) b.disabled = false;
    };
  }, [pending]);
  return <span ref={ref} hidden />;
}
