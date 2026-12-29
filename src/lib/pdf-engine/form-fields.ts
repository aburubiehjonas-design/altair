/**
 * AltairPDF, « Modifier » : champs de formulaire d'une page, lus et remplis (chantier 20). Serveur seulement.
 *
 * Une case ou un bouton rond peut avoir plusieurs cadres (« Oui » et « Non » d'une même question) : chacun porte son propre
 * état « coché » (`on`), et la valeur du champ est l'état choisi.
 */
import {
  PDFBool,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFOptionList,
  PDFRadioGroup,
  PDFRawStream,
  PDFString,
  PDFTextField,
  type PDFField,
  type PDFFont,
  type PDFPage,
} from "pdf-lib";
import { pushTo } from "@/lib/cache/memo";
import { parMorceaux, type Morceaux } from "@/lib/files/par-morceaux";
import { PdfEngineError } from "./exec";
import { fitText, memoPen, type Room } from "./form-text";
import { pageView } from "./geometry";
import { toShownPoint } from "./page-objects";
import { bounds } from "./page-operators";
import { streamBytes } from "./stream-bytes";

export interface PageField {
  name: string;
  /** Nom lisible donné par l'auteur du formulaire, sinon le nom du champ. */
  label: string;
  kind: "texte" | "case" | "liste";
  /** Case : l'état choisi dans le champ (cochée quand il vaut `on`), vide si aucune. */
  value: string;
  /** Case : l'état qui coche ce cadre-ci. */
  on?: string;
  choices?: string[];
  multiline?: boolean;
  /** Nombre de caractères permis par l'auteur du formulaire. */
  max?: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

type Widget = ReturnType<PDFField["acroField"]["getWidgets"]>[number];
type Marks = PDFCheckBox | PDFRadioGroup;
type Choices = PDFDropdown | PDFOptionList;

const OFF = PDFName.of("Off");
const YES = PDFName.of("Yes");
const V = PDFName.of("V");
const AP = PDFName.of("AP");
const DA = PDFName.of("DA");
/** Cadre caché, ou montré seulement à l'impression. */
const UNSEEN = 2 | 32;

const isMarks = (f: PDFField): f is Marks => f instanceof PDFCheckBox || f instanceof PDFRadioGroup;
const isChoices = (f: PDFField): f is Choices => f instanceof PDFDropdown || f instanceof PDFOptionList;

const flagsOf = (w: Widget) => w.dict.lookupMaybe(PDFName.of("F"), PDFNumber)?.asNumber() ?? 0;

/** État qui coche ce cadre ; une case seule et sans aspect prend « Yes », comme les lecteurs de PDF. */
const onState = (f: Marks, w: Widget) => w.getOnValue() ?? (f instanceof PDFCheckBox ? YES : undefined);

function markValue(f: Marks): string {
  const states = f.acroField.getWidgets().map((w) => [onState(f, w), w.getAppearanceState()] as const);
  // Les lecteurs de PDF montrent l'état de chaque cadre ; la valeur du champ ne compte que si aucun n'en a.
  const set = states.some(([, shown]) => shown) ? null : f.acroField.getValue();
  return states.find(([on, shown]) => on && on === (shown ?? set))?.[0]?.decodeText() ?? "";
}

/** Choix d'une liste : ce qui s'affiche, et ce que le fichier garde (souvent un code). */
const optionsOf = (f: Choices) =>
  f.acroField.getOptions().map(({ value, display }) => ({ code: value.decodeText(), shown: display.decodeText() }));

function choiceValue(f: Choices): string {
  const set = f.getSelected()[0];
  return set === undefined ? "" : (optionsOf(f).find((o) => o.code === set)?.shown ?? set);
}

/** Un champ de texte enrichi vide fait lever une erreur à pdf-lib : il est simplement vide. */
const textOf = (f: PDFTextField) => (f.acroField.getValue() ? (f.getText() ?? "") : "");

const valueOf = (f: PDFField) =>
  f instanceof PDFTextField ? textOf(f) : isMarks(f) ? markValue(f) : isChoices(f) ? choiceValue(f) : "";

/** Nom écrit par l'auteur du formulaire pour les lecteurs d'écran, sinon le nom du champ. */
function labelOf(f: PDFField): string {
  const said = f.acroField.dict.lookup(PDFName.of("TU"));
  const text = said instanceof PDFString || said instanceof PDFHexString ? said.decodeText().trim() : "";
  return (text || f.getName()).slice(0, 200);
}

/** Champs de formulaire de la page que l'on peut remplir, un par cadre affiché. */
export function listFields(doc: PDFDocument, page: PDFPage): PageField[] {
  if (!doc.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict)) return [];
  const { box, rot } = pageView(page);
  const here = new Set(
    page.node
      .Annots()
      ?.asArray()
      .map((r) => doc.context.lookup(r)) ?? [],
  );
  return doc
    .getForm()
    .getFields()
    .flatMap((f): PageField[] => {
      if (f.isReadOnly()) return [];
      const shown = f.acroField.getWidgets().filter((w) => here.has(w.dict) && !(flagsOf(w) & UNSEEN));
      if (!shown.length) return [];
      const value = valueOf(f);
      const base = { name: f.getName(), label: labelOf(f), value };
      const spot = (w: Widget) => {
        const r = w.getRectangle();
        return bounds([toShownPoint(r.x, r.y, box, rot), toShownPoint(r.x + r.width, r.y + r.height, box, rot)]);
      };
      if (f instanceof PDFTextField) {
        const max = f.getMaxLength();
        const more = { kind: "texte" as const, multiline: f.isMultiline(), ...(max !== undefined ? { max } : {}) };
        return shown.map((w) => ({ ...base, ...more, ...spot(w) }));
      }
      if (isMarks(f)) {
        const all = f.acroField.getWidgets().map((w) => w.dict);
        // Nom de chaque réponse, quand le formulaire en donne un autre que son code (« 0 », « 1 »…).
        const said = f.acroField.getExportValues()?.map((x) => x.decodeText());
        return shown.flatMap((w) => {
          const on = onState(f, w)?.decodeText();
          if (!on) return [];
          const label = all.length > 1 ? `${base.label} : ${said?.[all.indexOf(w.dict)] ?? on}` : base.label;
          return [{ ...base, label, kind: "case" as const, on, ...spot(w) }];
        });
      }
      // Une liste à plusieurs réponses déjà choisies en perdrait : elle reste telle quelle.
      if (isChoices(f) && f.getSelected().length <= 1) {
        const choices = [...new Set(optionsOf(f).map((o) => o.shown))];
        return shown.map((w) => ({ ...base, kind: "liste" as const, choices, ...spot(w) }));
      }
      return [];
    });
}

