"use client";
/**
 * Planning fournisseurs à cocher (v0.351, Jonas 12/12/2026) : les 7 cases d'un fournisseur, cochées = jour de livraison.
 * Chaque clic est enregistré tout de suite (une seule écriture à la fois par fournisseur) ; en cas de refus, la case revient
 * à l'état enregistré et la raison s'affiche. « Cde » marque le jour où il faut commander (délai du fournisseur).
 * v0.369 (Jonas 12/12/2026) : le délai (J+1…), l'heure limite et le franco se changent aussi dans la ligne, enregistrés tout de
 * suite sur la fiche du fournisseur ; les « Cde » suivent le nouveau délai.
 * v0.429 (Jonas 13/12/2026) : le « Cas particulier » s'écrit directement dans la case (Entrée ou clic ailleurs enregistre,
 * Échap annule), sans passer par la fiche. Le franco se choisit en € HT, en bouteilles ou en litres.
 */
import { WEEKDAYS } from "@/lib/purchasing/order-day";
import { CaseFranco, CaseNote, CaseRythme } from "./planning-conditions";
import { usePlanningLigne, type LigneFournisseur } from "./planning-etat";
import { CaseJour } from "./planning-jour";

export function PlanningRowCells(ligne: LigneFournisseur) {
  const { supplierName, canEdit, todayW } = ligne;
  const l = { ...usePlanningLigne(ligne), supplierName, canEdit };
  return (
    <>
      <CaseRythme l={l} />
      <CaseFranco l={l} />
      <CaseNote l={l} />
      {WEEKDAYS.map((d, i) => (
        <CaseJour key={d.n} l={l} d={d} i={i} todayW={todayW} />
      ))}
    </>
  );
}
