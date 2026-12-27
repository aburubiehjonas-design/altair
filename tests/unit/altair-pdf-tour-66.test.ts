/** Tour 66 : formulaires dans « Modifier » (cases à plusieurs cadres, codes des listes, longueurs, aspects). Documents fictifs. */
import { PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFString, type PDFField } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { fillFields, hideAnswered, listFields } from "@/lib/pdf-engine/form-fields";

const N = (s: string) => PDFName.of(s);
const box = (x: number, y: number, w = 120, h = 20) => ({ x, y, width: w, height: h });
const widgets = (f: PDFField) => f.acroField.getWidgets();
const states = (f: PDFField) => widgets(f).map((w) => w.getAppearanceState()?.decodeText());

async function blank() {
  const doc = await PDFDocument.create();
  return { doc, page: doc.addPage([400, 400]), form: doc.getForm() };
}

/** « Oui » et « Non » d'une même question : deux cadres, deux états. */
async function yesNo() {
  const { doc, page, form } = await blank();
  const f = form.createCheckBox("marie");
  f.addToPage(page, box(20, 300, 14, 14));
  f.addToPage(page, box(80, 300, 14, 14));
  const normal = widgets(f)[1]!.getAppearances()!.normal as PDFDict;
  normal.set(N("Non"), normal.get(N("Yes"))!);
  normal.delete(N("Yes"));
  return { doc, page, f };
}