/** Place offerte au texte dans chaque cadre du champ, marges comprises (mêmes règles que pdf-lib, qui écrit l'aspect). */
function textRooms(widgets: Widget[]): Room[] {
  return widgets.map((w) => {
    const r = w.getRectangle();
    const edge = 2 * ((w.getBorderStyle()?.getWidth() ?? 0) + 1);
    const turned = Math.abs(w.getAppearanceCharacteristics()?.getRotation() ?? 0) % 180 === 90;
    const [width, height] = turned ? [r.height, r.width] : [r.width, r.height];
    return { width: width - edge, height: height - edge };
  });
}

/** Taille écrite dans le réglage d'aspect du champ (`/Helv 12 Tf`) ; 0 ou absente = automatique. */
const sizeOf = (da: string | undefined) => Number(da?.match(/([\d.]{1,20})\s{1,20}Tf/)?.[1] ?? 0);

/** Un aspect sans aucun dessin : la case cochée resterait vide à l'écran et à l'impression. */
function drawsNothing(look: unknown): boolean {
  if (!(look instanceof PDFRawStream) || look.contents.length > 512) return false;
  const text = Buffer.from(streamBytes(look, 65_536)).toString("latin1");
  return !/(?:^|[\s)\]>])(?:f\*?|F|[bB]\*?|[sS]|Tj|TJ|'|"|Do|sh|EI)(?=\s|$)/.test(text);
}

