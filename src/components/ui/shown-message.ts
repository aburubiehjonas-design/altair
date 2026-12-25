"use client";
import { useEffect, useRef } from "react";
import { showFormMessage } from "@/components/ui/kept-submit";

/** Même chose pour un formulaire qui s'envoie sans `useKeptSubmit` : à poser en `ref` sur le `<form>`. */
export function useShownMessage(state: { message?: string | null }) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (form.current) showFormMessage(form.current, state.message);
  }, [state]);
  return form;
}
