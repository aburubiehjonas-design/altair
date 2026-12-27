/** Audit 360°, chantier 10, tour 62 : une ligne loin de l'écran ne porte pas encore ses champs, que Chrome relit tous à chaque ajout. */
import { readFileSync } from "node:fs";
import { isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { GroupRequests } from "@/app/(app)/groupes/requests";
import { PresDeLecran } from "@/components/ui/pres-de-lecran";
import type { LeadItem } from "@/lib/services/marketing/commercial";

vi.mock("@/app/(app)/groupes/actions", () => ({ leadStageAction: async () => ({}) }));

const champ = (
  <select name="reason">
    <option>Consommé</option>
  </select>
);

describe("commandes écrites près de l'écran", () => {
  it("réserve la place, sans champ, et sans rien annoncer aux lecteurs d'écran", () => {
    const html = renderToStaticMarkup(<PresDeLecran className="h-8 w-44">{champ}</PresDeLecran>);
    expect(html).toBe('<span aria-hidden="true" class="block h-8 w-44"></span>');
  });

  it("les premières lignes ont leurs commandes dès la page du serveur", () => {
    const html = renderToStaticMarkup(
      <PresDeLecran className="h-8 w-44" deja>
        {champ}
      </PresDeLecran>,
    );
    expect(html).toContain('<select name="reason">');
  });

  it("Dates limites s'en sert pour ses 900 listes déroulantes", () => {
    const page = readFileSync("src/app/(app)/stocks/dates-limites/lot-table.tsx", "utf8");
    expect(page).toMatch(/<PresDeLecran className="[^"]+" deja=\{debut\}>\s*<ActionForm/);
    expect(page).toContain("debut={i < 30}");
  });

  it("Groupes : les boutons d'une demande lointaine attendent, sauf les premières et celle qu'on vient voir", () => {
    const leads = Array.from({ length: 30 }, (_, i) => ({
      id: `l${i}`,
      stage: i % 2 ? "contacte" : "nouveau",
      contactName: `Client ${i}`,
      createdAt: new Date("2026-12-20T10:00:00Z"),
    })) as unknown as LeadItem[];
    const rendre = (focus: string | null) => {
      const lignes = GroupRequests({ leads, manage: true, book: null, known: new Map(), focus });
      return renderToStaticMarkup(<ul>{toutesLesLignes(lignes)}</ul>);
    };
    const html = rendre(null);
    expect(html.match(/data-lead=/g)).toHaveLength(30);
    // 4 nouvelles × 3 boutons + 4 contactées × 2 boutons.
    expect(html.match(/<form/g)).toHaveLength(20);
    expect(rendre("l20").match(/<form/g)).toHaveLength(23);
  });
});

/** Les lignes que `StagedRows` ajoute peu à peu dans le navigateur, prises ici toutes ensemble. */
function toutesLesLignes(noeud: ReactNode): ReactNode {
  if (Array.isArray(noeud)) return noeud.map(toutesLesLignes);
  if (!isValidElement<{ rows?: ReactNode; children?: ReactNode }>(noeud)) return null;
  return noeud.props.rows ?? toutesLesLignes(noeud.props.children);
}