describe("cases et boutons ronds", () => {
  it("chaque cadre se coche à sa place", async () => {
    const { doc, page, f } = await yesNo();
    expect(listFields(doc, page).map((x) => [x.kind, x.on, x.value])).toEqual([
      ["case", "Yes", ""],
      ["case", "Non", ""],
    ]);
    await fillFields(doc, [{ n: "marie", v: "Non" }]);
    expect(states(f)).toEqual(["Off", "Non"]);
    expect(listFields(doc, page).map((x) => x.value)).toEqual(["Non", "Non"]);
    await fillFields(doc, [{ n: "marie", v: "" }]);
    expect(states(f)).toEqual(["Off", "Off"]);
    await expect(fillFields(doc, [{ n: "marie", v: "Peut-être" }])).rejects.toThrow(/ce choix n'y est pas/);
  });

  it("boutons ronds : un cadre par choix, un seul coché", async () => {
    const { doc, page, form } = await blank();
    const r = form.createRadioGroup("contrat");
    r.addOptionToPage("CDI", page, box(20, 300, 14, 14));
    r.addOptionToPage("CDD", page, box(80, 300, 14, 14));
    const [cdi, cdd] = listFields(doc, page);
    expect([cdi!.label, cdd!.label]).toEqual(["contrat : CDI", "contrat : CDD"]);
    await fillFields(doc, [{ n: "contrat", v: cdd!.on! }]);
    expect(r.getSelected()).toBe("CDD");
    await fillFields(doc, [{ n: "contrat", v: cdi!.on! }]);
    expect(r.getSelected()).toBe("CDI");
    expect(states(r).filter((s) => s !== "Off")).toHaveLength(1);
  });

  it("l'état montré à l'écran l'emporte sur une valeur contraire", async () => {
    const { doc, page, f } = await yesNo();
    f.acroField.dict.set(N("V"), N("Yes"));
    expect(listFields(doc, page)[0]!.value).toBe("");
  });

  it("aspect vide : la coche est dessinée ; un aspect visible reste celui du document", async () => {
    const { doc, f } = await yesNo();
    const [a, b] = widgets(f).map((w) => w.getAppearances()!.normal as PDFDict);
    const own = b!.get(N("Non"));
    await fillFields(doc, [{ n: "marie", v: "Non" }]);
    expect((widgets(f)[1]!.getAppearances()!.normal as PDFDict).get(N("Non"))).toBe(own);
    a!.set(N("Yes"), doc.context.register(doc.context.stream("/Tx BMC\nEMC\n")));
    await fillFields(doc, [{ n: "marie", v: "Yes" }]);
    const now = (widgets(f)[0]!.getAppearances()!.normal as PDFDict).lookup(N("Yes")) as PDFRawStream;
    expect(now.getContentsSize()).toBeGreaterThan(20);
    expect((widgets(f)[1]!.getAppearances()!.normal as PDFDict).get(N("Non"))).toBe(own);
  });

  it("police des signes déclarée quand le champ n'en a pas", async () => {
    const { doc, f, page } = await yesNo();
    for (const h of [f.acroField, ...widgets(f)]) h.dict.set(N("DA"), PDFString.of("0.3 g"));
    await fillFields(doc, [{ n: "marie", v: listFields(doc, page)[0]!.on! }]);
    expect(f.acroField.getDefaultAppearance()).toMatch(/\/ZaDb 0 Tf/);
    const dr = doc.getForm().acroForm.dict.lookup(N("DR"), PDFDict);
    expect(dr.lookup(N("Font"), PDFDict).has(N("ZaDb"))).toBe(true);
  });
});

describe("textes et listes", () => {
  it("longueur permise annoncée et dite dans le refus, avec le nom lisible", async () => {
    const { doc, page, form } = await blank();
    const t = form.createTextField("p1.f05");
    t.setMaxLength(5);
    t.acroField.dict.set(N("TU"), PDFString.of("Code postal"));
    t.addToPage(page, box(20, 300));
    expect(listFields(doc, page)[0]).toMatchObject({ label: "Code postal", max: 5 });
    await expect(fillFields(doc, [{ n: "p1.f05", v: "750011" }])).rejects.toThrow(
      /« Code postal » : 5 caractères au plus/,
    );
    await fillFields(doc, [{ n: "p1.f05", v: "75001" }]);
    expect(t.getText()).toBe("75001");
  });

  it("liste : le choix s'affiche en clair et le fichier garde son code", async () => {
    const { doc, page, form } = await blank();
    const d = form.createDropdown("pays");
    d.addToPage(page, box(20, 300));
    const pair = (code: string, shown: string) => ({ value: PDFString.of(code), display: PDFString.of(shown) });
    d.acroField.setOptions([pair("FR", "France"), pair("IT", "Italie")]);
    d.acroField.dict.set(N("V"), PDFString.of("FR"));
    expect(listFields(doc, page)[0]).toMatchObject({ value: "France", choices: ["France", "Italie"] });
    await fillFields(doc, [{ n: "pays", v: "Italie" }]);
    expect(d.getSelected()).toEqual(["IT"]);
    expect(listFields(doc, page)[0]!.value).toBe("Italie");
  });

  it("liste ouverte à une réponse : proposée ; déjà à plusieurs réponses : laissée", async () => {
    const { doc, page, form } = await blank();
    const l = form.createOptionList("jours");
    l.addOptions(["Lundi", "Mardi", "Jeudi"]);
    l.addToPage(page, box(20, 200, 100, 80));
    await fillFields(doc, [{ n: "jours", v: "Mardi" }]);
    expect(listFields(doc, page)[0]).toMatchObject({ kind: "liste", value: "Mardi" });
    l.enableMultiselect();
    l.select(["Lundi", "Jeudi"]);
    expect(listFields(doc, page)).toEqual([]);
  });

  it("un champ montré à deux endroits l'est aussi à l'écran ; un cadre caché ne l'est pas", async () => {
    const { doc, page, form } = await blank();
    const t = form.createTextField("nom");
    for (const y of [300, 200, 100]) t.addToPage(page, box(20, y));
    widgets(t)[2]!.dict.set(N("F"), PDFNumber.of(2));
    expect(listFields(doc, page).map((x) => x.name)).toEqual(["nom", "nom"]);
  });

  it("texte enrichi vide : il se remplit, sans garder l'ancienne mise en forme", async () => {
    const { doc, page, form } = await blank();
    const t = form.createTextField("note");
    t.addToPage(page, box(20, 300));
    t.enableRichFormatting();
    t.acroField.dict.set(N("RV"), PDFString.of("<p>ancien</p>"));
    expect(listFields(doc, page)[0]!.value).toBe("");
    await fillFields(doc, [{ n: "note", v: "neuf" }]);
    expect(t.getText()).toBe("neuf");
    expect(t.acroField.dict.has(N("RV"))).toBe(false);
  });
});

it("anciennes réponses cachées le temps du contrôle, puis remises", async () => {
  const { doc, page, form } = await blank();
  const t = form.createTextField("nom");
  t.addToPage(page, box(20, 300));
  expect(hideAnswered(doc, ["nom"])).toBeNull();
  t.setText("Ancien");
  const before = widgets(t)[0]!.dict.get(N("F"));
  const back = hideAnswered(doc, ["nom", "nom"])!;
  expect(listFields(doc, page)).toEqual([]);
  back();
  expect(widgets(t)[0]!.dict.get(N("F"))).toBe(before);
});
