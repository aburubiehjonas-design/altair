"use client";
/**
 * Réception de marchandises en 2 étapes (v0.350, cahier du porteur du 12/12/2026) : simple et rapide, sans saisie produit par produit.
 * Étape 1 : BL (n° + photo), fournisseur, catégories livrées, état. Étape 2 : une température par catégorie, contrôles
 * complémentaires facultatifs, « Ma réception est terminée », Valider. La traçabilité produit par produit reste dans Traçabilité.
 */
import { impossibleTemperature } from "@/lib/haccp/offline-queue";
import { shrinkInputPhoto } from "@/lib/web/shrink-photo";
import { Img } from "@/components/ui/img";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Camera, Check, Ellipsis, Milk, Package, Plus, Snowflake, Trash2, X } from "lucide-react";
import { createReceptionAction } from "../actions";
import { Alert, CODE_INPUT, NAME_INPUT } from "@/components/ui/primitives";
import { TemperatureInput, signedTemperature } from "@/components/haccp/temperature-input";
import type { FormState } from "@/components/ui/action-form";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { avecDelai, sansCoupure } from "@/lib/web/coupure-reseau";
import { haccpWait, useEnvoiGarde } from "../offline-sync";
import {
  readReceptionDraft,
  receptionDraftKey,
  writeReceptionDraft,
  type ReceptionDraft,
} from "@/lib/haccp/reception-draft";
import { heureParis } from "@/lib/format/heure-paris";
import { usePret } from "@/lib/react/use-pret";
import { readStored, writeStored } from "@/lib/react/use-stored";

const idle: FormState = { status: "idle", message: null };
type Goods = "frais" | "surgele" | "sec" | "autres";
type Temp = { neg: boolean; digits: string };
type Extra = {
  key: number;
  label: string;
  category: string;
  t: Temp;
  dlc: string | null;
  lotNumber: string | null;
  packagingOk: boolean;
  labelOk: boolean;
  itemId: string | null;
};
export type ReceptionInitial = {
  id: string;
  supplierId: string | null;
  supplierName: string;
  deliveryNote: string;
  goods: Goods[];
  declaredConform: boolean | null;
  problem: string;
  correctiveAction: string;
  decision: string;
  comment: string;
  temps: Partial<Record<"frais" | "surgele" | "autres", string>>;
  extras: {
    label: string;
    category: string;
    temperature: string | null;
    dlc: string | null;
    lotNumber: string | null;
    packagingOk: boolean;
    labelOk: boolean;
    itemId: string | null;
  }[];
};
type Cat = { code: string; label: string; max: string | null };

const GOODS: { code: Goods; label: string; Icon: typeof Milk }[] = [
  { code: "frais", label: "Frais", Icon: Milk },
  { code: "surgele", label: "Surgelé", Icon: Snowflake },
  { code: "sec", label: "Sec", Icon: Package },
  { code: "autres", label: "Autres", Icon: Ellipsis },
];
const TEMP_FIELDS: {
  code: "frais" | "surgele" | "autres";
  label: string;
  max: string | null;
  start: number;
  required: boolean;
}[] = [
  { code: "frais", label: "Température produits frais", max: "4", start: 40, required: true },
  { code: "surgele", label: "Température surgelés", max: "-18", start: -180, required: true },
  { code: "autres", label: "Température autres produits", max: null, start: 40, required: false },
];
const EXTRA_CHIPS = [
  { code: "frais_global", label: "Frais", start: 40 },
  { code: "surgele", label: "Surgelé", start: -180 },
  { code: "poisson", label: "Poisson", start: 20 },
  { code: "viande_hachee", label: "Viande hachée", start: 20 },
];

