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

/**
 * Nombres d'une ligne au format français, dans l'ordre : « 1 234,56 », « 1.234,56 », « -300,00 », « 300,00- », « 151.67 ».
 */
export const numbersOf = (line: string): D[] => numbersRead(line).map((n) => n.v);

/** Les mêmes, avec le nombre de décimales écrites : « 13,3430 » en a quatre, ce que la valeur seule ne dit plus. */
type Read = {
  v: D;
  decimals: number;
  /** Deux colonnes collées par une espace : « 12 187,65 » peut être 12 187,65 ou 12 puis 187,65 (CA02-18). */
  split?: [D, D];
};
function numbersRead(line: string): Read[] {
  const out: Read[] = [];
  const re =
    /(-?)\s?(?:(\d{1,3}(?:\.\d{3})+)(?=,\d)|(\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?!\d))|(\d+))(?:[,.](\d+)(-(?=\s|$))?)?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    const int = (m[2] ?? m[3] ?? m[4])!.replace(/[ .\u00a0\u202f]/g, "");
    const raw = `${m[1] === "-" || m[6] ? "-" : ""}${int}${m[5] ? `.${m[5]}` : ""}`;
    const cols =
      m[3] && !m[1] && !m[6] ? /^(\d{1,3})[ \u00a0\u202f](\d{3}(?:[ \u00a0\u202f]\d{3})*)$/.exec(m[3]) : null;
    out.push({
      v: toDecimal(raw, "nombre du bulletin"),
      decimals: m[5]?.length ?? 0,
      ...(cols && {
        split: [toDecimal(cols[1]!), toDecimal(`${cols[2]!.replace(/\D/g, "")}${m[5] ? `.${m[5]}` : ""}`)] as [D, D],
      }),
    });
  }
  return out;
}

/** Totaux, cumuls et rappels : ils répètent une ligne déjà lue, quel que soit le point. */
const REPEATS = /\b(total|totaux|cumul\w*|dont|avant)\b|net a payer/;
/**
 * Lignes de cotisations et totaux qui parlent d'heures sans en donner le nombre (C02-124) : « Réductions salariales sur heures
 * supplémentaires », « Montant net des heures compl/suppl exonérées » (libellé de l'arrêté du 31/01/2023), repos acquis.
 */
const HOURS_AMOUNT =
  /reduc|exon|defisc|alleg|deduc|cotis|montant|imposable|\brepos\b|compensat|mutuelle|prevoyance|sante/;

