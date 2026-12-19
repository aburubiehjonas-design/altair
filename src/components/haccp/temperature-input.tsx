"use client";

/**
 * Champ de température utilisable au clavier numérique de l'iPhone, qui n'a pas de touche « − » (v0.244).
 * Le signe s'affiche DANS le champ (« −21,5 ») et reste quand on tape les chiffres ; le bouton ± l'inverse.
 * Un bouton qui affichait l'état (« − » ou « + ») se lisait comme une touche à presser : il retournait le signe.
 */
export function TemperatureInput({
  neg,
  digits,
  onChange,
  id,
  ariaLabel,
  placeholder,
  defaultNeg,
  invalid,
  required,
  buttonClassName,
  inputClassName,
}: {
  neg: boolean;
  digits: string;
  onChange: (neg: boolean, digits: string) => void;
  id?: string;
  ariaLabel?: string;
  placeholder?: string;
  /** Plage négative (congélateur) : le « − » reste acquis tant qu'on ne touche pas ±, même si le champ est effacé ou retapé (UX-A4). */
  defaultNeg?: boolean;
  invalid?: boolean;
  required?: boolean;
  buttonClassName: string;
  inputClassName: string;
}) {
  return (
    <>
      <button
        type="button"
        onClick={() => onChange(!neg, digits)}
        aria-pressed={neg}
        aria-label={
          neg ? "Température négative : toucher pour passer en positif" : "Toucher pour une température négative"
        }
        className={`${buttonClassName} touch-manipulation ${neg ? "border-accent bg-accent-soft text-accent" : ""}`}
        data-temp-sign
      >
        ±
      </button>
      <input
        id={id}
        aria-label={ariaLabel}
        inputMode="decimal"
        autoComplete="off"
        enterKeyHint="next"
        required={required}
        value={`${neg ? "−" : ""}${digits}`}
        placeholder={placeholder}
        onChange={(e) => {
          const next = typedTemperature(e.target.value, { neg, digits }, defaultNeg);
          onChange(next.neg, next.digits);
        }}
        className={`${inputClassName} ${invalid ? "border-danger" : "border-border"}`}
        data-temp-input
      />
    </>
  );
}

/** Valeur envoyée au serveur : signe ASCII, vide sans chiffre. */
export const signedTemperature = (neg: boolean, digits: string) =>
  digits.trim() ? `${neg ? "-" : ""}${digits.trim()}` : "";

/**
 * État après une frappe dans le champ. Le « − » seul, remplacé par les premiers chiffres (sélection, saisie
 * automatique), reste négatif. Sur une plage négative (`defaultNeg`), le signe n'est jamais perdu par la frappe :
 * seul le bouton ± le retire, donc taper « 19 » sur un congélateur donne −19 (UX-A4).
 */
export function typedTemperature(
  raw: string,
  prev: { neg: boolean; digits: string },
  defaultNeg = false,
): { neg: boolean; digits: string } {
  const v = raw.trim();
  return {
    neg: /^[-−]/.test(v) || (prev.neg && (prev.digits === "" || defaultNeg)),
    digits: v.replace(/[^\d,.]/g, ""),
  };
}