/** Aide à la saisie uniquement (affichage, boutons + et −) : la conformité officielle est recalculée par le serveur en Decimal. */
const tenths = (t: Temp): number | null => {
  const s = signedTemperature(t.neg, t.digits);
  return s && !impossibleTemperature(s) ? Math.round(Number(s.replace(",", ".")) * 10) : null;
};
/** « 9999 » ou « 1.2.3 » : ni « Conforme » ni « Trop chaud », une faute de frappe à corriger (tour 20). */
const illisible = (t: Temp) => !!t.digits && tenths(t) === null;
const fromTenths = (n: number): Temp => ({
  neg: n < 0,
  digits: (Math.abs(n) / 10).toFixed(Math.abs(n) % 10 ? 1 : 0).replace(".", ","),
});
const toTemp = (v: string | null | undefined): Temp =>
  v ? { neg: v.startsWith("-"), digits: v.replace(/^-/, "").replace(".", ",") } : { neg: false, digits: "" };
const fmt = (max: string) => `${max.replace("-", "−")} °C`;

type Props = {
  establishmentId: string;
  suppliers: { id: string; name: string }[];
  otherSuppliers: string[];
  categories: readonly Cat[];
  canManageSuppliers: boolean;
  initial?: ReceptionInitial | null;
};

/** Nouvelle réception : une saisie interrompue (bouton retour, appareil photo, page rechargée) est reprise là où elle en était. */
export function ReceptionForm(p: Props) {
  const ready = usePret();
  const [round, setRound] = useState(0);
  const key = receptionDraftKey(p.establishmentId);
  // Lu une seule fois à l'ouverture : la saisie en cours écrit ensuite dans le même brouillon.
  const kept = useMemo(
    // eslint-disable-next-line react-hooks/purity -- âge du brouillon, lu une fois à l'ouverture
    () => (ready && !p.initial && round === 0 ? readReceptionDraft(readStored(key), Date.now()) : null),
    [ready, p.initial, round, key],
  );
  return (
    <>
      {kept && (
        <div
          className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-accent-soft px-4 py-3 text-sm text-fg"
          role="status"
          data-reception-reprise
        >
          <p className="min-w-0 flex-1 basis-56">
            Réception commencée, reprise de {heureParis(kept.at)}.
            {kept.draft.photo && " La photo du bon est à reprendre."}
          </p>
          <button
            type="button"
            onClick={() => {
              writeStored(key, null);
              setRound((r) => r + 1);
            }}
            className="inline-flex min-h-11 items-center rounded-btn border border-border bg-surface px-4 font-semibold shadow-xs"
          >
            Recommencer à vide
          </button>
        </div>
      )}
      {/* Champs actifs une fois le brouillon lu : un choix fait plus tôt (téléphone lent) était effacé par cette lecture. */}
      <fieldset disabled={!ready} className="contents">
        <ReceptionFields
          key={`${kept ? "reprise" : "vide"}-${round}`}
          {...p}
          draft={kept?.draft ?? null}
          draftKey={ready && !p.initial ? key : null}
        />
      </fieldset>
    </>
  );
}

/** Réception enregistrée : le brouillon de l'appareil s'efface. */
export function ReceptionDraftDone({ establishmentId }: { establishmentId: string }) {
  useEffect(() => writeStored(receptionDraftKey(establishmentId), null), [establishmentId]);
  return null;
}

