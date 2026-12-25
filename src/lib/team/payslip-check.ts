/**
 * Contrôle des bulletins (v0.656, cahier RH §31) : le texte d'un bulletin de paie déposé est rapproché des variables
 * envoyées à la comptable pour le même mois. Fonctions pures (pas de base) ; le service est `services/team/payslip-check.ts`.
 *
 * - ALTAIR ne fait pas la paie et ne corrige rien : il signale seulement ce qui ne correspond pas, « à vérifier ».
 * - Seules des lignes reconnues sans ambiguïté sont lues (mots du libellé, puis nombres de la ligne). Un bulletin scanné
 *   (image sans texte) est « illisible » : rien n'est deviné.
 * - Les montants sont des décimaux (jamais de flottant) ; un écart d'un centime est un écart.
 * - Points contrôlés : repas (nombre d'avantages en nature), transport (prise en charge employeur), acompte, primes,
 *   heures supplémentaires et complémentaires (quantités).
 */
import { toDecimal } from "@/lib/finance";

type D = ReturnType<typeof toDecimal>;

export type CheckKey = "repas" | "transport" | "acompte" | "primes" | "heuresSup" | "heuresComp";
export const CHECK_LABELS: Record<CheckKey, string> = {
  repas: "Repas (avantage en nature)",
  transport: "Transport (part employeur)",
  acompte: "Acompte",
  primes: "Primes",
  heuresSup: "Heures supplémentaires",
  heuresComp: "Heures complémentaires",
};
const UNIT: Record<CheckKey, "nombre" | "euros" | "heures"> = {
  repas: "nombre",
  transport: "euros",
  acompte: "euros",
  primes: "euros",
  heuresSup: "heures",
  heuresComp: "heures",
};

/** Ce qui a été lu sur le bulletin, par point : total et lignes d'origine (montrées telles quelles). */
export type PayslipReading = {
  readable: boolean;
  found: Partial<Record<CheckKey, { total: string; lines: string[] }>>;
};

const plain = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** Nombres d'une ligne au format français (« 1 234,56 », « -300,00 », « 151.67 »), dans l'ordre. */
export function numbersOf(line: string): D[] {
  const out: D[] = [];
  const re = /(-?)\s?(\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)(?:[,.](\d+))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    const int = m[2]!.replace(/[ \u00a0\u202f]/g, "");
    const raw = `${m[1] === "-" ? "-" : ""}${int}${m[3] ? `.${m[3]}` : ""}`;
    out.push(toDecimal(raw, "nombre du bulletin"));
  }
  return out;
}

/**
 * Lignes de cotisations et totaux qui parlent d'heures sans en donner le nombre (C02-124) : « Réductions salariales sur heures
 * supplémentaires », « Montant net des heures compl/suppl exonérées » (libellé de l'arrêté du 31/01/2023), cumuls.
 */
const HOURS_AMOUNT = /reduc|exon|alleg|deduc|cotis|cumul|montant|imposable|total/;

/** Une ligne du bulletin compte pour un point si son libellé correspond, sans les faux amis (taxe transport, etc.). */
const RULES: { key: CheckKey; match: RegExp; not?: RegExp; take: "quantite" | "montant" }[] = [
  {
    key: "repas",
    match: /\b(avantages?|av\.?|a\.?n\.?)\s*(en\s+nature\s*)?(nourriture|repas)\b/,
    not: /indemnite|compensatrice/,
    take: "quantite",
  },
  {
    key: "transport",
    match: /transport|navigo|imagine\s*r|velib|forfait\s+mobilit|titre\s+de\s+transport|abonnement/,
    not: /versement|taxe|cotisation|contribution/,
    take: "montant",
  },
  { key: "acompte", match: /\bacomptes?\b/, take: "montant" },
  {
    key: "primes",
    match: /\b(primes?|gratification|bonus)\b/,
    not: /transport|panier|anciennete|activite|mutuelle|assurance|pole\s+emploi/,
    take: "montant",
  },
  {
    key: "heuresSup",
    match: /\b(heures?|hres?|h)\.?\s*sup|\bhs\b/,
    not: new RegExp(`compl|${HOURS_AMOUNT.source}`),
    take: "quantite",
  },
  { key: "heuresComp", match: /\b(heures?|hres?|h)\.?\s*compl|\bhc\b/, not: HOURS_AMOUNT, take: "quantite" },
];

/** Ligne sans ses taux ni ses dates (pour ne pas confondre « 25 % » ou « 01/11 » avec une quantité). */
const withoutRates = (line: string) =>
  line.replace(/\d{1,2}\/\d{1,2}(?:\/\d{2,4})?/g, " ").replace(/\d+(?:[,.]\d+)?\s*%/g, " ");

/**
 * L'avantage en nature repas est ajouté au brut (22 × 4,10 = 90,20) puis repris en bas de bulletin (« Avantages nourriture
 * - 90,20 ») : cette reprise est un montant, pas un nombre de repas (C02-124).
 */
const isMealTakeBack = (nums: D[], alreadyCounted: boolean) =>
  nums.at(-1)!.isNegative() || (nums.length === 1 && (alreadyCounted || !nums[0]!.isInteger()));

/**
 * Lecture d'un bulletin. `text` : texte du PDF (une ligne par ligne visuelle). Une ligne lue donne sa quantité (premier
 * nombre) ou son montant (dernier nombre, colonne « à payer » ou « à déduire »), en valeur absolue.
 */