/** Certains lecteurs redessinent les coches eux-mêmes : sans police de signes déclarée, ils laissaient la case vide. */
function signFont(f: Marks) {
  const da = f.acroField.getDefaultAppearance();
  const holders = [f.acroField, ...f.acroField.getWidgets()].filter((h) => h === f.acroField || h.dict.has(DA));
  if (holders.every((h) => /\sTf\b/.test(h.getDefaultAppearance() ?? ""))) return;
  for (const h of holders) {
    const own = h.getDefaultAppearance() ?? da ?? "0 g";
    if (!/\sTf\b/.test(own)) h.dict.set(DA, PDFString.of(`/ZaDb 0 Tf ${own}`));
  }
  const ctx = f.doc.context;
  const child = (d: PDFDict, key: string) => {
    const k = PDFName.of(key);
    const there = d.lookup(k);
    if (there instanceof PDFDict) return there;
    const fresh = ctx.obj({});
    d.set(k, fresh);
    return fresh;
  };
  const fonts = child(child(f.doc.getForm().acroForm.dict, "DR"), "Font");
  const ZaDb = PDFName.of("ZaDb");
  if (!fonts.has(ZaDb))
    fonts.set(ZaDb, ctx.register(ctx.obj({ Type: "Font", Subtype: "Type1", BaseFont: "ZapfDingbats" })));
}

/** Coche le cadre dont l'état est `v` (aucun si vide), et refait l'aspect des cases qui n'en ont pas de visible. */
function setMark(f: Marks, v: string): boolean {
  const widgets = f.acroField.getWidgets();
  const states = widgets.map((w) => onState(f, w));
  // « 1 » : la case, sans préciser son état.
  const chosen = v
    ? (states.find((s) => s?.decodeText() === v) ?? (v === "1" && f instanceof PDFCheckBox ? states[0] : undefined))
    : OFF;
  if (!chosen) return false;
  f.acroField.dict.set(V, chosen);
  const normal = (w: Widget) => {
    const n = w.getAppearances()?.normal;
    return n instanceof PDFDict ? n : null;
  };
  const bare = widgets.filter((w, i) => {
    const on = states[i] === chosen && chosen !== OFF;
    w.setAppearanceState(on ? chosen : OFF);
    return on && drawn(normal(w)?.lookup(chosen)) === false;
  });
  if (chosen !== OFF) signFont(f);
  if (!bare.length) return true;
  // pdf-lib refait tous les cadres : ceux qui se voyaient déjà gardent leur aspect d'origine.
  const kept = widgets.map((w) => w.dict.lookupMaybe(AP, PDFDict)?.clone());
  const offs = widgets.map((w) => normal(w)?.get(OFF));
  f.defaultUpdateAppearances();
  widgets.forEach((w, i) => {
    if (!bare.includes(w)) {
      if (kept[i]) w.dict.set(AP, kept[i]);
    } else if (offs[i]) normal(w)?.set(OFF, offs[i]);
  });
  return true;
}

/** L'aspect existe-t-il et dessine-t-il quelque chose ? */
const drawn = (look: unknown) => look !== undefined && !drawsNothing(look);

/** Les champs du document par nom : plusieurs champs du même nom sont une seule réponse, répétée. */
function fieldsByName(doc: PDFDocument): Map<string, PDFField[]> {
  const all = new Map<string, PDFField[]>();
  for (const f of doc.getForm().getFields()) pushTo(all, f.getName(), f);
  return all;
}

/**
 * Cache le temps d'une copie les champs qui vont changer de réponse. Leur ancienne réponse doit partir : le contrôle « texte
 * conservé » compare le reste. `null` si aucun n'avait de réponse ; sinon de quoi les remettre.
 */
export function hideAnswered(doc: PDFDocument, names: string[]): (() => void) | null {
  const byName = fieldsByName(doc);
  const own = [...new Set(names)].flatMap((n) => byName.get(n) ?? []);
  if (!own.some((f) => valueOf(f))) return null;
  const F = PDFName.of("F");
  const back = own
    .flatMap((f) => f.acroField.getWidgets())
    .map((w) => {
      const before = w.dict.get(F);
      w.dict.set(F, PDFNumber.of(2));
      return () => (before ? w.dict.set(F, before) : w.dict.delete(F));
    });
  return () => back.forEach((b) => b());
}

