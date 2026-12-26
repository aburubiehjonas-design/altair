"use client";
/** Étiquette à vérifier : durée, préparateur, allergènes, dates et ce qui empêche d'imprimer. */
import { useState } from "react";
import { lettresIllisibles } from "@/lib/documents/pdf-text";
import {
  labelDlc,
  MAX_LABEL_DAYS,
  type KitchenLabelKind,
  type LabelFormat,
  type OriginalDateKind,
} from "@/lib/haccp/kitchen-labels";
import { type LabelPrintState } from "./actions";
import { saveLastPreparer, useLastPreparer } from "./printer";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { type Choice, type LabelPreparer } from "./etiquette-commun";

export type FicheProps = {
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
};

export type FicheEtiquette = ReturnType<typeof useFiche>;

export function useFiche({ choice, kind, today, defaultService, preparers, me, dispatch, state }: FicheProps) {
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
  // Le refus d'un produit précédent ne s'affiche pas sur celui qu'on vient d'ouvrir.
  const [before] = useState(state);
  const error = state.status === "error" && state !== before ? state.message : null;
  const print = (f: FormData) => {
    if (preparer) saveLastPreparer(preparer);
    dispatch(f);
  };
  // Un refus ou une coupure laisse la quantité, le lot et la date tapés.
  const onSubmit = useKeptSubmit(state, print);

  return {
    days,
    setDays,
    preparer,
    setPreparer,
    allPreparers,
    setAllPreparers,
    copies,
    setCopies,
    setNom,
    illisible,
    declares,
    declared,
    setDeclared,
    none,
    setNone,
    service,
    setService,
    day,
    setDay,
    originalDlc,
    setOriginalDlc,
    dateKind,
    setDateKind,
    more,
    setMore,
    n,
    preview,
    tropLong,
    originPassed,
    listed,
    needPreparer,
    needAllergens,
    error,
    print,
    onSubmit,
  };
}