function ReceptionFields({
  establishmentId,
  suppliers,
  otherSuppliers,
  categories,
  canManageSuppliers,
  initial,
  draft,
  draftKey,
}: Props & { draft: ReceptionDraft | null; draftKey: string | null }) {
  // Wi-Fi sans Internet : la main est rendue avec un message ; un renvoi porte la même clé, jamais deux réceptions.
  const [s, action, pending] = useEnvoiGarde(
    sansCoupure((prev: FormState, fd: FormData) => avecDelai(createReceptionAction(prev, fd), haccpWait(fd)), {
      uneFois: true,
    }),
    idle,
  );
  const actionSubmit = useKeptSubmit(s, action);
  const [step, setStep] = useState<1 | 2>(1);
  const [stepError, setStepError] = useState<string | null>(null);
  const initialSupplier = initial
    ? (initial.supplierId ?? (initial.supplierName ? `nom:${initial.supplierName}` : ""))
    : "";
  // Fournisseur retiré de la liste depuis : à choisir de nouveau.
  const knownSupplier = (v: string) =>
    v === "__nouveau" || v.startsWith("nom:") || suppliers.some((x) => x.id === v) ? v : "";
  const [supplier, setSupplier] = useState(draft ? knownSupplier(draft.supplier) : initialSupplier);
  const [newSupplier, setNewSupplier] = useState(draft?.newSupplier ?? "");
  const [deliveryNote, setDeliveryNote] = useState(draft?.deliveryNote ?? initial?.deliveryNote ?? "");
  const [goods, setGoods] = useState<Goods[]>(draft?.goods ?? initial?.goods ?? []);
  const [declared, setDeclared] = useState<boolean | null>(draft?.declared ?? initial?.declaredConform ?? null);
  const [problem, setProblem] = useState(draft?.problem ?? initial?.problem ?? "");
  const [correctiveAction, setCorrectiveAction] = useState(draft?.correctiveAction ?? initial?.correctiveAction ?? "");
  const [decision, setDecision] = useState(
    draft?.decision ?? (initial && initial.decision !== "accepte" ? initial.decision : ""),
  );
  const [comment, setComment] = useState(draft?.comment ?? initial?.comment ?? "");
  const [temps, setTemps] = useState<Record<"frais" | "surgele" | "autres", Temp>>(
    draft?.temps ?? {
      frais: toTemp(initial?.temps.frais),
      surgele: initial?.temps.surgele ? toTemp(initial.temps.surgele) : { neg: true, digits: "" },
      autres: toTemp(initial?.temps.autres),
    },
  );
  const [extras, setExtras] = useState<Extra[]>(
    draft?.extras ??
      (initial?.extras ?? []).map((e, i) => ({
        key: i,
        label: e.label,
        category: e.category,
        t: toTemp(e.temperature),
        dlc: e.dlc,
        lotNumber: e.lotNumber,
        packagingOk: e.packagingOk,
        labelOk: e.labelOk,
        itemId: e.itemId,
      })),
  );
  const [nextKey, setNextKey] = useState(() => Math.max(100, ...(draft?.extras ?? []).map((e) => e.key + 1)));
  const [done, setDone] = useState(false);
  const [correctionReason, setCorrectionReason] = useState("");
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const photoRef = useRef<HTMLInputElement>(null);

  const touched = useRef(false);
  useEffect(() => {
    // Premier passage : rien n'a encore changé, le brouillon de l'appareil reste tel quel (avec son heure).
    if (!touched.current) {
      touched.current = true;
      return;
    }
    if (!draftKey) return;
    const d: ReceptionDraft = {
      supplier,
      newSupplier,
      deliveryNote,
      goods,
      declared,
      problem,
      correctiveAction,
      decision,
      comment,
      temps,
      extras,
      photo: photoUrl !== null,
    };
    writeStored(draftKey, writeReceptionDraft(d, Date.now()));
  }, [
    draftKey,
    supplier,
    newSupplier,
    deliveryNote,
    goods,
    declared,
    problem,
    correctiveAction,
    decision,
    comment,
    temps,
    extras,
    photoUrl,
  ]);
  // Bouton retour d'Android ou glissement d'iPhone à l'étape 2 : retour à l'étape 1, pas la sortie de la page.
  useEffect(() => {
    const back = () => setStep(1);
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);

  const maxOf = (code: string) => categories.find((c) => c.code === code)?.max ?? null;
  const over = (t: Temp, max: string | null) => {
    const v = tenths(t);
    return max !== null && v !== null && v > Math.round(Number(max) * 10);
  };
  const hotFields = TEMP_FIELDS.filter((f) => goods.includes(f.code) && over(temps[f.code], f.max));
  const hotExtras = extras.filter((e) => over(e.t, maxOf(e.category)));
  const tooHot = hotFields.length > 0 || hotExtras.length > 0;
  const nonConform = declared === false || tooHot;
  const tempFields = TEMP_FIELDS.filter((f) => goods.includes(f.code));
  const supplierLabel =
    supplier === "__nouveau"
      ? newSupplier
      : supplier.startsWith("nom:")
        ? supplier.slice(4)
        : (suppliers.find((x) => x.id === supplier)?.name ?? "");

  const autoProblem = useMemo(
    () =>
      [
        ...hotFields.map(
          (f) =>
            `${f.label} : ${signedTemperature(temps[f.code].neg, temps[f.code].digits).replace("-", "−").replace(".", ",")} °C (maximum ${fmt(f.max!)})`,
        ),
        ...hotExtras.map(
          (e) =>
            `${e.label || EXTRA_CHIPS.find((c) => c.code === e.category)?.label || "Contrôle"} : ${signedTemperature(e.t.neg, e.t.digits).replace("-", "−").replace(".", ",")} °C`,
        ),
      ].join(" ; "),
    [hotFields, hotExtras, temps],
  );

  const payload = JSON.stringify({
    establishmentId,
    supplierId: supplier && supplier !== "__nouveau" && !supplier.startsWith("nom:") ? supplier : null,
    supplierName: supplier === "__nouveau" ? newSupplier : supplier.startsWith("nom:") ? supplier.slice(4) : null,
    deliveryNote,
    vehicleClean: null,
    truckTemperature: "",
    goods,
    declaredConform: declared,
    // Un problème écrit puis abandonné (« Conforme » touché ensuite) ne part pas avec une livraison conforme.
    problem: nonConform ? problem.trim() || (tooHot ? autoProblem : "") : "",
    // Aucune décision touchée : le service la demande. Une livraison trop chaude était « acceptée avec réserves » toute seule (C01-192).
    decision: nonConform ? decision || "accepte" : "accepte",
    correctiveAction: nonConform ? correctiveAction : "",
    comment,
    temperatures: Object.fromEntries(
      TEMP_FIELDS.filter((f) => goods.includes(f.code)).map((f) => [
        f.code,
        signedTemperature(temps[f.code].neg, temps[f.code].digits),
      ]),
    ),
    lines: extras.map((e) => ({
      label: e.label,
      category: e.category,
      temperature: signedTemperature(e.t.neg, e.t.digits),
      dlc: e.dlc,
      lotNumber: e.lotNumber,
      packagingOk: e.packagingOk,
      labelOk: e.labelOk,
      itemId: e.itemId,
    })),
    replacesId: initial?.id ?? null,
    correctionReason: initial ? correctionReason : null,
  });

  const next = () => {
    if (!supplier || (supplier === "__nouveau" && newSupplier.trim().length < 2))
      return setStepError("Choisissez le fournisseur.");
    if (!goods.length) return setStepError("Cochez au moins une catégorie : frais, surgelé, sec ou autres.");
    if (declared === null) return setStepError("Indiquez l'état de la livraison : conforme ou non conforme.");
    if (declared === false && (!problem.trim() || !correctiveAction.trim() || !decision))
      return setStepError("Livraison non conforme : décrivez le problème, l'action corrective et la décision.");
    setStepError(null);
    window.history.pushState(null, "", window.location.href);
    setStep(2);
    window.scrollTo({ top: 0 });
  };

  const big =
    "h-14 w-full rounded-xl border border-border bg-field px-4 text-base text-fg shadow-xs focus:border-accent focus:outline-none";
  const label = "mb-2 block text-body font-semibold text-fg";
  const req = (
    <span className="text-danger" aria-hidden>
      {" "}
      *
    </span>
  );

  const stepper = (t: Temp, set: (t: Temp) => void, start: number, id: string, aria: string, invalid: boolean) => (
    <div className="flex items-stretch gap-2">
      <button
        type="button"
        aria-label={`${aria} : moins 0,5 °C`}
        onClick={() => set(fromTenths((tenths(t) ?? start + 5) - 5))}
        className="h-14 w-14 shrink-0 touch-manipulation rounded-xl border border-border bg-surface-2 text-2xl font-semibold text-fg"
      >
        −
      </button>
      <div className="flex min-w-0 flex-1 gap-1">
        <TemperatureInput
          id={id}
          ariaLabel={aria}
          neg={t.neg}
          digits={t.digits}
          invalid={invalid}
          placeholder="… °C"
          onChange={(neg, digits) => set({ neg, digits })}
          buttonClassName="h-14 w-11 shrink-0 rounded-xl border border-border bg-surface text-lg font-semibold text-muted"
          inputClassName={`h-14 w-full min-w-0 rounded-xl border bg-field px-2 text-center text-2xl font-bold text-fg shadow-xs ${invalid ? "text-danger" : ""}`}
        />
      </div>
      <button
        type="button"
        aria-label={`${aria} : plus 0,5 °C`}
        onClick={() => set(fromTenths((tenths(t) ?? start - 5) + 5))}
        className="h-14 w-14 shrink-0 touch-manipulation rounded-xl border border-border bg-surface-2 text-2xl font-semibold text-fg"
      >
        +
      </button>
    </div>
  );

  const nonConformBlock = (where: "1" | "2") => (
    <section
      className="space-y-3 rounded-2xl border border-danger/40 bg-danger/5 p-4"
      data-reception-nonconform={where}
    >
      <div>
        <label htmlFor={`rc-pb-${where}`} className={label}>
          Problème constaté{declared === false && req}
        </label>
        <input
          id={`rc-pb-${where}`}
          className={big}
          value={problem}
          maxLength={1000}
          onChange={(e) => setProblem(e.target.value)}
          placeholder={tooHot && declared !== false ? autoProblem : "Ex. carton écrasé, produit décongelé, manquant"}
        />
      </div>
      <div>
        <label htmlFor={`rc-ac-${where}`} className={label}>
          Action corrective{req}
        </label>
        <input
          id={`rc-ac-${where}`}
          className={big}
          value={correctiveAction}
          maxLength={1000}
          onChange={(e) => setCorrectiveAction(e.target.value)}
          placeholder="Ex. produit refusé et repris par le livreur, avoir demandé"
        />
      </div>
      <fieldset>
        <legend className={label}>Décision{req}</legend>
        <div className="grid grid-cols-2 gap-2">
          {[
            ["accepte_reserve", "Accepter avec réserves"],
            ["refuse", "Refuser la livraison"],
          ].map(([v, l]) => (
            <button
              key={v}
              type="button"
              aria-pressed={decision === v}
              onClick={() => setDecision(v!)}
              className={`min-h-14 rounded-xl border-2 px-2 text-body font-semibold ${decision === v ? (v === "refuse" ? "border-danger bg-danger/10 text-danger" : "border-warning bg-warning/10 text-warning") : "border-border bg-surface text-fg"}`}
            >
              {l}
            </button>
          ))}
        </div>
      </fieldset>
    </section>
  );

  return (
    <form action={action} onSubmit={actionSubmit} className="space-y-5" data-reception-form data-brouillon>
      <input type="hidden" name="payload" value={payload} />
      <div>
        <div className="flex gap-2" aria-hidden>
          <i className="h-1.5 flex-1 rounded-full bg-accent" />
          <i className={`h-1.5 flex-1 rounded-full ${step === 2 ? "bg-accent" : "bg-border"}`} />
        </div>
        <p className="mt-1.5 text-xs text-muted">
          Étape {step} sur 2{step === 2 && supplierLabel ? ` · ${supplierLabel}` : ""}
        </p>
      </div>

      {/* Étape 1 : reste dans la page quand elle est masquée (la photo choisie part avec le formulaire). */}
      <div className={step === 1 ? "space-y-5" : "hidden"} data-reception-step="1">
        <div>
          <label htmlFor="rc-bl" className={label}>
            Bon de livraison ou facture
          </label>
          <div className="flex gap-2">
            <input
              id="rc-bl"
              {...CODE_INPUT}
              className={big}
              value={deliveryNote}
              onChange={(e) => setDeliveryNote(e.target.value)}
              maxLength={80}
              placeholder="N° (facultatif)"
            />
            <button
              type="button"
              onClick={() => photoRef.current?.click()}
              aria-label="Photographier le bon de livraison"
              className="relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-accent-soft text-accent"
            >
              {photoUrl ? (
                <Img src={photoUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                <Camera className="h-6 w-6" aria-hidden />
              )}
            </button>
            <input
              ref={photoRef}
              id="rc-photo"
              aria-label="Photo du bon de livraison"
              name="photo"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              className="sr-only"
              tabIndex={-1}
              data-reception-photo
              onChange={(e) => {
                const input = e.currentTarget;
                const f = input.files?.[0];
                setPhotoUrl((old) => {
                  if (old) URL.revokeObjectURL(old);
                  return f ? URL.createObjectURL(f) : null;
                });
                void shrinkInputPhoto(input);
              }}
            />
          </div>
          {photoUrl ? (
            <p className="mt-1 text-xs text-success">Photo du bon prise · toucher l&apos;image pour la reprendre</p>
          ) : initial ? (
            <p className="mt-1 text-xs text-muted">Sans nouvelle photo, celle du contrôle corrigé est gardée.</p>
          ) : null}
        </div>

        <div>
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <label htmlFor="rc-sup" className="text-body font-semibold text-fg">
              Fournisseur{req}
            </label>
            <span className="flex gap-3 text-sm font-semibold">
              <button type="button" className="text-accent" onClick={() => setSupplier("__nouveau")}>
                Ajouter
              </button>
              {canManageSuppliers && supplier && !supplier.startsWith("nom:") && supplier !== "__nouveau" && (
                <Link href={`/fournisseurs/${supplier}`} target="_blank" className="text-accent">
                  Modifier
                </Link>
              )}
            </span>
          </div>
          <select id="rc-sup" className={big} value={supplier} onChange={(e) => setSupplier(e.target.value)}>
            <option value="">Sélectionner un fournisseur</option>
            {suppliers.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
            {otherSuppliers.map((n) => (
              <option key={n} value={`nom:${n}`}>
                {n}
              </option>
            ))}
            <option value="__nouveau">＋ Nouveau fournisseur…</option>
          </select>
          {supplier === "__nouveau" && (
            <input
              className={`mt-2 ${big}`}
              aria-label="Nom du nouveau fournisseur"
              {...NAME_INPUT}
              value={newSupplier}
              onChange={(e) => setNewSupplier(e.target.value)}
              placeholder="Nom du fournisseur"
              maxLength={120}
              autoFocus
            />
          )}
        </div>

        <fieldset>
          <legend className={label}>Produits livrés{req}</legend>
          <div className="grid grid-cols-2 gap-2">
            {GOODS.map(({ code, label: l, Icon }) => {
              const on = goods.includes(code);
              return (
                <button
                  key={code}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setGoods((g) => (on ? g.filter((x) => x !== code) : [...g, code]))}
                  className={`flex h-16 items-center justify-center gap-2 rounded-2xl border-2 text-base font-semibold touch-manipulation ${on ? "border-accent bg-accent-soft text-accent" : "border-border bg-surface text-fg"}`}
                >
                  <Icon className="h-5 w-5" aria-hidden />
                  {l}
                  {on && <Check className="h-4 w-4" aria-hidden />}
                </button>
              );
            })}
          </div>
        </fieldset>

        <fieldset>
          <legend className={label}>État de la livraison{req}</legend>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={declared === true}
              onClick={() => setDeclared(true)}
              className={`flex h-16 items-center justify-center gap-2 rounded-2xl border-2 text-base font-semibold ${declared === true ? "border-success bg-success/10 text-success" : "border-border bg-surface text-success"}`}
            >
              <Check className="h-5 w-5" aria-hidden />
              Conforme
            </button>
            <button
              type="button"
              aria-pressed={declared === false}
              onClick={() => setDeclared(false)}
              className={`flex h-16 items-center justify-center gap-2 rounded-2xl border-2 text-base font-semibold ${declared === false ? "border-danger bg-danger/10 text-danger" : "border-border bg-surface text-danger"}`}
            >
              <X className="h-5 w-5" aria-hidden />
              Non conforme
            </button>
          </div>
        </fieldset>
        {declared === false && nonConformBlock("1")}

        <div>
          <label htmlFor="rc-comment" className={label}>
            Commentaire
          </label>
          <input
            id="rc-comment"
            className={big}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            maxLength={1000}
            placeholder="Facultatif"
          />
        </div>

        {stepError && <Alert tone="danger" title={stepError} />}
        <button
          type="button"
          onClick={next}
          className="h-14 w-full rounded-xl bg-accent text-base font-semibold text-white shadow-accent hover:bg-accent-strong"
        >
          Étape suivante
        </button>
      </div>

      {step === 2 && (
        <div className="space-y-5" data-reception-step="2">
          <button
            type="button"
            onClick={() => window.history.back()}
            className="flex items-center gap-1.5 text-sm font-semibold text-accent"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden />
            Étape 1&nbsp;: la livraison
          </button>
          {initial && (
            <div>
              <label htmlFor="rc-why" className={label}>
                Motif de la correction{req}
              </label>
              <input
                id="rc-why"
                className={big}
                value={correctionReason}
                onChange={(e) => setCorrectionReason(e.target.value)}
                maxLength={300}
                placeholder="Ex. mauvais fournisseur sélectionné"
              />
              <p className="mt-1 text-xs text-muted">
                Le contrôle d&apos;origine reste dans l&apos;historique, marqué «&nbsp;corrigé&nbsp;» avec ce motif.
              </p>
            </div>
          )}
          {tempFields.length === 0 && (
            <p className="rounded-2xl border border-border bg-surface p-4 text-sm text-muted">
              Aucune température obligatoire pour des produits secs. Ajoutez un contrôle ci-dessous si votre plan de
              maîtrise sanitaire le demande.
            </p>
          )}
          {tempFields.map((f) => {
            const hot = over(temps[f.code], f.max);
            return (
              <section
                key={f.code}
                className={`rounded-2xl border bg-surface p-4 shadow-xs ${hot ? "border-danger" : "border-border"}`}
                data-reception-temp={f.code}
              >
                <div className="mb-3 flex items-center gap-3">
                  <span className="flex h-10 w-10 items-center justify-center rounded-full bg-accent-soft text-accent">
                    {f.code === "surgele" ? (
                      <Snowflake className="h-5 w-5" aria-hidden />
                    ) : f.code === "frais" ? (
                      <Milk className="h-5 w-5" aria-hidden />
                    ) : (
                      <Ellipsis className="h-5 w-5" aria-hidden />
                    )}
                  </span>
                  <div>
                    <label htmlFor={`rc-t-${f.code}`} className="text-body font-semibold text-fg">
                      {f.label}
                      {f.required ? req : <span className="font-normal text-muted"> (facultatif)</span>}
                    </label>
                    <p className="text-xs text-muted">
                      {f.max ? `Maximum ${fmt(f.max)}` : "Sans seuil"}
                      {/* HACCP-05 : la viande hachée et le poisson frais ont un seuil plus bas, contrôlé à part. */}
                      {f.code === "frais" && " · Viande hachée, poisson : à contrôler à part (2 °C maximum)"}
                    </p>
                  </div>
                </div>
                {stepper(
                  temps[f.code],
                  (t) => setTemps((x) => ({ ...x, [f.code]: t })),
                  f.start,
                  `rc-t-${f.code}`,
                  f.label,
                  hot,
                )}
                {illisible(temps[f.code]) ? (
                  <p className="mt-2 text-sm font-semibold text-danger">
                    Température impossible (−60 à 300 °C)&nbsp;: corrigez la valeur.
                  </p>
                ) : hot ? (
                  <p className="mt-2 text-sm font-semibold text-danger">Trop chaud&nbsp;: livraison non conforme.</p>
                ) : tenths(temps[f.code]) !== null && f.max ? (
                  <p className="mt-2 text-sm font-semibold text-success">
                    <Check aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" /> Conforme
                  </p>
                ) : null}
              </section>
            );
          })}

          <section className="space-y-3">
            <h2 className="text-lead font-semibold text-fg">
              Contrôles complémentaires <span className="font-normal text-muted">(facultatif)</span>
            </h2>
            {extras.map((e) => {
              const max = maxOf(e.category);
              const hot = over(e.t, max);
              const legacy = !EXTRA_CHIPS.some((c) => c.code === e.category);
              return (
                <div
                  key={e.key}
                  className={`space-y-3 rounded-2xl border bg-surface p-4 shadow-xs ${hot ? "border-danger" : "border-border"}`}
                  data-reception-extra
                >
                  <div className="flex gap-2">
                    <input
                      className={big}
                      aria-label="Produit contrôlé (facultatif)"
                      value={e.label}
                      maxLength={160}
                      placeholder="Produit (facultatif), ex. filet de bar"
                      onChange={(ev) =>
                        setExtras((xs) => xs.map((x) => (x.key === e.key ? { ...x, label: ev.target.value } : x)))
                      }
                    />
                    <button
                      type="button"
                      onClick={() => setExtras((xs) => xs.filter((x) => x.key !== e.key))}
                      aria-label="Retirer ce contrôle"
                      className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-border text-muted hover:text-danger"
                    >
                      <Trash2 className="h-5 w-5" aria-hidden />
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {legacy && (
                      <span className="rounded-full border-2 border-accent bg-accent-soft px-3 py-1.5 text-sm font-semibold text-accent">
                        {categories.find((c) => c.code === e.category)?.label ?? e.category}
                      </span>
                    )}
                    {EXTRA_CHIPS.map((c) => (
                      <button
                        key={c.code}
                        type="button"
                        aria-pressed={e.category === c.code}
                        onClick={() =>
                          setExtras((xs) =>
                            xs.map((x) =>
                              x.key === e.key
                                ? {
                                    ...x,
                                    category: c.code,
                                    t: c.code === "surgele" && !x.t.digits ? { neg: true, digits: "" } : x.t,
                                  }
                                : x,
                            ),
                          )
                        }
                        className={`rounded-full border-2 px-3 py-1.5 text-sm font-semibold ${e.category === c.code ? "border-accent bg-accent-soft text-accent" : "border-border bg-surface text-fg"}`}
                      >
                        {c.label}
                        {maxOf(c.code) ? ` ≤ ${fmt(maxOf(c.code)!)}` : ""}
                      </button>
                    ))}
                  </div>
                  {stepper(
                    e.t,
                    (t) => setExtras((xs) => xs.map((x) => (x.key === e.key ? { ...x, t } : x))),
                    EXTRA_CHIPS.find((c) => c.code === e.category)?.start ?? 40,
                    `rc-x-${e.key}`,
                    "Température du contrôle complémentaire",
                    hot,
                  )}
                  {hot && <p className="text-sm font-semibold text-danger">Au-dessus de {fmt(max!)} : non conforme.</p>}
                </div>
              );
            })}
            <button
              type="button"
              onClick={() => {
                setExtras((xs) => [
                  ...xs,
                  {
                    key: nextKey,
                    label: "",
                    category: "frais_global",
                    t: { neg: false, digits: "" },
                    dlc: null,
                    lotNumber: null,
                    packagingOk: true,
                    labelOk: true,
                    itemId: null,
                  },
                ]);
                setNextKey(nextKey + 1);
              }}
              className="flex h-14 w-full items-center justify-between rounded-2xl border-2 border-dashed border-border-strong bg-surface pl-4 pr-2 text-body font-semibold text-accent"
            >
              Ajouter un contrôle de température
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent text-white">
                <Plus className="h-5 w-5" aria-hidden />
              </span>
            </button>
          </section>

          {tooHot && declared !== false && nonConformBlock("2")}

          <label className="flex items-center gap-3 text-base font-semibold text-fg">
            <input
              type="checkbox"
              checked={done}
              onChange={(e) => setDone(e.target.checked)}
              data-reception-done
              className="h-7 w-7 shrink-0 appearance-none rounded-lg border-2 border-border-strong bg-field checked:border-accent checked:bg-accent checked:shadow-[inset_0_0_0_4px_var(--field)]"
            />
            Ma réception est terminée
          </label>
          <div aria-live="polite">{s.message && <Alert tone="danger" title={s.message} />}</div>
          <button
            type="submit"
            disabled={pending || !done}
            className="h-14 w-full rounded-xl bg-accent text-base font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
          >
            {pending ? "Enregistrement…" : initial ? "Valider la correction" : "Valider"}
          </button>
          {!done && (
            <p className="-mt-3 text-center text-xs text-muted">
              Cochez «&nbsp;Ma réception est terminée&nbsp;» pour valider.
            </p>
          )}
        </div>
      )}
    </form>
  );
}
