/**
 * « 1.250 » dans un fichier : mille deux cent cinquante euros, ou un euro vingt-cinq ? (audit Finance, tour 79)
 *
 * Un seul signe suivi de trois chiffres ne se lit pas seul : avant, il valait toujours 1,25 €, sans message. Le reste du
 * fichier tranche : « 45,30 » ailleurs dit que la virgule sépare les centimes, donc que le point sépare les milliers. Sans
 * indice, le montant est refusé avec la façon de l'écrire, jamais deviné. À réserver aux montants : « 1,250 » kg reste 1,25 kg.
 */
import { FinancialInputError } from "@/lib/finance";

type Signe = "," | ".";
const autre = (s: Signe): Signe => (s === "," ? "." : ",");
const nu = (raw: string) => raw.replace(/[\s€()+−–-]|eur(?:os?)?/gi, "");
const AMBIGU = /^[1-9]\d{0,2}([.,])\d{3}$/;
/** « 1.234.567 » : le même signe deux fois sépare forcément des milliers. */
const REPETE = /^[1-9]\d{0,2}(?:(?:\.\d{3}){2,}|(?:,\d{3}){2,})$/;

/** Le signe des centimes que ce montant prouve, `null` s'il ne prouve rien. */
function preuve(s: string): Signe | null {
  const point = s.lastIndexOf("."),
    virgule = s.lastIndexOf(",");
  if (point < 0 && virgule < 0) return null;
  if (REPETE.test(s)) return point < 0 ? "." : ",";
  if (point >= 0 && virgule >= 0) return point > virgule ? "." : ",";
  return AMBIGU.test(s) ? null : point >= 0 ? "." : ",";
}

/** Lecteur des montants d'un fichier : rend l'écriture sans séparateur de milliers quand elle prêterait à confusion. */
export function montantsDuFichier(montants: Iterable<string>): (raw: string) => string {
  const signes = new Set<Signe>();
  let ambigus = 0,
    entiers = 0;
  for (const m of montants) {
    const s = nu(m);
    const p = preuve(s);
    if (p) signes.add(p);
    else if (AMBIGU.test(s)) ambigus++;
    else if (/^[1-9]\d{0,2}$/.test(s)) entiers++;
  }
  // Tous les montants du fichier ont trois décimales (« 45.300 », « 12.000 »…) : c'est l'écriture du logiciel.
  const troisDecimales = !signes.size && !entiers && ambigus >= 3;
  return (raw) => {
    const s = nu(raw);
    if (REPETE.test(s)) return raw.replace(/[.,]/g, "");
    const signe = AMBIGU.exec(s)?.[1] as Signe | undefined;
    if (!signe || troisDecimales) return raw;
    if (signes.size === 1) return signes.has(autre(signe)) ? raw.replace(signe, "") : raw;
    throw new FinancialInputError(
      `montant ambigu « ${raw.trim()} » : écrivez « ${s.replace(signe, "")} » ou « ${s.replace(signe, ",").slice(0, -1)} »`,
    );
  };
}
