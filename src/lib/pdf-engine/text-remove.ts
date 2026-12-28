/**
 * AltairPDF, « Modifier le texte » (chantier 20) : retire vraiment l'ancienne ligne du fichier, au lieu de la couvrir.
 *
 * Un prix corrigé ne doit plus se retrouver par une recherche ou un copier-coller. Les lettres de la ligne sont
 * retirées du contenu de la page, puis la page est relue par Poppler : tous les autres mots doivent être restés exactement
 * à leur place. Sinon (police illisible, texte rangé dans un objet), rien n'est retiré et l'appelant
 * couvre l'ancienne ligne comme avant.
 */
import { runEngine } from "./exec";
import { pageView } from "./geometry";
import { withPdfLib } from "./helpers";
import { parMorceaux } from "@/lib/files/par-morceaux";
import { silenced } from "./left-behind";
import { cutText, pushText } from "./page-objects";
import type { PreparedPdf } from "./prepare";
import { parseBbox } from "./redact";

export type Line = { p: number; x: number; y: number; w: number; h: number; /** Texte de la ligne. */ o?: string };
type Word = { x0: number; y0: number; x1: number; y1: number; text: string };

/** Mots à cheval sur le bord d'une ligne corrigée, au plus. */
const CUT_MAX = 1000;

const keyOf = (w: Word) => `${w.text}|${Math.round(w.x0 * 2)}|${Math.round(w.y0 * 2)}`;

/**
 * Les mots restés sont-ils exactement ceux d'avant, moins ceux des lignes retirées ? Un mot à cheval (« Modèle, » dont seul
 * « Modèle » est dans la ligne) doit garder juste ce qui dépasse. `inside` : part du mot, de 0 à 1, couverte par une ligne,
 * et bord d'où elle part. Règle pure.
 */
export function onlyLinesGone(
  before: Word[],
  after: Word[],
  inside: (w: Word) => { share: number; from: "debut" | "fin" },
): boolean {
  const left = new Map<string, number>();
  for (const w of after) left.set(keyOf(w), (left.get(keyOf(w)) ?? 0) + 1);
  let gone = 0;
  let rest = after.length;
  const cut: { w: Word; share: number; from: "debut" | "fin" }[] = [];
  for (const w of before) {
    const { share, from } = inside(w);
    if (share > 0) gone++;
    if (share >= 0.97) continue;
    if (share > 0.03) {
      cut.push({ w, share, from });
      continue;
    }
    const n = left.get(keyOf(w)) ?? 0;
    if (!n) return false;
    left.set(keyOf(w), n - 1);
    rest--;
  }
  // Une ligne corrigée coupe quelques mots, jamais des milliers : la comparaison deux à deux bloquerait le serveur (C13-116).
  if (!gone || cut.length > CUT_MAX) return false;
  // Ce qui reste d'un mot à cheval : son début ou sa fin, à la même place.
  for (const { w, share, from } of cut) {
    const slack = 1 + 0.15 * (w.x1 - w.x0);
    const edge = from === "debut" ? w.x0 + share * (w.x1 - w.x0) : w.x0;
    const found = after.find(
      (a) =>
        // Ce qui reste d'un mot peut être d'une autre police, au cadre moins haut autour de la même ligne.
        (Math.abs(a.y0 - w.y0) < 1 || Math.abs(a.y0 + a.y1 - w.y0 - w.y1) < 2) &&
        Math.abs(a.x0 - edge) < slack &&
        a.text.length < w.text.length &&
        (from === "debut" ? w.text.endsWith(a.text) : w.text.startsWith(a.text)) &&
        (left.get(keyOf(a)) ?? 0) > 0,
    );
    if (!found) return false;
    left.set(keyOf(found), left.get(keyOf(found))! - 1);
    rest--;
  }
  return rest === 0;
}

async function wordsOf(dir: string, path: string, page: number) {
  const n = String(page);
  const r = await runEngine("pdftotext", ["-q", "-bbox", "-cropbox", "-enc", "UTF-8", "-f", n, "-l", n, path, "-"], {
    cwd: dir,
  });
  return r.code === 0 ? (parseBbox(r.stdout.toString("utf8"))[0] ?? null) : null;
}

