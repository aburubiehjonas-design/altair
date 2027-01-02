import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { chacunSonTour } from "@/lib/files/chacun-son-tour";
import { withoutInvisible } from "@/lib/web/action-args";

/**
 * Lecture du texte d'un PDF déposé par un utilisateur, dans un processus séparé et borné (audit cyber du 20/12/2026, CX-08).
 *
 * pdf.js (bibliothèque unpdf) décompresse les flux d'un PDF sans aucune limite : un PDF de 760 Ko bien construit
 * (« bombe de décompression ») a fait monter le serveur à 3,6 Go de mémoire pendant 76 s, soit l'arrêt d'ALTAIR pour tout le
 * monde (conteneur de 2 Go). Le PDF est donc lu dans un petit processus Node à part : mémoire bornée par le noyau
 * (prlimit --as), temps processeur borné, arrêt forcé au bout de PDF_SANDBOX_TIMEOUT_MS, aucune variable d'environnement
 * (aucun secret), un seul à la fois par copie du serveur. Si le PDF dépasse, seul ce processus s'arrête : la page répond
 * « PDF illisible » comme pour un fichier abîmé.
 */

/**
 * Plafonds d'espace mémoire essayés, du plus serré au plus large. Node réserve à lui seul ~1,3 Go d'adresses (sans les
 * occuper) : le premier plafond qui lit un petit PDF témoin est retenu pour la vie du processus, et laisse quelques
 * centaines de Mo au PDF lui-même. Calibré une fois, parce que la réserve de Node varie d'une machine à l'autre.
 */
export const PDF_SANDBOX_MEMORY_STEPS = [1_600_000_000, 2_000_000_000, 2_400_000_000] as const;
export const PDF_SANDBOX_CPU_SECONDS = 30;
export const PDF_SANDBOX_TIMEOUT_MS = 40_000;
/** Pièce jointe XML (Factur-X) au plus : au-delà elle est ignorée. */
const MAX_ATTACHMENT_BYTES = 5_000_000;
/** Lectures en attente au plus, par restaurant et en tout : au-delà, refus immédiat plutôt qu'une file sans fin. */
export const PDF_SANDBOX_MAX_WAITING = 6;
const MAX_WAITING_ALL = 24;
/**
 * `turnMs` : un lot rend la place aux autres restaurants après ce temps de lecture, puis reprend à son tour (C13-163).
 * `lotMs` : temps de lecture d'un lot au plus, attente non comprise ; 120 bulletins ordinaires en prennent quelques secondes.
 */
const PACE = { turnMs: 3_000, lotMs: 120_000 };
/**
 * Réponses gardées pour un lot au plus, en caractères : 120 bulletins en prennent environ 20 millions. Sans ce plafond, un lot
 * de petits PDF fabriqués remplissait la mémoire du serveur (C13-185).
 */
const MAX_ANSWER = 60_000_000;

const PRLIMIT = ["/usr/bin/prlimit", "/bin/prlimit"].find((p) => existsSync(p)) ?? null;

export class PdfSandboxError extends Error {}

export type PdfTextItem = { str: string; x: number; y: number; hasEOL: boolean };
export type PdfSandboxRead = {
  numPages: number;
  /** Texte de tout le document (extractText, pages fusionnées). */
  merged?: string;
  /** Texte de chaque page (extractText, pages séparées). */
  pages?: string[];
  /** Éléments de texte positionnés, pour les maxPages premières pages. */
  items?: PdfTextItem[][];
  /** Pièces jointes .xml (Factur-X). */
  attachments?: { filename: string; content: Uint8Array }[];
};
export type PdfSandboxOptions = {
  merged?: boolean;
  pages?: boolean;
  items?: boolean;
  attachments?: boolean;
  maxPages?: number;
};

