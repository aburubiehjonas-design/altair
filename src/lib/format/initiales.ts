/** Initiales d'une pastille de personne (« Léa Martin » → « LM »), deux lettres au plus. */
export const initiales = (name: string) =>
  name
    .replace(/[^\p{L}\s-]/gu, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^-+/, ""))
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";
