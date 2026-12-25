"use client";
import { useRef, useState, type ComponentProps } from "react";
import { adresseProche } from "@/lib/format/adresse-proche";
import { Input } from "./primitives";

/**
 * Champ d'e-mail qui signale une faute de frappe dans la messagerie (« gmial.com ») et propose la bonne adresse d'un geste
 * (audit 360°, C18-050). Rien n'est jamais refusé ni corrigé tout seul.
 */
export function EmailInput({
  onChange,
  "aria-describedby": decrit,
  ...props
}: ComponentProps<"input"> & { id: string }) {
  const champ = useRef<HTMLInputElement>(null);
  const [proche, setProche] = useState<string | null>(null);
  const aide = `${props.id}-proche`;
  const corriger = () => {
    const c = champ.current!;
    // Comme une frappe : un formulaire qui suit la valeur (`value` + `onChange`) la reçoit aussi.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(c, proche);
    c.dispatchEvent(new Event("input", { bubbles: true }));
    c.focus();
  };
  return (
    <>
      <Input
        {...props}
        ref={champ}
        type="email"
        aria-describedby={decrit ? `${decrit} ${aide}` : aide}
        onChange={(e) => {
          setProche(adresseProche(e.target.value));
          onChange?.(e);
        }}
      />
      <div id={aide} aria-live="polite">
        {proche && (
          <button
            type="button"
            className="mt-1 min-h-6 text-left text-sm font-medium text-accent underline [overflow-wrap:anywhere] pointer-coarse:min-h-11"
            data-email-proche
            onClick={corriger}
          >
            Vouliez-vous dire {proche} ?
          </button>
        )}
      </div>
    </>
  );
}
