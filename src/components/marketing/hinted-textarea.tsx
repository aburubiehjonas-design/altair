"use client";
import { useEffect, useRef, useState } from "react";
import { AlcoholHint } from "@/components/marketing/alcohol-hint";

/** Zone de texte d'un formulaire simple, avec le rappel du message de santé dessous quand le texte parle d'alcool (C04-223). */
export function HintedTextarea({
  google,
  noImage,
  ...props
}: Omit<React.ComponentProps<"textarea">, "value" | "onChange" | "ref"> & { google?: boolean; noImage?: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(String(props.defaultValue ?? ""));
  // Le champ garde sa propre valeur (brouillon remis, formulaire vidé après l'envoi) : le rappel ne fait que la suivre.
  useEffect(() => {
    const form = ref.current?.form;
    const follow = () => setTimeout(() => setText(ref.current?.value ?? ""));
    form?.addEventListener("reset", follow);
    return () => form?.removeEventListener("reset", follow);
  }, []);
  return (
    <>
      <textarea {...props} ref={ref} onChange={(e) => setText(e.target.value)} />
      <AlcoholHint
        text={text}
        google={google}
        noImage={noImage}
        onAdd={(t) => {
          const el = ref.current;
          if (!el) return;
          el.value = t;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          setText(t);
        }}
      />
    </>
  );
}