/** Retire ces lignes quand c'est sûr ; `removed` = celles qui ont vraiment quitté la page. */
export async function removeLines<T extends Line>(
  dir: string,
  p: PreparedPdf,
  lines: T[],
): Promise<{ path: string; removed: Set<T> }> {
  const removed = new Set<T>();
  let path = p.path;
  const tryCut = async (n: number, some: T[], tight = false): Promise<boolean> => {
    const before = await wordsOf(dir, path, n);
    if (!before) return false;
    let shown = { w: 0, h: 0 };
    let cut = 0;
    const next = await withPdfLib(dir, { ...p, path }, async (doc) => {
      const page = doc.getPage(n - 1);
      shown = pageView(page).shown;
      const { cuts, ids } = cutText(page, some, tight);
      cut = cuts;
      if (cuts)
        await parMorceaux(
          silenced(
            doc,
            page,
            ids,
            some.flatMap((l) => l.o ?? []),
          ),
        );
    });
    if (!cut) return false;
    const after = await wordsOf(dir, next, n);
    const kept = new Set(after?.words.map(keyOf));
    const inside = (w: Word) => {
      const [y0, y1] = [w.y0 / shown.h, w.y1 / shown.h];
      const [x0, x1] = [w.x0 / shown.w, w.x1 / shown.w];
      let best = { share: 0, from: "debut" as "debut" | "fin" };
      let sum = 0;
      for (const l of some) {
        // Le cadre d'un mot est parfois bien plus haut que ses lettres (police aux mesures larges) : il contient alors la ligne.
        const middle = (y0 + y1) / 2;
        const common = Math.min(y1, l.y + l.h) - Math.max(y0, l.y);
        if ((middle < l.y || middle > l.y + l.h) && (y1 - y0 < 1.5 * l.h || common < 0.95 * l.h)) continue;
        const share = (Math.min(x1, l.x + l.w) - Math.max(x0, l.x)) / Math.max(1e-9, x1 - x0);
        // Un cadre très haut contient plusieurs lignes : ce mot est de celle-ci s'il est parti avec elle et qu'elle le dit.
        const alien = share >= 0.97 && !(l.o ?? w.text).includes(w.text);
        if (y1 - y0 >= 1.5 * l.h && (alien || kept.has(keyOf(w)))) continue;
        if (share > 0) sum += share;
        if (share > best.share) best = { share, from: l.x <= x0 + 0.03 * (x1 - x0) ? "debut" : "fin" };
      }
      // Un mot partagé entre deux lignes corrigées ensemble part en entier.
      return { ...best, share: Math.min(1, sum) };
    };
    if (!after || !onlyLinesGone(before.words, after.words, inside)) return false;
    path = next;
    for (const l of some) removed.add(l);
    return true;
  };
  // Une seule ligne récalcitrante ne doit pas empêcher les autres de partir : on coupe en deux jusqu'à elle.
  let tries = 60;
  const cutAll = async (n: number, some: T[]): Promise<void> => {
    if (tries-- <= 0 || (await tryCut(n, some))) return;
    if (some.length === 1) {
      // Lignes serrées : le cadre de celle-ci touche les lettres de sa voisine.
      await tryCut(n, some, true);
      return;
    }
    const half = some.length >> 1;
    await cutAll(n, some.slice(0, half));
    await cutAll(n, some.slice(half));
  };
  for (const n of new Set(lines.map((l) => l.p)))
    await cutAll(
      n,
      lines.filter((l) => l.p === n),
    );
  return { path, removed };
}

/** Phrases d'une page reprises une à une, au plus, quand elles ne se poussent pas toutes ensemble. */
const MOST_ROWS = 20;

/**
 * Pousse la suite d'une phrase (tour 47). Page par page : les lettres doivent rester les mêmes et rien ne doit bouger hors des
 * lignes touchées, sinon la page est laissée comme elle était. `by` : ce qui fait avancer le morceau ; `done` : morceaux poussés.
 */
export async function pushLines<T extends Line & { dx: number; by: unknown }>(
  dir: string,
  p: PreparedPdf,
  from: string,
  pushes: T[],
): Promise<{ path: string; done: Set<T> }> {
  const done = new Set<T>();
  let path = from;
  const waiting = [...new Set(pushes.map((l) => l.p))].map((n) => pushes.filter((l) => l.p === n));
  for (let own = waiting.shift(); own; own = waiting.shift()) {
    const n = own[0]!.p;
    const before = await wordsOf(dir, path, n);
    if (!before) continue;
    // Une phrase qui ne se laisse pas pousser n'empêche pas les autres de la page : elles sont reprises une à une.
    const rows = [...new Set(own.map((l) => l.by))];
    const apart = () => {
      if (rows.length > 1 && rows.length <= MOST_ROWS)
        waiting.push(...rows.map((by) => own!.filter((l) => l.by === by)));
    };
    let shown = { w: 0, h: 0 };
    let all = false;
    const next = await withPdfLib(dir, { ...p, path }, (doc) => {
      const page = doc.getPage(n - 1);
      shown = pageView(page).shown;
      all = pushText(page, own).size === own.length;
    });
    const after = all ? await wordsOf(dir, next, n) : null;
    if (!after) {
      apart();
      continue;
    }
    const letters = (l: Word[]) => [...l.map((w) => w.text).join("")].sort().join("");
    const others = (l: Word[]) =>
      l
        .filter((w) => !own.some((o) => w.y1 > o.y * shown.h && w.y0 < (o.y + o.h) * shown.h))
        .map((w) => `${w.text}|${Math.round(w.x0)}|${Math.round(w.y0)}`)
        .sort()
        .join(" ");
    if (letters(before.words) !== letters(after.words) || others(before.words) !== others(after.words)) {
      apart();
      continue;
    }
    path = next;
    for (const l of own) done.add(l);
  }
  return { path, done };
}
