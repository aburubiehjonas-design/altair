import { D } from "@/lib/finance";
import { type Calcul } from "@/lib/ialtair/calculs";
import { type PeriodeLue } from "@/lib/ialtair/periode";
import { type Demande, lienPeriode, blocChiffres } from "@/lib/services/steering/ialtair-commun";

export const frDate = (d: string) => d.split("-").reverse().join("/");
export const pct = (d: D) => `${d.toDecimalPlaces(1, D.ROUND_HALF_UP).toString().replace(".", ",")} %`;
export const MOIS_MAX = 12;

export const JOURS_NOMS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"] as const;
export type De<G extends Calcul["genre"]> = Extract<Calcul, { genre: G }>;
export const lienVentes = (d: Demande, p: PeriodeLue) => [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)];
export const sansVente = (d: Demande, p: PeriodeLue, titre: string) =>
  blocChiffres("ca", d, p, {
    titre,
    texte: "Aucune vente n'est importée sur cette période.",
    chiffres: [],
    certitude: "absente",
    liens: lienVentes(d, p),
  });