export function readPayslip(text: string): PayslipReading {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const readable = text.replace(/\s+/g, "").length >= 80;
  const found: PayslipReading["found"] = {};
  if (!readable) return { readable, found };
  for (const line of lines) {
    const p = plain(line);
    for (const r of RULES) {
      if (!r.match.test(p) || (r.not && r.not.test(p))) continue;
      const nums = numbersOf(withoutRates(line));
      if (!nums.length) continue;
      if (r.key === "repas" && isMealTakeBack(nums, !!found.repas)) continue;
      const v = (r.take === "quantite" ? nums[0]! : nums.at(-1)!).abs();
      if (v.isZero()) continue;
      const cur = found[r.key];
      found[r.key] = {
        total: (cur ? toDecimal(cur.total).plus(v) : v).toFixed(2),
        lines: [...(cur?.lines ?? []), line.slice(0, 160)],
      };
      break;
    }
  }
  return { readable, found };
}

/** Valeur attendue d'après une ligne de variables envoyée (textes du tableau de fin de mois). */
export function expectedFrom(values: Record<string, string>): Partial<Record<CheckKey, string>> {
  const out: Partial<Record<CheckKey, string>> = {};
  const first = (s: string | undefined) => (s ? numbersOf(withoutRates(s))[0] : undefined);
  const hours = (keys: string[]) => {
    let t = toDecimal("0");
    for (const k of keys) {
      const n = first(values[k]);
      if (n) t = t.plus(n);
    }
    return t.isZero() ? undefined : t.toFixed(2);
  };
  const meals = first(values.repas);
  if (meals && !meals.isZero()) out.repas = meals.toFixed(2);
  const advance = first(values.acompte);
  if (advance && !advance.isZero()) out.acompte = advance.abs().toFixed(2);
  const bonus = first(values.primes);
  if (bonus && !bonus.isZero()) out.primes = bonus.toFixed(2);
  // Transport : « Navigo mois 45,40 € + Vélo 18,60 € = 64,00 € · temps partiel… · Prime transport 20 € ».
  if (values.transport) {
    let t = toDecimal("0");
    for (const part of values.transport.split(" · ")) {
      if (/^temps partiel/i.test(part.trim())) continue;
      const scope = part.includes(" = ") ? part.split(" = ").at(-1)! : part;
      for (const a of scope.matchAll(/(\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)(?:,(\d+))?\s*€/g)) {
        const raw = `${a[1]!.replace(/[ \u00a0\u202f]/g, "")}${a[2] ? `.${a[2]}` : ""}`;
        t = t.plus(toDecimal(raw, "transport envoyé"));
      }
    }
    if (!t.isZero()) out.transport = t.toFixed(2);
  }
  const sup = hours(["contratMaj", "sup10", "sup20", "sup50"]);
  if (sup) out.heuresSup = sup;
  const comp = hours(["comp10", "comp25"]);
  if (comp) out.heuresComp = comp;
  return out;
}

export type CheckStatus = "ok" | "ecart" | "absent" | "en_plus";
export type CheckItem = {
  key: CheckKey;
  label: string;
  unit: "nombre" | "euros" | "heures";
  sent: string | null;
  read: string | null;
  status: CheckStatus;
  lines: string[];
};
export type PayslipVerdict = "conforme" | "a_verifier" | "illisible";

/**
 * Rapprochement d'un bulletin et de la ligne envoyée : chaque point attendu ou lu donne un résultat. Un point lu sur le
 * bulletin sans variable envoyée n'est signalé que pour le repas, le transport et l'acompte (une prime d'ancienneté du
 * cabinet, par exemple, n'a pas à figurer dans les variables).
 */
export function comparePayslip(
  reading: PayslipReading,
  values: Record<string, string> | null,
): { verdict: PayslipVerdict; items: CheckItem[] } {
  if (!reading.readable) return { verdict: "illisible", items: [] };
  const expected = values ? expectedFrom(values) : {};
  const keys = (Object.keys(CHECK_LABELS) as CheckKey[]).filter(
    (k) => expected[k] || (reading.found[k] && (k === "repas" || k === "transport" || k === "acompte")),
  );
  const items: CheckItem[] = keys.map((k) => {
    const sent = expected[k] ?? null;
    const read = reading.found[k]?.total ?? null;
    const status: CheckStatus =
      sent && read ? (toDecimal(sent).equals(toDecimal(read)) ? "ok" : "ecart") : sent ? "absent" : "en_plus";
    return { key: k, label: CHECK_LABELS[k], unit: UNIT[k], sent, read, status, lines: reading.found[k]?.lines ?? [] };
  });
  return { verdict: items.every((i) => i.status === "ok") ? "conforme" : "a_verifier", items };
}

/** « 22 », « 45,40 € », « 8,67 h » : valeur lisible d'un point. */
export function fmtCheck(v: string | null, unit: CheckItem["unit"]): string {
  if (v === null) return "—";
  const d = toDecimal(v);
  const s = (unit === "nombre" && d.isInteger() ? d.toFixed(0) : d.toFixed(2)).replace(".", ",");
  return unit === "euros" ? `${s} €` : unit === "heures" ? `${s} h` : s;
}
