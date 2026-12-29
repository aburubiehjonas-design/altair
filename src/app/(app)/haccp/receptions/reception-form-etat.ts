"use client";
/** L'état de la réception HACCP : saisie, brouillon de l'appareil, étapes et envoi. */

import { useEffect, useMemo, useRef, useState } from "react";
import { createReceptionAction } from "../actions";
import type { FormState } from "@/components/ui/action-form";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { dlcExpired } from "@/lib/haccp/usages-dates";
import { avecDelai, sansCoupure } from "@/lib/web/coupure-reseau";
import { haccpWait, useEnvoiGarde } from "../offline-sync";
import { writeReceptionDraft, type ReceptionDraft } from "@/lib/haccp/reception-draft";
import { writeStored } from "@/lib/react/use-stored";
import { type Goods, type Temp, type Extra, type Props, TEMP_FIELDS, tenths } from "./reception-form-commun";
import {
  controlesDeDepart,
  donneesReception,
  fournisseurDeDepart,
  problemeDeTemperature,
  temperaturesDeDepart,
} from "./reception-form-envoi";

const idle: FormState = { status: "idle", message: null };

export type EntreeReception = Props & { draft: ReceptionDraft | null; draftKey: string | null };
export type Reception = ReturnType<typeof useReception>;

/** Le formulaire à l'ouverture : le brouillon de l'appareil, sinon la réception à corriger, sinon vide. */
function saisieDeDepart(draft: ReceptionDraft | null, initial: Props["initial"]) {
  return {
    newSupplier: draft?.newSupplier ?? "",
    deliveryNote: draft?.deliveryNote ?? initial?.deliveryNote ?? "",
    goods: draft?.goods ?? initial?.goods ?? [],
    declared: draft?.declared ?? initial?.declaredConform ?? null,
    problem: draft?.problem ?? initial?.problem ?? "",
    correctiveAction: draft?.correctiveAction ?? initial?.correctiveAction ?? "",
    decision: draft?.decision ?? (initial && initial.decision !== "accepte" ? initial.decision : ""),
    comment: draft?.comment ?? initial?.comment ?? "",
    temps: draft?.temps ?? temperaturesDeDepart(initial),
    extras: draft?.extras ?? controlesDeDepart(initial),
  };
}

/** Tout ce que les deux étapes lisent et modifient. */
export function useReception({
  establishmentId,
  suppliers,
  otherSuppliers,
  categories,
  canManageSuppliers,
  initial,
  draft,
  draftKey,
}: EntreeReception) {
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
  const depart = saisieDeDepart(draft, initial);
  // Fournisseur retiré de la liste depuis : à choisir de nouveau.
  const knownSupplier = (v: string) =>
    v === "__nouveau" || v.startsWith("nom:") || suppliers.some((x) => x.id === v) ? v : "";
  const [supplier, setSupplier] = useState(draft ? knownSupplier(draft.supplier) : fournisseurDeDepart(initial));
  const [newSupplier, setNewSupplier] = useState(depart.newSupplier);
  const [deliveryNote, setDeliveryNote] = useState(depart.deliveryNote);
  const [goods, setGoods] = useState<Goods[]>(depart.goods);
  const [declared, setDeclared] = useState<boolean | null>(depart.declared);
  const [problem, setProblem] = useState(depart.problem);
  const [correctiveAction, setCorrectiveAction] = useState(depart.correctiveAction);
  const [decision, setDecision] = useState(depart.decision);
  const [comment, setComment] = useState(depart.comment);
  const [temps, setTemps] = useState<Record<"frais" | "surgele" | "autres", Temp>>(depart.temps);
  const [extras, setExtras] = useState<Extra[]>(depart.extras);
  const [nextKey, setNextKey] = useState(() => Math.max(100, ...(draft?.extras ?? []).map((e) => e.key + 1)));
  const [done, setDone] = useState(false);
  const [correctionReason, setCorrectionReason] = useState("");
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);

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
  // Correction : emballage, étiquette ou date limite notés à la livraison (C01-294).
  const abime = extras.some(
    (e) => !e.packagingOk || !e.labelOk || (!!e.dlc && !!initial?.jour && dlcExpired(e.dlc, initial.jour)),
  );
  // Réception d'une commande, contrôlée produit par produit : aucune catégorie à cocher après coup.
  const sansCategorie = !!initial && !initial.goods.length;
  const nonConform = declared === false || tooHot || abime;
  const tempFields = TEMP_FIELDS.filter((f) => goods.includes(f.code));
  const supplierLabel =
    supplier === "__nouveau"
      ? newSupplier
      : supplier.startsWith("nom:")
        ? supplier.slice(4)
        : (suppliers.find((x) => x.id === supplier)?.name ?? "");

  const autoProblem = useMemo(() => problemeDeTemperature(hotFields, hotExtras, temps), [hotFields, hotExtras, temps]);

  const payload = donneesReception({
    establishmentId,
    supplier,
    newSupplier,
    deliveryNote,
    goods,
    declared,
    nonConform,
    tooHot,
    autoProblem,
    problem,
    decision,
    correctiveAction,
    comment,
    temps,
    extras,
    initial,
    correctionReason,
  });

  const next = () => {
    if (!supplier || (supplier === "__nouveau" && newSupplier.trim().length < 2))
      return setStepError("Choisissez le fournisseur.");
    if (!goods.length && !sansCategorie)
      return setStepError("Cochez au moins une catégorie : frais, surgelé, sec ou autres.");
    if (declared === null) return setStepError("Indiquez l'état de la livraison : conforme ou non conforme.");
    if (declared === false && (!problem.trim() || !correctiveAction.trim() || !decision))
      return setStepError("Livraison non conforme : décrivez le problème, l'action corrective et la décision.");
    setStepError(null);
    window.history.pushState(null, "", window.location.href);
    setStep(2);
    window.scrollTo({ top: 0 });
  };
  const ajouterControle = () => {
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
  };

  return {
    initial,
    suppliers,
    otherSuppliers,
    categories,
    canManageSuppliers,
    action,
    actionSubmit,
    pending,
    s,
    step,
    stepError,
    supplier,
    setSupplier,
    newSupplier,
    setNewSupplier,
    deliveryNote,
    setDeliveryNote,
    goods,
    setGoods,
    declared,
    setDeclared,
    problem,
    setProblem,
    correctiveAction,
    setCorrectiveAction,
    decision,
    setDecision,
    comment,
    setComment,
    temps,
    setTemps,
    extras,
    setExtras,
    ajouterControle,
    done,
    setDone,
    correctionReason,
    setCorrectionReason,
    photoUrl,
    setPhotoUrl,
    maxOf,
    over,
    tooHot,
    abime,
    sansCategorie,
    tempFields,
    supplierLabel,
    autoProblem,
    payload,
    next,
  };
}
