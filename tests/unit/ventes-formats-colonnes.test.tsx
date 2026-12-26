import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/app/(app)/ventes/actions", () => ({ deleteImportProfileAction: async () => ({}) }));
vi.mock("@/components/ui/action-form", () => ({ ActionForm: () => <button type="button">Oublier</button> }));

import { FormatsMemorises } from "@/app/(app)/ventes/import-formats";

/** C12-140 : la colonne des actions n'apparaît que pour qui peut oublier un format ; le titre restait seul pour les autres. */
const profils = [
  { id: "p1", name: "Ma caisse", mapping: { columns: { date: "Jour" } }, useCount: 2, lastUsedAt: null },
] as unknown as Parameters<typeof FormatsMemorises>[0]["profiles"];
const nombre = (html: string, balise: string) => html.split(`<${balise}`).length - 1;

describe("formats de caisse mémorisés", () => {
  it.each([true, false])("autant de titres que de cases (droit d'oublier : %s)", (canForgetProfile) => {
    const html = renderToStaticMarkup(<FormatsMemorises profiles={profils} canForgetProfile={canForgetProfile} />);
    const titres = nombre(html, "th ") + nombre(html, "th>");
    expect(titres).toBe(canForgetProfile ? 5 : 4);
    expect(nombre(html, "td ") + nombre(html, "td>")).toBe(titres);
    expect(html.includes("Oublier")).toBe(canForgetProfile);
  });
});
