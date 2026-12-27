"use client";
import { useEffect, useRef, useState } from "react";
import { insertBeforeClosing } from "@/lib/marketing/rules";
import { AlcoholHint } from "@/components/marketing/alcohol-hint";

/** Zone de texte d'un formulaire simple, avec le rappel du message de santé dessous quand le texte parle d'alcool (C04-223). */
export function HintedTextarea({
  google,
  noImage,
  addLine,
  ...props
}: Omit<React.ComponentProps<"textarea">, "value" | "onChange" | "ref"> & {
  google?: boolean;
  noImage?: boolean;
  /** Ligne proposée d'un bouton tant que le texte ne contient pas `has` (lien pour réserver). */
  addLine?: { label: string; line: string; has: string } | null;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(String(props.defaultValue ?? ""));
  // Le champ garde sa propre valeur (brouillon remis, formulaire vidé après l'envoi) : le rappel ne fait que la suivre.
  useEffect(() => {
    const form = ref.current?.form;
    const follow = () => setTimeout(() => setText(ref.current?.value ?? ""));
    form?.addEventListener("reset", follow);
    return () => form?.removeEventListener("reset", follow);
  }, []);
  const write = (t: string) => {
    const el = ref.current;
    if (!el) return;
    el.value = t;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    setText(t);
  };
  return (
    <>
      <textarea {...props} ref={ref} onChange={(e) => setText(e.target.value)} />
      {addLine && !text.includes(addLine.has) && (
        <button
          type="button"
          className="mt-1 inline-flex h-11 items-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold hover:bg-surface-2 lg:h-9"
          onClick={() => write(insertBeforeClosing(ref.current?.value ?? "", addLine.line))}
          data-add-line
        >
          {addLine.label}
        </button>
      )}
      <AlcoholHint text={text} google={google} noImage={noImage} onAdd={write} />
    </>
  );
}
