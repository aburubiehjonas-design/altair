import { expect, it } from "vitest";
import { vatInCompany, type VatSetting } from "@/lib/bank/cash-rules";
import { pathHidden, viewOf } from "@/lib/modules/packs";
import { fermeturesHint } from "@/lib/haccp/fermetures-hint";
import { settingsFor } from "@/lib/shell/settings-index";

// Audit 360°, chantier 07, tour 177 : réglages qui se contredisent entre modules.
const v = (vatRegime: VatSetting["vatRegime"], vatDueDay: number | null): VatSetting => ({ vatRegime, vatDueDay });
const VIDE = v(null, null);

it("C07-294 : la déclaration de TVA de la société, jamais devinée si deux restaurants se contredisent", () => {
  expect(vatInCompany(VIDE, [])).toEqual({ ...VIDE, shared: false, differs: false });
  expect(vatInCompany(VIDE, [v("monthly", 19), VIDE, v("monthly", 19)])).toEqual({
    ...v("monthly", 19),
    shared: true,
    differs: false,
  });
  expect(vatInCompany(VIDE, [v("monthly", 19), v("quarterly", 19)])).toEqual({ ...VIDE, shared: false, differs: true });
  expect(vatInCompany(v("monthly", 19), [v("monthly", 19)])).toMatchObject({ shared: false, differs: false });
  expect(vatInCompany(v("monthly", 19), [v("monthly", 21)])).toMatchObject({ vatDueDay: 19, differs: true });
});

it("C07-293 : jours de fermeture proposés dans les réglages seulement sans HACCP", () => {
  const proposes = (haccp: boolean) =>
    settingsFor(
      (slug) => slug !== "haccp" || haccp,
      () => true,
    ).map((e) => e.href);
  expect(proposes(false)).toContain("/administration/jours");
  expect(proposes(false)).not.toContain("/haccp/heures");
  expect(proposes(true)).not.toContain("/administration/jours");
  expect(proposes(true)).toContain("/haccp/heures");
  const vue = viewOf({ modulePacks: ["rh"] } as never);
  expect(pathHidden("/haccp/heures", vue)).toBe(true);
  expect(pathHidden("/administration/jours", vue)).toBe(false);
  expect(fermeturesHint(vue)).not.toMatch(/rappelé/);
});