// Code du processus enfant : lit des PDF sur l'entrée standard (4 octets de longueur puis le fichier, l'un après l'autre),
// écrit une ligne JSON par PDF sur la sortie standard. Un PDF abîmé donne {"i":n,"err":1} ; un PDF qui dépasse les plafonds
// tue le processus, et le parent relance la suite dans un nouveau processus.
const CHILD = `
const opts = JSON.parse(process.argv[1]);
const start = Date.now();
const chunks = [];
for await (const c of process.stdin) chunks.push(c);
const all = Buffer.concat(chunks);
const { getDocumentProxy, extractText } = await import("unpdf");
async function readOne(bytes) {
  const pdf = await getDocumentProxy(bytes);
  const out = { numPages: pdf.numPages };
  if (opts.attachments) {
    out.attachments = [];
    const att = await pdf.getAttachments().catch(() => null);
    // La liste ne porte plus le contenu des pièces : il se demande à part, par son nom (unpdf 1.9).
    for (const [id, a] of att ?? []) {
      if (!a || !/\\.xml$/i.test(a.filename ?? "")) continue;
      const content = await pdf.getAttachmentContent(id).catch(() => null);
      if (!content || content.length > opts.maxAttachment) continue;
      out.attachments.push({ filename: a.filename, content: Buffer.from(content).toString("base64") });
    }
  }
  if (opts.items) {
    out.items = [];
    for (let p = 1; p <= Math.min(pdf.numPages, opts.maxPages); p++) {
      const c = await (await pdf.getPage(p)).getTextContent();
      out.items.push(c.items.map((i) => ({
        str: i.str ?? "", x: Math.round(i.transform?.[4] ?? 0), y: Math.round(i.transform?.[5] ?? 0), hasEOL: !!i.hasEOL,
      })));
    }
  }
  if (opts.merged) out.merged = String((await extractText(pdf, { mergePages: true })).text).replace(/\\s+/g, " ");
  if (opts.pages) {
    const t = (await extractText(pdf, { mergePages: false })).text;
    out.pages = Array.isArray(t) ? t.map(String) : [String(t)];
  }
  await pdf.loadingTask.destroy().catch(() => {});
  return out;
}
for (let off = 0, i = 0; off + 4 <= all.length; i++) {
  const n = all.readUInt32BE(off);
  const bytes = new Uint8Array(all.subarray(off + 4, off + 4 + n));
  off += 4 + n;
  let line;
  try { line = JSON.stringify({ i, ok: await readOne(bytes) }); } catch { line = JSON.stringify({ i, err: 1 }); }
  // Attendre que la réponse soit partie : \`process.exit\` coupait celle d'un gros PDF, déclaré illisible (C13-184).
  await new Promise((sent) => process.stdout.write(line + "\\n", sent));
  if (Date.now() - start >= opts.turnMs) break;
}
process.exit(0);
`;

// PDF témoin d'une ligne (Helvetica) : sert à choisir le plafond de mémoire.
const PROBE_PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
    "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n" +
    "4 0 obj<</Length 36>>stream\nBT /F1 12 Tf 10 50 Td (ALTAIR) Tj ET\nendstream endobj\n" +
    "5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
  "latin1",
);

/** Plafond retenu (calibré une fois, promesse partagée) : null = aucun plafond possible (prlimit absent ou refus partout). */
let memoryLimit: Promise<number | null> | null = null;

function limit(): Promise<number | null> {
  memoryLimit ??= (async () => {
    if (!PRLIMIT) return null;
    for (const as of PDF_SANDBOX_MEMORY_STEPS) {
      const [r] = await runBatch([new Uint8Array(PROBE_PDF)], { ...DEFAULTS, items: true, maxPages: 1 }, as, PACE);
      const ok = JSON.stringify(r ?? null).includes("ALTAIR");
      if (ok) return as;
    }
    // Serveur trop chargé pour lire le PDF témoin : nouvel essai à la lecture suivante, jamais sans plafond pour toujours.
    console.warn("[pdf] aucun plafond de mémoire n'a pu être posé pour cette lecture");
    memoryLimit = null;
    return null;
  })();
  return memoryLimit;
}