/** Réglage de l'auteur, rangé dans le champ quand une réponse longue a fait baisser la taille. */
const OWN_DA = PDFName.of("AltairDA");

/** Réponse remplacée : le champ retrouve d'abord la taille choisie par l'auteur du formulaire. */
function authorSize(f: PDFTextField | Choices): void {
  for (const { dict } of [f.acroField, ...f.acroField.getWidgets()]) {
    const da = dict.get(OWN_DA);
    if (da) dict.set(DA, da);
    dict.delete(OWN_DA);
  }
}

/** Garde la taille baissée, et de quoi retrouver celle de l'auteur. */
function keepSize(f: PDFTextField | Choices, back: () => void): void {
  const dicts = [f.acroField, ...f.acroField.getWidgets()].map((h) => h.dict);
  const sized = dicts.map((d) => d.get(DA));
  back();
  dicts.forEach((d, i) => {
    const own = d.get(DA);
    if (own) d.set(OWN_DA, own);
    if (sized[i]) d.set(DA, sized[i]);
  });
}

/** Fixe la taille du texte le temps d'écrire l'aspect ; rend de quoi remettre le réglage du formulaire. */
function withSize(f: PDFTextField | Choices, size: number): () => void {
  const holders = [f.acroField, ...f.acroField.getWidgets()];
  const before = holders.map(({ dict }) => [dict, dict.get(DA)] as const);
  for (const h of holders) {
    const da = h.getDefaultAppearance();
    if (da === undefined && h !== f.acroField) continue;
    const sized = da?.replace(/[\d.]{1,20}(\s{1,20}Tf)/, `${size}$1`) ?? "0 g";
    h.dict.set(DA, PDFString.of(/\sTf\b/.test(sized) ? sized : `/Helv ${size} Tf ${sized}`));
  }
  return () => before.forEach(([dict, da]) => (da ? dict.set(DA, da) : dict.delete(DA)));
}

/** Signes dessinés en tout puis pour un champ (écrit d'un bloc), chaque cadre compté : le temps et la mémoire sont bornés. */
const MOST_DRAWN = 1_000_000;
const MOST_IN_FIELD = 100_000;
/** Liste ouverte, dont tous les choix sont redessinés : signes en tout, et dans un seul choix. */
const MOST_CHOICES = 20_000;
const LONGEST_CHOICE = 200;
/** Un cadre coûte autant que quelques signes, même vide. */
const PER_WIDGET = 20;
/** Champ à cases, une par signe : au-delà, le document est abîmé. */
const MOST_CELLS = 2_000;

/**
 * Remplit les champs ; un champ inconnu, verrouillé ou un choix absent est refusé clairement. Renvoie les champs dont le
 * texte dépasse du cadre (`own` : police à prendre si celle des formulaires ne sait pas écrire) : il est bien dans le fichier,
 * mais une partie ne se voit pas. Les autres champs gardent leur aspect : le document s'enregistre sans les redessiner.
 */
export const fillFields = (doc: PDFDocument, values: { n: string; v: string }[], own?: PDFFont): Promise<string[]> =>
  parMorceaux(fillParts(doc, values, own));

