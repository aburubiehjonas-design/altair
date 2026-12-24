import { estFlottant } from "./volets-flottants";

const position = (e: Element) => getComputedStyle(e).position;

/** Nom d'un repli : son titre, sans les chiffres qui bougent, et son rang parmi ceux qui ont le même. */
export function nommer(titres: readonly string[]): string[] {
  const vus = new Map<string, number>();
  return titres.map((t) => {
    const nom = t.replace(/\d+/g, "").replace(/\s+/g, " ").trim().slice(0, 80);
    const rang = vus.get(nom) ?? 0;
    vus.set(nom, rang + 1);
    return `${nom}#${rang}`;
  });
}

/** Replis de la page, par nom. Les petits menus flottants et les fenêtres n'en font pas partie. */
export function replis(): Map<string, HTMLDetailsElement> {
  const tous = [...document.querySelectorAll<HTMLDetailsElement>("main details")].filter(
    (d) => !d.closest("dialog, [role=dialog]") && !estFlottant(d, position),
  );
  const noms = nommer(tous.map((d) => d.querySelector("summary")?.textContent ?? ""));
  return new Map(tous.map((d, i) => [noms[i] ?? `#${i}`, d]));
}