/** Une ligne du bulletin compte pour un point si son libellé correspond, sans les faux amis (taxe transport, etc.). */
const RULES: { key: CheckKey; match: RegExp; not?: RegExp; take: "quantite" | "montant" }[] = [
  {
    key: "repas",
    match:
      /\b(avantages?|av|a\.?n)\b[^\d]*\b(nourriture|repas)\b|^(nourriture|repas)\b|^(nb|nbre|nombre)\.?\s+(de\s+|d')?repas\b/,
    // Reprise en bas de bulletin (« Déduction avantage repas ») : ce qui avait été ajouté au brut est retiré du net.
    not: /indemnite|compensat|deduc|repris|retenue|titre|ticket|panier|prime|frais/,
    take: "quantite",
  },
  {
    key: "transport",
    match: /transport|navigo|imagine\s*r|velib|forfait\s+mobilit|titre\s+de\s+transport|abonnement/,
    not: /versement|taxe|cotisation|contribution|regional|non\s+soumis/,
    take: "montant",
  },
  { key: "acompte", match: /\bacomptes?\b|\bavances?\s+(sur|de)\s+salaires?\b/, take: "montant" },
  {
    key: "primes",
    match: /\b(primes?|gratification|bonus)\b/,
    not: /transport|panier|anciennete|activite|mutuelle|assurance|pole\s+emploi/,
    take: "montant",
  },
  {
    key: "heuresSup",
    match: /\b(heures?|hres?|h)\.?\s*(sup|major)|\bh\.?s\b/,
    not: new RegExp(`compl|${HOURS_AMOUNT.source}`),
    take: "quantite",
  },
  {
    key: "heuresComp",
    match: /\b(heures?|hres?|h)\.?\s*compl|\bh\.?c\b/,
    not: HOURS_AMOUNT,
    take: "quantite",
  },
];

/** Ligne sans ses taux ni ses dates (pour ne pas confondre « 25 % » ou « 01/11 » avec une quantité). */
const withoutRates = (line: string) =>
  line.replace(/\d{1,2}\/\d{1,2}(?:\/\d{2,4})?/g, " ").replace(/\d+(?:[,.]\d+)?\s*%/g, " ");

/** Ligne d'heures : « 17h20 » devient « 17,33 », et les rangs (« de 36 à 39h », « 36e à 39e heure ») sont retirés. */
const withoutHourRanks = (line: string) =>
  line
    .replace(/\b(\d+)(\s?)[h:]\2([0-5]\d)\b(?![,.]\d)/gi, (_, h: string, _sep: string, min: string) =>
      toDecimal(min).div(60).plus(toDecimal(h)).toFixed(2).replace(".", ","),
    )
    .replace(
      /\b(?:de|du)\s+(?:la\s+)?\d+\s*(?:h|e|è?me)?\s*(?:à|a|au)\s+(?:la\s+)?\d+\s*(?:heures?|h|e|è?me)?(?![\wè,.])/gi,
      " ",
    )
    .replace(/\b\d+\s*(?:e|è?me)\s*(?:à|a|au|-)\s*\d+\s*(?:e|è?me)(?![\wè])/gi, " ")
    .replace(/\b(?:delà|dela)\s+de\s+(?:la\s+)?\d+\s*(?:heures?|h|e|è?me)?(?![\wè,.])/gi, " ");

const MAJORATIONS = ["10", "20", "25", "50", "110", "120", "125", "150"];
const near = (a: D, b: D) => a.minus(b).abs().lessThanOrEqualTo("0.05");

/**
 * Quantité d'une ligne. Le nombre qui, multiplié par le taux, donne le montant est sûr, quel que
 * soit l'ordre des colonnes ; un nombre de repas est celui des deux qui est entier, et un nombre à quatre décimales est un taux
 * horaire, pas des heures (CA02-17). Sinon le premier nombre, sans le code
 * de majoration du libellé (« HS 110 17,33 »). `null` : rien d'assez clair, le point reste « non reconnu ».
 */
function quantityOf(read: Read[], hours: boolean): D | null {
  const nums = read.map((n) => n.v);
  const isRate = (i: number) => read[i]!.decimals >= 4;
  // Montant cherché de droite à gauche : la dernière colonne d'abord, la première en dernier recours.
  for (let k = nums.length - 1; k >= 0 && nums.length > 2; k--)
    for (let i = 0; i < nums.length - 1; i++)
      for (let j = i + 1; j < nums.length; j++) {
        const [a, b, amount] = [nums[i]!, nums[j]!, nums[k]!];
        if (i === k || j === k || a.isZero() || amount.isZero() || !near(a.times(b).abs(), amount.abs())) continue;
        return (hours ? isRate(i) && !isRate(j) : !a.isInteger() && b.isInteger()) ? b : a;
      }
  // Taux suivi du nombre et du montant collés : « 15,63750 12 187,65 » = 12 heures à 15,6375 € (CA02-18).
  for (let i = 1; i < read.length; i++) {
    const cols = read[i]!.split;
    if (cols && !cols[0].isZero() && near(cols[0].times(nums[i - 1]!), cols[1])) return cols[0];
  }
  const rest = hours && nums.length > 1 && MAJORATIONS.includes(nums[0]!.toFixed()) ? nums.slice(1) : nums;
  const q = rest[0]!;
  // Un taux horaire à côté d'autres nombres sans calcul qui le confirme : « non reconnu » plutôt que des heures fausses.
  if (hours && rest.length > 1 && isRate(nums.length - rest.length)) return null;
  // Un montant n'est pas une quantité : plus de 100 h supplémentaires seules sur la ligne, ou un nombre de repas à centimes
  // qu'aucun calcul ne confirme (« 4,39 22,00 » se lisait 4,39 repas, C12-323).
  if (hours ? rest.length === 1 && q.abs().greaterThan(100) : !q.isInteger()) return null;
  return q;
}

/** Bornes de lecture : un PDF anormal (ligne sans fin, centaines de nombres) ne ralentit pas la page. */
const MAX_LINE = 400;
const MAX_NUMBERS = 12;

type Entry = { v: D; line: string; label: string; alone: boolean };
/** Un point lu deux fois sur le bulletin (repas repris à l'identique, majoration à part des heures) ne compte qu'une fois. */
function withoutDoubles(key: CheckKey, entries: Entry[]): Entry[] {
  if (key === "repas") {
    // Un nombre seul à côté d'une ligne complète est le montant repris (« Avantages nourriture 96,00 »).
    const full = entries.some((e) => !e.alone);
    return entries.filter((e, i) => !(full && e.alone) && entries.findIndex((x) => x.line === e.line) === i);
  }
  if (key !== "heuresSup" && key !== "heuresComp") return entries;
  const isMaj = (e: Entry) => /majoration/.test(e.label);
  return entries.filter((e) => !isMaj(e) || !entries.some((x) => !isMaj(x) && x.v.equals(e.v)));
}

/**
 * Lecture d'un bulletin. `text` : texte du PDF (une ligne par ligne visuelle). Une ligne lue donne sa quantité ou son
 * montant (dernier nombre, colonne « à payer » ou « à déduire »), en valeur absolue.
 */
export function readPayslip(text: string): PayslipReading {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim().slice(0, MAX_LINE))
    .filter(Boolean);
  const readable = text.replace(/\s+/g, "").length >= 80;
  const found: PayslipReading["found"] = {};
  if (!readable) return { readable, found };
  const entries = new Map<CheckKey, Entry[]>();
  for (const line of lines) {
    const p = plain(line);
    if (REPEATS.test(p)) continue;
    for (const r of RULES) {
      if (!r.match.test(p) || r.not?.test(p)) continue;
      const hours = r.key === "heuresSup" || r.key === "heuresComp";
      const all = numbersRead(withoutRates(hours ? withoutHourRanks(line) : line));
      const nums =
        r.take === "quantite" ? [...all.slice(0, MAX_NUMBERS - 1), ...all.slice(MAX_NUMBERS - 1).slice(-1)] : all;
      if (!nums.length) continue;
      // Reprise des repas : même libellé que l'ajout au brut, montant négatif (« Avantages nourriture - 90,20 »).
      if (r.key === "repas" && nums.at(-1)!.v.isNegative()) continue;
      const v = r.take === "quantite" ? quantityOf(nums, hours) : nums.at(-1)!.v;
      if (!v || v.isZero()) continue;
      entries.set(r.key, [...(entries.get(r.key) ?? []), { v: v.abs(), line, label: p, alone: nums.length === 1 }]);
      break;
    }
  }
  for (const [key, all] of entries) {
    const kept = withoutDoubles(key, all);
    found[key] = {
      total: kept.reduce((t, e) => t.plus(e.v), toDecimal("0")).toFixed(2),
      lines: kept.map((e) => e.line.slice(0, 160)),
    };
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