const DEFAULTS: Required<PdfSandboxOptions> = {
  merged: false,
  pages: false,
  items: false,
  attachments: false,
  maxPages: 20,
};

const tour = chacunSonTour({
  chacun: PDF_SANDBOX_MAX_WAITING,
  tous: MAX_WAITING_ALL,
  refus: () => new PdfSandboxError("Trop de PDF en cours de lecture : réessayez dans un instant."),
});

type Raw = {
  numPages?: unknown;
  merged?: unknown;
  pages?: unknown;
  items?: unknown;
  attachments?: { filename?: unknown; content?: unknown }[];
};

/**
 * Un processus enfant pour une suite de PDF. Rend un résultat par PDF lu (null = illisible) ; s'arrête au premier PDF
 * qui fait tomber le processus (plafond de mémoire ou de temps) et rend alors les résultats obtenus jusque-là.
 */
function runChild(
  files: readonly Uint8Array[],
  opts: Required<PdfSandboxOptions>,
  as: number | null,
  turnMs: number,
  room: number,
): Promise<{ results: (Raw | null)[]; crashed: boolean; size: number }> {
  const node = process.execPath;
  // --disable-wasm-trap-handler : pdf.js charge du WebAssembly, qui sinon réserve des Go d'adresses et bute sur le plafond.
  const nodeArgs = [
    "--disable-wasm-trap-handler",
    "--max-old-space-size=256",
    "--input-type=module",
    "-e",
    CHILD,
    JSON.stringify({ ...opts, maxAttachment: MAX_ATTACHMENT_BYTES, turnMs }),
  ];
  const cpu = PDF_SANDBOX_CPU_SECONDS + files.length;
  const [cmd, args] =
    PRLIMIT && as ? [PRLIMIT, [`--as=${as}`, `--cpu=${cpu}`, "--", node, ...nodeArgs]] : [node, nodeArgs];
  return new Promise((resolve) => {
    // cwd du serveur : là où node_modules/unpdf est installé (/app dans l'image). Aucune variable héritée (pas de secret).
    const child = spawn(cmd, args, {
      cwd: process.cwd(),
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin", NODE_ENV: "production" },
      stdio: ["pipe", "pipe", "ignore"],
    });
    const results: (Raw | null)[] = [];
    // Morceaux de la réponse en cours : assemblés une seule fois, à sa fin.
    let parts: string[] = [];
    let size = 0;
    const timer = setTimeout(() => child.kill("SIGKILL"), PDF_SANDBOX_TIMEOUT_MS + files.length * 1_000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (c: string) => {
      size += c.length;
      if (size > room) return void child.kill("SIGKILL");
      let from = 0;
      for (let nl = c.indexOf("\n"); nl >= 0; nl = c.indexOf("\n", from)) {
        const line = parts.join("") + c.slice(from, nl);
        parts = [];
        from = nl + 1;
        try {
          const j = JSON.parse(line) as { ok?: Raw };
          results.push(j.ok ?? null);
        } catch {
          results.push(null);
        }
      }
      parts.push(c.slice(from));
    });
    const done = (crashed: boolean) => {
      clearTimeout(timer);
      resolve({ results, crashed: crashed || !results.length, size });
    };
    child.on("error", () => done(true));
    child.on("close", (code) => done(code !== 0));
    child.stdin.on("error", () => {});
    for (const f of files) {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(f.byteLength);
      child.stdin.write(len);
      child.stdin.write(Buffer.from(f.buffer, f.byteOffset, f.byteLength));
    }
    child.stdin.end();
  });
}

/**
 * Tous les PDF, en relançant un processus neuf après celui qui a fait tomber le précédent (marqué illisible). Un lot long
 * passe en plusieurs fois, chaque restaurant à son tour, et s'arrête à `lotMs` : la suite est rendue illisible.
 */