function* fillParts(doc: PDFDocument, values: { n: string; v: string }[], own?: PDFFont): Morceaux<string[]> {
  const byName = fieldsByName(doc);
  const font = own ?? doc.getForm().getDefaultFont();
  const pen = memoPen((t) => font.widthOfTextAtSize(t, 1), font.heightAtSize(1) * 1.2);
  const tight = new Set<string>();
  // Formulaire qui demande aux lecteurs de redessiner ses réponses : ils ignorent notre aspect et suivent le réglage du champ.
  const redrawn = doc.getForm().acroForm.dict.lookup(PDFName.of("NeedAppearances")) === PDFBool.True;
  let work = 0;
  /** Écrit l'aspect du champ, à la taille qui tient dans tous ses cadres. */
  const draw = function* (f: PDFTextField | Choices, text: string): Morceaux<void> {
    const widgets = f.acroField.getWidgets();
    const listed = f instanceof PDFOptionList ? optionsOf(f).map((o) => o.shown.length + 1) : [];
    const all = listed.reduce((n, l) => n + l, 0);
    const cells = f instanceof PDFTextField && f.isCombed() ? (f.getMaxLength() ?? 0) : 0;
    const drawn = (Math.max(text.length, cells) + all + PER_WIDGET) * widgets.length;
    work += drawn;
    if (cells > MOST_CELLS)
      throw new PdfEngineError(`Le champ « ${labelOf(f)} » est abîmé : il ne peut pas être rempli.`);
    if (work > MOST_DRAWN || drawn > MOST_IN_FIELD || all > MOST_CHOICES || listed.some((l) => l > LONGEST_CHOICE))
      throw new PdfEngineError(
        "Trop de texte à écrire dans ce formulaire en une fois : remplissez-le en plusieurs fois.",
      );
    yield;
    let restore: (() => void) | null = null;
    authorSize(f);
    const value = f.acroField.dict.get(V);
    try {
      const combed = f instanceof PDFTextField && f.isCombed();
      if (text && widgets.length && !combed) {
        const multiline = f instanceof PDFTextField && f.isMultiline();
        const set = [f.acroField, ...widgets].reduce((n, h) => Math.max(n, sizeOf(h.getDefaultAppearance())), 0);
        const fit = yield* fitText(text, multiline, textRooms(widgets), set, pen);
        if (!fit.fits && f instanceof PDFTextField) tight.add(labelOf(f));
        const size = f instanceof PDFOptionList ? Math.min(12, fit.size) : fit.size;
        const back = withSize(f, size);
        // Réponse plus grande que son cadre : la taille qui tient reste écrite, sinon elle s'y verrait coupée.
        restore = redrawn && size < set ? () => keepSize(f, back) : back;
        // pdf-lib lit la valeur pour la dessiner : lignes coupées le temps du dessin seulement.
        if (multiline) f.acroField.dict.set(V, PDFHexString.fromText(fit.text));
      }
      f.defaultUpdateAppearances(font);
    } catch {
      throw new PdfEngineError("Un champ contient un caractère que la police du formulaire ne sait pas écrire.");
    } finally {
      restore?.();
      if (value) f.acroField.dict.set(V, value);
    }
    yield;
  };
  for (const { n, v } of values) {
    const same = byName.get(n);
    if (!same) throw new PdfEngineError(`Le champ « ${n} » n'existe plus dans ce document.`);
    const open = same.filter((f) => !f.isReadOnly());
    if (!open.length) throw new PdfEngineError(`Le champ « ${n} » est verrouillé par l'auteur du document.`);
    const refused = `« ${v.slice(0, 40)} » ne peut pas être écrit dans le champ « ${labelOf(open[0]!)} »`;
    for (const f of open) {
      if (f instanceof PDFTextField) {
        const max = f.getMaxLength();
        if (max !== undefined && v.length > max)
          throw new PdfEngineError(`${refused} : ${max} caractère${max > 1 ? "s" : ""} au plus.`);
        // Texte enrichi : sa version mise en forme garderait l'ancienne réponse dans Acrobat.
        f.disableRichFormatting();
        f.acroField.dict.delete(PDFName.of("RV"));
        f.setText(v || undefined);
        yield* draw(f, v);
      } else if (isMarks(f)) {
        if (!setMark(f, v)) throw new PdfEngineError(`${refused} : ce choix n'y est pas.`);
        yield;
      } else if (isChoices(f)) {
        const option = optionsOf(f).find((o) => o.shown === v);
        if (v && !option) throw new PdfEngineError(`${refused} : ce choix n'y est pas.`);
        if (v) f.select(v);
        else f.clear();
        yield* draw(f, v);
        // L'aspect montre le choix ; le fichier garde son code, comme le formulaire l'attend.
        if (option && option.code !== v) f.acroField.dict.set(V, PDFHexString.fromText(option.code));
      }
    }
  }
  return [...tight];
}
