import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { useListeProduits } from "@/app/(app)/achats/catalogue/liste-produits";
import type { CatalogItem } from "@/app/(app)/achats/catalogue/commun";

const item = (name: string) => ({ itemId: name, name, family: null, offers: [], dishes: [] }) as unknown as CatalogItem;

function Liste({ recherche }: { recherche?: string }) {
  const l = useListeProduits({ items: [item("Farine"), item("Tomate")], families: [], favs: [], recherche });
  return (
    <p>
      {l.q}|{l.shown.map((i) => i.name).join(",")}
    </p>
  );
}

// IA.LTAIR propose « Chercher dans le catalogue » : la page s'ouvrait sans la recherche (CMD-376).
it("Commander s'ouvre sur la recherche demandée par le lien", () => {
  expect(renderToStaticMarkup(<Liste recherche="tom" />)).toBe("<p>tom|Tomate</p>");
  expect(renderToStaticMarkup(<Liste />)).toBe("<p>|Farine,Tomate</p>");
});