async function runBatch(
  files: readonly Uint8Array[],
  opts: Required<PdfSandboxOptions>,
  as: number | null,
  { turnMs, lotMs, room }: typeof PACE & { room?: number },
): Promise<(Raw | null)[]> {
  const out: (Raw | null)[] = [];
  let spent = 0;
  let left = room ?? MAX_ANSWER;
  while (out.length < files.length && spent < lotMs && left > 0) {
    const { results, crashed, size } = await tour(
      async () => {
        const start = Date.now();
        try {
          return await runChild(files.slice(out.length), opts, as, turnMs, left);
        } finally {
          spent += Date.now() - start;
        }
      },
      { suite: out.length > 0 },
    );
    left -= size;
    out.push(...results);
    if (crashed && out.length < files.length) out.push(null);
  }
  if (out.length < files.length) console.warn(`[pdf] lot trop long : ${files.length - out.length} PDF non lus`);
  return files.map((_, i) => out[i] ?? null);
}

function shape(j: Raw, opts: Required<PdfSandboxOptions>): PdfSandboxRead {
  return {
    numPages: typeof j.numPages === "number" ? j.numPages : 0,
    ...(opts.merged ? { merged: withoutInvisible(String(j.merged ?? "")) } : {}),
    ...(opts.pages ? { pages: Array.isArray(j.pages) ? j.pages.map((t) => withoutInvisible(String(t))) : [] } : {}),
    ...(opts.items ? { items: Array.isArray(j.items) ? (j.items as PdfTextItem[][]) : [] } : {}),
    ...(opts.attachments
      ? {
          attachments: (Array.isArray(j.attachments) ? j.attachments : []).map((a) => ({
            filename: String(a.filename ?? ""),
            content: new Uint8Array(Buffer.from(String(a.content ?? ""), "base64")),
          })),
        }
      : {}),
  };
}

const fullOptions = (o: PdfSandboxOptions): Required<PdfSandboxOptions> => ({
  merged: !!o.merged,
  pages: !!o.pages,
  items: !!o.items,
  attachments: !!o.attachments,
  maxPages: Math.max(1, Math.min(o.maxPages ?? 20, 200)),
});

/**
 * Lit plusieurs PDF dans des processus bornés (un seul processus pour tous tant qu'aucun ne le fait tomber).
 * null pour chaque PDF illisible, trop lourd ou trop long à lire. Ne lève que si le serveur est saturé de lectures.
 */
export async function readPdfsSandboxed(
  files: readonly Uint8Array[],
  options: PdfSandboxOptions = {},
  pace: Partial<typeof PACE & { room: number }> = {},
): Promise<(PdfSandboxRead | null)[]> {
  if (!files.length) return [];
  const as = await limit();
  const opts = fullOptions(options);
  return (await runBatch(files, opts, as, { ...PACE, ...pace })).map((r) => (r ? shape(r, opts) : null));
}

/** Lit un PDF dans le processus borné. Lève PdfSandboxError si le PDF est illisible, trop lourd ou trop long à lire. */
export async function readPdfSandboxed(bytes: Uint8Array, options: PdfSandboxOptions = {}): Promise<PdfSandboxRead> {
  const [r] = await readPdfsSandboxed([bytes], options);
  if (!r) throw new PdfSandboxError("PDF illisible ou trop lourd à lire.");
  return r;
}

/** Texte d'une liste d'éléments : une ligne par élément marqué fin de ligne, une ligne vide entre deux pages. */
export const itemsText = (pages: readonly PdfTextItem[][]): string =>
  // Un mot coupable en fin de ligne porte un trait invisible : « Viande ha·chée » n'était pas reconnue (C13-239).
  withoutInvisible(pages.map((items) => items.map((it) => it.str + (it.hasEOL ? "\n" : " ")).join("") + "\n").join(""));
