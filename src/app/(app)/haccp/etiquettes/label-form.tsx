"use client";
import { sansAccent } from "@/lib/format/sans-accent";
import { inPhoneBrowser } from "@/lib/pwa/app-files";
import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, ChefHat, Package, Printer, Search, Snowflake, Soup, X } from "lucide-react";
import { Alert, Input, Label, Select, SEARCH_INPUT } from "@/components/ui/primitives";
import { lettresIllisibles } from "@/lib/documents/pdf-text";
import { cn } from "@/components/ui/cn";
import {
  KITCHEN_LABEL_KINDS,
  LABEL_FORMATS,
  ORIGINAL_DATE_KINDS,
  SERVICES,
  THAW_STORAGE,
  labelDateTitle,
  joursSaisis,
  labelDlc,
  MAX_LABEL_DAYS,
  labelStartTitle,
  type KitchenLabelKind,
  type LabelFormat,
  type OriginalDateKind,
} from "@/lib/haccp/kitchen-labels";
import { smoothPrintUrl } from "@/lib/haccp/brother";
import { ALLERGENS, allergenLabel } from "@/lib/recipes/allergens";
import { printLabelAction, type LabelPrintState } from "./actions";
import { pushRecent, saveLastPreparer, useLastPreparer, usePrinter, useRecents, type PrinterSettings } from "./printer";
import { PrinterPanel } from "./printer-panel";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { haccpWait, useEnvoiGarde } from "../offline-sync";
import { fermerFenetre, ouvrirFenetre, surAnnulation } from "@/lib/web/fermer-fenetre";

const idle: LabelPrintState = { status: "idle", message: null };
const WEEKDAY = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
const frDayLong = (iso: string) =>
  `${WEEKDAY[new Date(`${iso}T12:00:00Z`).getUTCDay()]} ${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
export interface LabelRecipe {
  id: string;
  name: string;
  course: string;
  shelfLifeDays: number | null;
  storageNote: string | null;
  allergens: string[];
  traces: string[];
  /** Un produit au moins n'a pas ses allergènes vérifiés sur l'emballage. */
  toCheck: boolean;
}
export interface LabelItem {
  id: string;
  name: string;
  openedShelfLifeDays: number | null;
  thawedShelfLifeDays: number | null;
  allergens: string[];
  traces: string[];
  /** Un produit au moins n'a pas ses allergènes vérifiés sur l'emballage. */
  toCheck: boolean;
}
/** Préparation déjà étiquetée sans fiche technique : durée et allergènes de la dernière fois. */
export interface LabelFree {
  name: string;
  days: number;
  allergens: string[];
}
export interface LabelPreparer {
  id: string;
  name: string;
  today: boolean;
}

type Choice = {
  key: string;
  id: string;
  name: string;
  days: number | null;
  allergens: string[];
  traces: string[];
  toCheck: boolean;
  storageNote: string | null;
  group: string;
};

const KIND_ICON = { production: ChefHat, ouverture: Package, temoin: Soup, decongelation: Snowflake } as const;
const KIND_BUTTON = {
  production: "Préparations",
  ouverture: "Produits entamés",
  temoin: "Plat témoin",
  decongelation: "Décongélation",
} as const;
/** Types d'étiquette faits à partir d'un produit de la base (et non d'une fiche technique). */
const fromItems = (k: KitchenLabelKind) => k === "ouverture" || k === "decongelation";

/** Lance l'impression selon le réglage de l'appareil : Smooth Print (un geste) ou PDF au format du rouleau (AirPrint). */
export function launchPrint(p: PrinterSettings, links: { pdf: string; direct?: string | null; format: LabelFormat }) {
  if (p.mode === "brother" && links.direct) {
    window.location.href = smoothPrintUrl(links.direct, links.format, p.roll);
    return;
  }
  // Application des stores (AP-01, v0.590) : sa vue web n'imprime pas un PDF ; le lien signé de l'étiquette s'ouvre dans
  // le navigateur du téléphone (Imprimer, AirPrint), même sur une tablette appairée sans compte.
  if (links.direct && /\bAltairApp\//.test(navigator.userAgent)) {
    window.location.href = inPhoneBrowser(links.direct);
    return;
  }
  try {
    window.open(links.pdf, "_blank", "noopener");
  } catch {
    /* fenêtre bloquée : le lien reste affiché */
  }
}

/**
 * Étiqueteuse (v0.319) : on touche le produit, on vérifie (DLC, préparateur, allergènes déjà remplis depuis la fiche
 * ou le produit), on imprime. Rien à taper quand la durée de conservation est réglée.
 */
export function LabelForm({
  kinds,
  establishmentId,
  recipes,
  items,
  free = [],
  canManage,
  sansFiche,
  today,
  defaultService,
  preparers,
  me,
  initialKind = "production",
  initialRecipeId = "",
}: {
  /** Types proposés (H-17 : plat témoin seulement en option). */
  kinds?: KitchenLabelKind[];
  establishmentId: string;
  recipes: LabelRecipe[];
  items: LabelItem[];
  free?: LabelFree[];
  canManage: boolean;
  /** Quoi faire quand il n'y a aucune fiche technique (dépend des modules du restaurant). */
  sansFiche: string;
  today: string;
  defaultService: "midi" | "soir";
  preparers: LabelPreparer[];
  me: string | null;
  initialKind?: KitchenLabelKind;
  initialRecipeId?: string;
}) {
  // Tour 8 : Wi-Fi sans Internet, le bouton restait bloqué sur « Impression… » plusieurs minutes.
  const [s, dispatch, pending] = useEnvoiGarde(
    sansCoupure(printLabelAction, { uneFois: true, attente: haccpWait }),
    idle,
  );
  const [printer, setPrinter] = usePrinter();
  const [kind, setKind] = useState<KitchenLabelKind>(initialKind);
  const [q, setQ] = useState("");
  const recents = useRecents();
  const dialog = useRef<HTMLDialogElement>(null);

  const choices = useMemo<Choice[]>(() => {
    if (kind === "ouverture")
      return items.map((i) => ({
        key: `i:${i.id}`,
        id: i.id,
        name: i.name,
        days: i.openedShelfLifeDays,
        allergens: i.allergens,
        traces: i.traces,
        toCheck: i.toCheck,
        storageNote: null,
        group: "Produits",
      }));
    if (kind === "decongelation")
      return items.map((i) => ({
        key: `i:${i.id}`,
        id: i.id,
        name: i.name,
        days: i.thawedShelfLifeDays,
        allergens: i.allergens,
        traces: i.traces,
        toCheck: i.toCheck,
        storageNote: THAW_STORAGE,
        group: "Produits",
      }));
    const list =
      kind === "production"
        ? recipes
        : [...recipes.filter((r) => r.course !== "preparation"), ...recipes.filter((r) => r.course === "preparation")];
    const typed =
      kind === "production"
        ? free.map((f) => ({
            key: `n:${f.name.toLowerCase()}`,
            id: "",
            name: f.name,
            days: f.days,
            allergens: f.allergens,
            traces: [],
            toCheck: true,
            storageNote: null,
            group: "Sans fiche",
          }))
        : [];
    const known = list.map((r) => ({
      key: `r:${r.id}`,
      id: r.id,
      name: r.name,
      days: kind === "temoin" ? 5 : r.shelfLifeDays,
      allergens: r.allergens,
      traces: r.traces,
      toCheck: r.toCheck,
      storageNote: r.storageNote,
      group: r.course === "preparation" ? "Préparations" : r.course.charAt(0).toUpperCase() + r.course.slice(1),
    }));
    return [...known, ...typed];
  }, [kind, recipes, items, free]);

  // Ouverture directe depuis une fiche technique (?fiche=…) : la fiche est choisie dès le premier affichage.
  const [picked, setPicked] = useState<Choice | null>(() =>
    initialRecipeId && kind === "production" ? (choices.find((c) => c.id === initialRecipeId) ?? null) : null,
  );

  const shown = useMemo(() => {
    const f = sansAccent(q.trim());
    const rank = (c: Choice) => {
      const i = recents.indexOf(`${kind}:${c.key}`);
      return i < 0 ? 99 : i;
    };
    return choices
      .filter((c) => !f || sansAccent(c.name).includes(f))
      .sort(
        (a, b) =>
          rank(a) - rank(b) || Number(b.days !== null) - Number(a.days !== null) || a.name.localeCompare(b.name, "fr"),
      );
  }, [choices, q, recents, kind]);

  /** Produit ou plat hors de la base ; le nom déjà cherché est repris. */
  const freeChoice = (name: string): Choice => ({
    key: "autre",
    id: "",
    name,
    days: kind === "temoin" ? 5 : null,
    allergens: [],
    toCheck: true,
    traces: [],
    storageNote: null,
    group: "",
  });
  const open = (c: Choice) => {
    setPicked(c);
    ouvrirFenetre(dialog.current);
  };
  /** Base vide ou nom introuvable : l'étiquette se fait quand même, au nom tapé (préparation : allergènes à cocher). */
  const freeButton = (text: string) => (
    <button
      type="button"
      onClick={() => open(freeChoice(q.trim()))}
      className="min-h-11 rounded-btn border border-border bg-surface px-4 font-semibold text-fg shadow-xs touch-manipulation hover:bg-surface-2"
      data-label-free
    >
      {text}
    </button>
  );
  const freeNoun = kind === "temoin" ? "plat" : kind === "production" ? "préparation" : "produit";
  const opensWithChoice = useRef(picked !== null);
  useEffect(() => {
    if (opensWithChoice.current) ouvrirFenetre(dialog.current);
  }, []);

  // Après l'enregistrement : impression lancée, fenêtre fermée, produit remonté dans les récents.
  const handled = useRef<LabelPrintState | null>(null);
  useEffect(() => {
    if (s.status !== "success" || handled.current === s || !s.pdf || !s.format) return;
    handled.current = s;
    if (picked) pushRecent(`${kind}:${picked.key}`);
    dialog.current?.close();
    launchPrint(printer, { pdf: s.pdf, direct: s.direct, format: s.format });
  }, [s, printer, picked, kind]);

  return (
    <div className="space-y-4">
      <div
        className={cn("grid gap-2", kinds && kinds.length < 4 ? "grid-cols-3" : "grid-cols-2 sm:grid-cols-4")}
        role="group"
        aria-label="Type d'étiquette"
      >
        {KITCHEN_LABEL_KINDS.filter((k) => !kinds || kinds.includes(k.code)).map((k) => {
          const Icon = KIND_ICON[k.code];
          return (
            <button
              key={k.code}
              type="button"
              onClick={() => {
                setKind(k.code);
                setQ("");
              }}
              aria-pressed={kind === k.code}
              className={cn(
                "flex min-h-16 flex-col items-center justify-center gap-1 rounded-2xl border px-1 text-xs font-semibold touch-manipulation sm:flex-row sm:gap-2 sm:px-2 sm:text-sm",
                kind === k.code
                  ? "border-accent bg-accent-soft text-fg"
                  : "border-border bg-surface text-muted shadow-xs hover:border-border-strong hover:bg-surface-2 hover:text-fg",
              )}
            >
              <Icon className="h-5 w-5" aria-hidden />
              {KIND_BUTTON[k.code]}
            </button>
          );
        })}
      </div>

      <div className="flex gap-2">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Chercher un produit</span>
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={fromItems(kind) ? "Chercher un produit…" : "Chercher une fiche…"}
            type="search"
            {...SEARCH_INPUT}
            className="h-12 w-full rounded-xl border border-border bg-surface pl-10 pr-3 text-base text-fg"
          />
        </label>
        <PrinterPanel printer={printer} onChange={setPrinter} />
      </div>

      {s.status === "success" && s.recalled && (
        <p
          role="alert"
          data-label-recalled
          className="rounded-xl border-2 border-danger bg-danger/8 px-4 py-3 text-base font-bold text-danger"
        >
          {s.recalled}
        </p>
      )}
      {s.status === "success" && s.message && (
        <div
          className="flex flex-wrap items-center gap-3 rounded-xl border border-success/40 bg-success/7 px-4 py-3 text-sm"
          role="status"
          data-label-printed
        >
          <CheckCircle2 className="h-5 w-5 shrink-0 text-success" aria-hidden />
          <span className="min-w-0 flex-1 font-medium">{s.message}</span>
          {s.pdf && s.format && (
            <button
              type="button"
              onClick={() => launchPrint(printer, { pdf: s.pdf!, direct: s.direct, format: s.format! })}
              className="inline-flex h-10 items-center gap-1.5 rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:bg-surface-2"
            >
              <Printer className="h-4 w-4" aria-hidden /> Relancer l&apos;impression
            </button>
          )}
        </div>
      )}

      {!choices.length ? (
        <div className="space-y-3 rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted">
          <p>
            {fromItems(kind)
              ? "Aucun produit dans la base : ils arrivent avec les factures et les commandes."
              : `Aucune fiche technique. ${sansFiche} L'étiquette se fait aussi sans fiche : tapez le nom.`}
          </p>
          {freeButton(`Taper le nom ${kind === "production" ? "de la préparation" : `du ${freeNoun}`}`)}
        </div>
      ) : !shown.length ? (
        <div className="space-y-3 p-6 text-center text-sm text-muted">
          <p>Aucun résultat pour « {q} ».</p>
          {freeButton("Faire l'étiquette à ce nom")}
        </div>
      ) : (
        <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 2xl:grid-cols-4" aria-label="Produits">
          {!q && (
            <li>
              <button
                type="button"
                onClick={() => open(freeChoice(""))}
                className="flex h-full min-h-[88px] w-full flex-col items-start justify-center rounded-2xl border border-dashed border-border bg-surface p-3 text-left text-sm text-muted touch-manipulation hover:bg-surface-2"
              >
                <span className="font-semibold text-fg">Autre {freeNoun}</span>
                {kind === "production" ? "sans fiche technique" : "hors de la base"}, nom à taper
              </button>
            </li>
          )}
          {shown.slice(0, 120).map((c) => (
            <li key={c.key}>
              <button
                type="button"
                onClick={() => open(c)}
                data-label-choice={c.name}
                className="flex h-full min-h-[88px] w-full flex-col items-start justify-between gap-2 rounded-2xl border border-border bg-surface p-3 text-left shadow-xs touch-manipulation hover:border-border-strong hover:bg-surface-2 active:bg-accent-soft"
              >
                <span className="line-clamp-2 min-w-0 max-w-full wrap-anywhere text-body font-semibold leading-snug text-fg">
                  {c.name}
                </span>
                <span className="flex flex-wrap items-center gap-1.5 text-xs">
                  {c.days !== null ? (
                    <span className="rounded-full bg-success/15 px-2 py-0.5 font-semibold text-success">
                      {kind === "temoin" ? "5 jours" : `J+${c.days}`}
                    </span>
                  ) : (
                    <span className="rounded-full bg-warning/15 px-2 py-0.5 font-semibold text-warning">
                      Durée à indiquer
                    </span>
                  )}
                  {c.allergens.length > 0 && (
                    <span className="text-muted">
                      {c.allergens.length} allergène{c.allergens.length > 1 ? "s" : ""}
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
          {shown.length > 120 && (
            <li className="col-span-full p-2 text-center text-sm text-muted">
              120 affichés sur {shown.length}&nbsp;: cherchez le nom pour trouver les autres.
            </li>
          )}
        </ul>
      )}

      <dialog
        ref={dialog}
        onCancel={surAnnulation}
        aria-label="Vérifier et imprimer"
        onClose={() => setPicked(null)}
        className="m-auto w-[min(560px,calc(100vw-2rem))] rounded-3xl border border-border bg-surface p-0 text-fg shadow-float backdrop:bg-fg/30 backdrop:backdrop-blur-sm"
        onClick={(e) => {
          if (e.target === dialog.current) fermerFenetre(dialog.current);
        }}
      >
        {picked && (
          <CheckSheet
            key={`${kind}:${picked.key}`}
            choice={picked}
            kind={kind}
            establishmentId={establishmentId}
            today={today}
            defaultService={defaultService}
            preparers={preparers}
            me={me}
            canManage={canManage}
            format={printer.format}
            onFormat={(f) => setPrinter({ format: f })}
            dispatch={dispatch}
            pending={pending}
            state={s}
            onClose={() => fermerFenetre(dialog.current)}
          />
        )}
      </dialog>
    </div>
  );
}

function CheckSheet({
  choice,
  kind,
  establishmentId,
  today,
  defaultService,
  preparers,
  me,
  canManage,
  format,
  onFormat,
  dispatch,
  pending,
  state,
  onClose,
}: {
  choice: Choice;
  kind: KitchenLabelKind;
  establishmentId: string;
  today: string;
  defaultService: "midi" | "soir";
  preparers: LabelPreparer[];
  me: string | null;
  canManage: boolean;
  format: LabelFormat;
  onFormat: (f: LabelFormat) => void;
  dispatch: (f: FormData) => void;
  pending: boolean;
  state: LabelPrintState;
  onClose: () => void;
}) {
  const [days, setDays] = useState(choice.days === null || kind === "temoin" ? "" : String(choice.days));
  // Préparateur pré-rempli : le dernier choisi sur cet appareil s'il fait partie de l'équipe, sinon la personne connectée.
  const lastPreparer = useLastPreparer(preparers);
  const [pickedPreparer, setPreparer] = useState<string | null>(null);
  const preparer = pickedPreparer ?? lastPreparer;
  const [allPreparers, setAllPreparers] = useState(false);
  const [copies, setCopies] = useState(1);
  // Tours 70 et 77 : un nom en bengali ou en tamoul sort « ???? » sur l'étiquette ; le chinois et l'arabe s'impriment.
  const [nom, setNom] = useState(choice.name);
  const illisible = lettresIllisibles(`${nom} ${preparer || (me ?? "")}`);
  // Préparation sans fiche : l'équipe déclare les allergènes, ou dit qu'il n'y en a aucun.
  const declares = kind === "production" && !choice.id;
  const [declared, setDeclared] = useState<string[]>(choice.allergens);
  const [none, setNone] = useState(false);
  const [service, setService] = useState<"midi" | "soir">(defaultService);
  // La date de l'étiquette suit le jour choisi : elle restait calculée sur aujourd'hui (C01-137).
  const [day, setDay] = useState(today);
  const [originalDlc, setOriginalDlc] = useState("");
  const [dateKind, setDateKind] = useState<OriginalDateKind>("dlc");
  const [more, setMore] = useState(false);
  const n = kind === "temoin" ? 5 : days.trim() === "" ? null : Number(days);
  const preview = labelDlc({
    kind,
    day: day || today,
    days: n === null || Number.isNaN(n) ? null : n,
    originalDlc: originalDlc || null,
    originalDateKind: originalDlc ? dateKind : null,
  });
  // C01-284 : « 95 » répondait « Indiquez la durée », et « 120 » devenait « 12 » sans le dire.
  const tropLong = n !== null && n > MAX_LABEL_DAYS;
  const originPassed = !!originalDlc && originalDlc < today;
  const listed = allPreparers ? preparers : preparers.filter((p) => p.today || p.name === preparer).slice(0, 12);
  const needPreparer = !me && !preparer;
  const needAllergens = declares && !declared.length && !none;
  const big = "h-12 text-base";
  // Le refus d'un produit précédent ne s'affiche pas sur celui qu'on vient d'ouvrir.
  const [before] = useState(state);
  const error = state.status === "error" && state !== before ? state.message : null;
  const print = (f: FormData) => {
    if (preparer) saveLastPreparer(preparer);
    dispatch(f);
  };
  // Un refus ou une coupure laisse la quantité, le lot et la date tapés.
  const onSubmit = useKeptSubmit(state, print);

  return (
    <form action={print} onSubmit={onSubmit} data-label-sheet className="flex max-h-[calc(100dvh-2.5rem)] flex-col">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <input type="hidden" name="kind" value={kind} />
      {choice.id && <input type="hidden" name={fromItems(kind) ? "itemId" : "recipeId"} value={choice.id} />}
      <input type="hidden" name="preparedBy" value={preparer} />
      <input type="hidden" name="copies" value={copies} />
      <input type="hidden" name="format" value={format} />
      {kind === "temoin" && <input type="hidden" name="service" value={service} />}
      {/* Appli HACCP, tour 47 : la fiche tient dans l'écran, seul le milieu défile. Avec une hauteur fixe au milieu, le bouton du bas
          était coupé sur un petit téléphone ou un téléphone couché. */}
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-5 py-4 [@media(max-height:480px)]:py-2">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-muted">
            {KITCHEN_LABEL_KINDS.find((k) => k.code === kind)!.label}
          </p>
          {choice.id ? (
            <h2 className="wrap-anywhere text-xl font-bold leading-tight">{choice.name}</h2>
          ) : (
            <Input
              name="productLabel"
              required
              defaultValue={choice.name}
              onChange={(e) => setNom(e.target.value)}
              maxLength={160}
              aria-label={kind === "temoin" ? "Nom du plat" : declares ? "Nom de la préparation" : "Nom du produit"}
              placeholder={
                kind === "temoin" ? "Nom du plat servi" : declares ? "Nom de la préparation" : "Nom du produit"
              }
              className="mt-1 h-12 text-base"
            />
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full hover:bg-surface-2"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4">
        {illisible && (
          <div role="status" data-label-alphabet>
            <Alert
              tone="warning"
              title={`« ${illisible.slice(0, 20)} » ne s'imprime pas : l'étiquette ne connaît pas cet alphabet.`}
            >
              Écrivez aussi ce nom en lettres latines, pour que toute l&apos;équipe le lise.
            </Alert>
          </div>
        )}
        <div
          className={cn("rounded-2xl border-2 p-4", preview ? "border-fg/80" : "border-warning/60 bg-warning/6")}
          aria-live="polite"
        >
          <p className="text-xs text-muted" data-label-date-title>
            {labelDateTitle(kind, originalDlc ? dateKind : null)}
          </p>
          {preview ? (
            <p className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
              <strong className="num text-3xl font-bold tracking-tight" data-label-dlc>
                {frDayLong(preview.dlc)}
              </strong>
              <span className="text-sm text-muted">
                {kind === "temoin" ? "5 jours, entre 0 et 3 °C" : `J+${preview.days}`}
                {preview.capped && ` · ${dateKind === "ddm" ? "DDM" : "DLC"} d'origine, plus courte`}
              </span>
              {kind !== "temoin" && preview.dlc < today && (
                <span className="basis-full text-sm font-semibold text-danger" data-label-passed>
                  Date déjà dépassée&nbsp;: s&apos;il en reste, jetez-le.
                </span>
              )}
            </p>
          ) : (
            <p className="mt-1 text-sm font-semibold text-warning" data-label-days-needed>
              {n !== null && !Number.isInteger(n)
                ? "Nombre entier de jours, sans virgule : corrigez la durée ci-dessous."
                : tropLong
                  ? `${MAX_LABEL_DAYS} jours au plus : corrigez la durée ci-dessous.`
                  : "Indiquez la durée de conservation ci-dessous."}
            </p>
          )}
          {kind !== "temoin" && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <label htmlFor="lb-days" className="text-meta font-medium">
                {kind === "ouverture"
                  ? "Jours après ouverture"
                  : kind === "decongelation"
                    ? "Jours après mise en décongélation"
                    : "Jours de conservation"}
              </label>
              <Input
                id="lb-days"
                name="days"
                inputMode="numeric"
                pattern="[0-9]*"
                value={days}
                onChange={(e) => setDays(joursSaisis(e.target.value))}
                placeholder="Ex. 3"
                className="h-11 w-20 text-center text-base"
              />
              {canManage && !!choice.id && choice.days === null && (
                <label className="flex items-center gap-2 text-xs text-muted">
                  <input type="checkbox" name="remember" defaultChecked className="h-4 w-4" /> Mémoriser pour la
                  prochaine fois
                </label>
              )}
            </div>
          )}
          {choice.storageNote && kind !== "temoin" && (
            <p className={cn("mt-2 text-xs", kind === "decongelation" ? "font-semibold text-fg" : "text-muted")}>
              {choice.storageNote}
            </p>
          )}
        </div>

        <div>
          <p className="mb-2 text-sm font-semibold">Préparé par</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Préparateur">
            {me && (
              <button
                type="button"
                onClick={() => setPreparer("")}
                aria-pressed={preparer === ""}
                className={cn(
                  "min-h-11 rounded-full border px-4 text-sm font-semibold touch-manipulation",
                  preparer === "" ? "border-accent bg-accent-soft" : "border-border bg-surface hover:bg-surface-2",
                )}
              >
                {me}
              </button>
            )}
            {listed
              .filter((p) => p.name !== me)
              .map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPreparer(p.name)}
                  aria-pressed={preparer === p.name}
                  translate="no"
                  className={cn(
                    "min-h-11 rounded-full border px-4 text-sm font-semibold touch-manipulation",
                    preparer === p.name
                      ? "border-accent bg-accent-soft"
                      : "border-border bg-surface hover:bg-surface-2",
                  )}
                >
                  {p.name}
                </button>
              ))}
            {!allPreparers && preparers.length > listed.length && (
              <button
                type="button"
                onClick={() => setAllPreparers(true)}
                className="min-h-11 rounded-full border border-dashed border-border px-4 text-sm text-muted hover:bg-surface-2"
              >
                Toute l&apos;équipe ({preparers.length})
              </button>
            )}
          </div>
          {!me && !preparers.length && (
            <p className="mt-1 text-xs text-warning">
              {canManage
                ? "Aucun salarié dans cet établissement : ajoutez l'équipe dans la page Personnel pour signer les étiquettes."
                : "Aucun salarié dans cet établissement : demandez à votre responsable d'ajouter l'équipe pour signer les étiquettes."}
            </p>
          )}
        </div>

        <div>
          <p className="mb-1 text-sm font-semibold">Allergènes</p>
          {declares ? (
            <div data-label-allergens-pick>
              <p className="mb-2 text-sm text-muted">Touchez tous ceux qu&apos;elle contient.</p>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Allergènes de la préparation">
                {ALLERGENS.map((a) => {
                  const on = declared.includes(a.code);
                  return (
                    <button
                      key={a.code}
                      type="button"
                      title={a.hint || undefined}
                      aria-pressed={on}
                      onClick={() => {
                        setNone(false);
                        setDeclared((d) => (on ? d.filter((c) => c !== a.code) : [...d, a.code]));
                      }}
                      className={cn(
                        "min-h-11 rounded-full border px-4 text-sm font-semibold touch-manipulation",
                        on ? "border-accent bg-accent-soft" : "border-border bg-surface hover:bg-surface-2",
                      )}
                    >
                      {a.label}
                    </button>
                  );
                })}
                <button
                  type="button"
                  aria-pressed={none}
                  onClick={() => {
                    setDeclared([]);
                    setNone((v) => !v);
                  }}
                  className={cn(
                    "min-h-11 rounded-full border border-dashed px-4 text-sm font-semibold touch-manipulation",
                    none ? "border-accent bg-accent-soft" : "border-border bg-surface hover:bg-surface-2",
                  )}
                >
                  Aucun des 14
                </button>
              </div>
              {declared.map((c) => (
                <input key={c} type="hidden" name="allergens" value={c} />
              ))}
              {none && <input type="hidden" name="noAllergen" value="on" />}
            </div>
          ) : choice.allergens.length ? (
            <p className="text-base font-bold uppercase">{choice.allergens.map(allergenLabel).join(", ")}</p>
          ) : (
            <p className="text-sm text-muted">
              {fromItems(kind)
                ? "Aucun déclaré dans la base produit : voir l'emballage d'origine."
                : "Aucun déclaré sur la fiche."}
            </p>
          )}
          {choice.toCheck && !declares && (!fromItems(kind) || choice.allergens.length > 0) && (
            <p className="text-sm font-medium text-warning" data-label-allergens-check>
              {fromItems(kind)
                ? "Liste à vérifier sur l'emballage d'origine."
                : "Liste à vérifier\u00a0: fiche incomplète ou produit non contrôlé."}
            </p>
          )}
          {choice.traces.length > 0 && (
            <p className="text-xs text-muted">
              Traces possibles&nbsp;: <strong>{choice.traces.map(allergenLabel).join(", ")}</strong>
            </p>
          )}
        </div>

        {kind === "temoin" && (
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Service">
            {SERVICES.map((x) => (
              <button
                key={x.code}
                type="button"
                onClick={() => setService(x.code)}
                aria-pressed={service === x.code}
                className={cn(
                  "min-h-11 rounded-xl border text-sm font-semibold",
                  service === x.code ? "border-accent bg-accent-soft" : "border-border bg-surface hover:bg-surface-2",
                )}
              >
                {x.label}
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold">Étiquettes</span>
            <button
              type="button"
              aria-label="Une étiquette de moins"
              onClick={() => setCopies((c) => Math.max(1, c - 1))}
              className="grid h-11 w-11 place-items-center rounded-lg border border-border bg-surface-2 text-lg"
            >
              −
            </button>
            <span className="num w-8 text-center text-lg font-bold" aria-live="polite">
              {copies}
            </span>
            <button
              type="button"
              aria-label="Une étiquette de plus"
              onClick={() => setCopies((c) => Math.min(20, c + 1))}
              className="grid h-11 w-11 place-items-center rounded-lg border border-border bg-surface-2 text-lg"
            >
              +
            </button>
          </div>
          <Select
            aria-label="Format de l'étiquette"
            value={format}
            onChange={(e) => onFormat(e.target.value as LabelFormat)}
            className="h-11 w-auto text-sm"
          >
            {LABEL_FORMATS.map((f) => (
              <option key={f.code} value={f.code}>
                {f.label}
              </option>
            ))}
          </Select>
        </div>

        <details open={more} onToggle={(e) => setMore((e.target as HTMLDetailsElement).open)} className="text-sm">
          <summary className="cursor-pointer text-meta font-medium text-muted">
            Plus d&apos;options (date,{" "}
            {kind === "ouverture"
              ? "DLC ou DDM d'origine, lot fournisseur"
              : kind === "decongelation"
                ? "quantité, date d'origine, lot"
                : "quantité"}
            )
          </summary>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="lb-day">{labelStartTitle(kind)}</Label>
              <Input
                id="lb-day"
                name="day"
                type="date"
                value={day}
                onChange={(e) => setDay(e.target.value)}
                max={today}
                className={big}
              />
            </div>
            {fromItems(kind) ? (
              <>
                {kind === "decongelation" && (
                  <div>
                    <Label htmlFor="lb-qty">Quantité</Label>
                    <Input id="lb-qty" name="quantity" maxLength={40} className={big} placeholder="Ex. 2 kg" />
                  </div>
                )}
                <div className="col-span-2">
                  <Label htmlFor="lb-slot">Lot fournisseur</Label>
                  <Input id="lb-slot" name="supplierLot" maxLength={60} className={big} placeholder="facultatif" />
                </div>
              </>
            ) : kind === "production" ? (
              <div>
                <Label htmlFor="lb-qty">Quantité</Label>
                <Input id="lb-qty" name="quantity" maxLength={40} className={big} placeholder="Ex. 2 L" />
              </div>
            ) : null}
            {fromItems(kind) && (
              <div data-label-origin className="col-span-2">
                <p className="mb-1 text-sm font-medium">Date sur l&apos;emballage d&apos;origine</p>
                <div className="flex flex-wrap items-center gap-2">
                  <div
                    className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-surface-2 p-1"
                    role="group"
                    aria-label="Nature de la date d'origine"
                  >
                    {ORIGINAL_DATE_KINDS.map((d) => (
                      <button
                        key={d.code}
                        type="button"
                        onClick={() => setDateKind(d.code)}
                        aria-pressed={dateKind === d.code}
                        title={d.long}
                        className={cn(
                          "min-h-10 min-w-16 rounded-lg px-3 text-sm font-bold touch-manipulation",
                          dateKind === d.code ? "bg-surface text-fg shadow-xs" : "text-muted",
                        )}
                      >
                        {d.label}
                      </button>
                    ))}
                  </div>
                  <input type="hidden" name="originalDateKind" value={dateKind} />
                  <Input
                    aria-label={dateKind === "ddm" ? "DDM d'origine" : "DLC d'origine"}
                    name="originalDlc"
                    type="date"
                    value={originalDlc}
                    onChange={(e) => setOriginalDlc(e.target.value)}
                    className="h-11 w-auto text-base"
                  />
                </div>
                {originPassed && (
                  <p className="mt-1 text-xs font-semibold text-danger">
                    {dateKind === "ddm" ? "DDM passée : vérifier l'aspect" : "DLC passée : ne pas utiliser"}
                  </p>
                )}
              </div>
            )}
          </div>
        </details>

        {error && <Alert tone="danger" title={error} />}
      </div>

      <div className="shrink-0 border-t border-border px-5 py-4 [@media(max-height:480px)]:py-2">
        <button
          type="submit"
          disabled={pending || !preview || needPreparer || needAllergens || (originPassed && dateKind === "dlc")}
          data-label-print
          className="inline-flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-accent text-lg font-bold text-white shadow-sm touch-manipulation disabled:opacity-50"
        >
          <Printer className="h-6 w-6" aria-hidden />
          {pending
            ? "Impression…"
            : originPassed && dateKind === "dlc"
              ? "DLC passée"
              : !preview
                ? n !== null && !Number.isInteger(n)
                  ? "Jours sans virgule"
                  : tropLong
                    ? `${MAX_LABEL_DAYS} jours au plus`
                    : "Indiquez la durée"
                : needPreparer
                  ? "Touchez le préparateur"
                  : needAllergens
                    ? "Cochez les allergènes"
                    : copies > 1
                      ? `Imprimer ${copies} étiquettes`
                      : "Imprimer"}
        </button>
      </div>
    </form>
  );
}
