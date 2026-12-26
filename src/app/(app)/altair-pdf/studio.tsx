"use client";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type DragEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  BookOpen,
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  BadgeCheck,
  Calculator,
  ChevronDown,
  ChevronLeft,
  CircleCheck,
  CircleX,
  Combine,
  Copy,
  Crop,
  Download,
  Eraser,
  ExternalLink,
  EyeOff,
  FileImage,
  FileMinus,
  FileOutput,
  FilePlus,
  FileStack,
  Presentation,
  FileText,
  FileType,
  FolderInput,
  GitCompare,
  Image as ImageIcon,
  Images,
  KeyRound,
  Layers,
  LayoutGrid,
  ListOrdered,
  LoaderCircle,
  Lock,
  LockOpen,
  Minimize2,
  Paperclip,
  Pencil,
  RotateCw,
  ScanText,
  Scissors,
  Search,
  ShieldCheck,
  ShieldQuestion,
  Stamp,
  Star,
  Table,
  TextSearch,
  Trash2,
  TriangleAlert,
  Upload,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";
import { useChanged } from "@/lib/react/use-changed";
import { GESTE_COUPURE, envoiSansCoupure } from "@/lib/web/coupure-reseau";
import { pluriel } from "@/lib/format/pluriel";
import { useClientValue } from "@/lib/react/use-client-value";
import { askConfirm } from "@/components/ui/confirm-dialog";
import { Alert, Badge, Button, Card, Input, Label, Select, buttonClass } from "@/components/ui/primitives";
import { optionShown, searchTools, type OptionSpec, type ToolCategory, type ToolDef } from "@/lib/pdf-engine/catalog";
import type { PdfToolResult } from "@/lib/pdf-engine/run";
import type { RecentResult } from "@/lib/pdf-engine/results";
import type { CheckStatus, QcCheck } from "@/lib/pdf-engine/qc";
import { outOfDate, signatureVerdict, type SignatureCheck } from "@/lib/pdf-engine/signature-verdict";
import type { FinanceReport } from "@/lib/pdf-engine/finance-check";
import type { PdfInspection } from "@/lib/pdf-engine/inspect";
import { frBytes } from "@/lib/pdf-engine/limits";
import {
  eraseMyPdfFilesAction,
  previewPdfPagesAction,
  previewPdfPhotoAction,
  renderPdfPageAction,
  checkTextEditAction,
  previewTextEditsAction,
  cancelPdfJobAction,
  runPdfToolAction,
  saveToFilesAction,
} from "./actions";
import { PdfEditor } from "./editor";
import { editLabel } from "./editor-commun";
import { packImages, type EditorImage } from "./editor-items";
import { useHistory } from "./history";
import { useLeaving, type AtRisk } from "./leaving";
import { chosenPages, togglePage } from "./page-choice";
import { STOPPED, sendFile } from "./sending";
import { wrongFile } from "./wrong-file";
import { PdfReader } from "./reader";
import type { Edit } from "@/lib/pdf-engine/annotate";

const ICONS: Record<string, LucideIcon> = {
  BookOpen,
  ArrowLeftRight,
  BadgeCheck,
  Calculator,
  Combine,
  Crop,
  Eraser,
  EyeOff,
  FileImage,
  FileMinus,
  FileOutput,
  FilePlus,
  FileStack,
  Presentation,
  FileText,
  FileType,
  GitCompare,
  Image: ImageIcon,
  Images,
  KeyRound,
  Layers,
  LayoutGrid,
  ListOrdered,
  Lock,
  LockOpen,
  Minimize2,
  Paperclip,
  Pencil,
  RotateCw,
  ScanText,
  Scissors,
  ShieldCheck,
  ShieldQuestion,
  Stamp,
  Table,
  TextSearch,
  Wrench,
};
const Icon = ({ name, className = "h-5 w-5" }: { name: string; className?: string }) => {
  const C = ICONS[name] ?? FileText;
  return <C className={className} aria-hidden />;
};

/** Montant décimal du moteur (« 160.30 ») affiché à la française (« 160,30 € »), sans passer par un flottant. */
const fr = (v: string | null | undefined) => (v ? `${v.replace(".", ",")} €` : "Donnée manquante");

/** Au-delà, les pages ne s'affichent qu'à la demande : l'envoi d'un gros scan prend du temps. */
const AUTO_BYTES = 20 * 1024 * 1024;

const FAV_KEY = "altair-pdf-favoris";
const RECENT_KEY = "altair-pdf-recents";
const listeners = new Set<() => void>();
const cache = new Map<string, { raw: string | null; list: string[] }>();
const EMPTY: string[] = [];
/** Liste locale (favoris, récents) lue dans le navigateur ; même tableau tant que rien ne change. */
const readList = (k: string): string[] => {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(k);
  } catch {
    return EMPTY;
  }
  const hit = cache.get(k);
  if (hit && hit.raw === raw) return hit.list;
  let list: string[] = EMPTY;
  try {
    const v = JSON.parse(raw ?? "[]");
    if (Array.isArray(v)) list = v.filter((x) => typeof x === "string").slice(0, 12);
  } catch {
    list = EMPTY;
  }
  cache.set(k, { raw, list });
  return list;
};
const writeList = (k: string, list: string[]) => {
  try {
    localStorage.setItem(k, JSON.stringify(list));
  } catch {
    /* stockage plein ou refusé : la liste reste en l'état */
  }
  listeners.forEach((l) => l());
};
const subscribeLists = (l: () => void) => {
  listeners.add(l);
  window.addEventListener("storage", l);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", l);
  };
};
const useLocalList = (k: string) =>
  useSyncExternalStore(
    subscribeLists,
    () => readList(k),
    () => EMPTY,
  );

type Picked = { id: string; file: File; uploadId: string | null };

const STATUS_ICON: Record<CheckStatus, ReactNode> = {
  ok: <CircleCheck className="h-4 w-4 text-success" aria-label="Contrôle réussi" />,
  attention: <TriangleAlert className="h-4 w-4 text-warning" aria-label="À vérifier" />,
  echec: <CircleX className="h-4 w-4 text-danger" aria-label="Échec" />,
};

export function Studio(props: {
  tools: ToolDef[];
  categories: { code: ToolCategory; label: string; icon: string }[];
  initialTool: string | null;
  maxFileBytes: number;
  maxFiles: number;
  canSave: boolean;
  establishments: { id: string; name: string }[];
  defaultEstablishment: string | null;
  kinds: { code: string; label: string }[];
  recent: RecentResult[];
  history: HistoryLine[];
}) {
  const router = useRouter();
  const [openFamilies, setOpenFamilies] = useState<ToolCategory[]>([]);
  const [toolId, setToolId] = useState<string | null>(props.initialTool);
  const [q, setQ] = useState("");
  const favs = useLocalList(FAV_KEY);
  const recents = useLocalList(RECENT_KEY);
  const search = useRef<HTMLInputElement>(null);
  const riskRef = useRef<AtRisk | null>(null);
  const toList = useCallback(() => {
    setToolId(null);
    // Les fichiers qui viennent d'être produits apparaissent dans « Vos derniers fichiers ».
    router.refresh();
  }, [router]);
  const { leave, entered } = useLeaving({
    riskRef,
    known: (id) => props.tools.some((t) => t.id === id),
    toolId,
    setToolId,
    toList,
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest?.("input, textarea, select");
      if (e.key === "/" && !typing) {
        if (riskRef.current?.files) return;
        e.preventDefault();
        leave();
        setTimeout(() => search.current?.focus(), 0);
      }
      // Un fichier est ouvert : Échap ne ferme plus l'outil, elle emportait tout le travail en cours.
      if (e.key === "Escape" && !typing && !riskRef.current?.files) leave();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [leave]);

  // Un PDF lâché à côté du cadre était ouvert par le navigateur à la place d'ALTAIR.
  useEffect(() => {
    const keep = (e: globalThis.DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files") || e.defaultPrevented) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "none";
    };
    window.addEventListener("dragover", keep);
    window.addEventListener("drop", keep);
    return () => {
      window.removeEventListener("dragover", keep);
      window.removeEventListener("drop", keep);
    };
  }, []);

  const toggleFav = (id: string) => {
    const next = favs.includes(id) ? favs.filter((f) => f !== id) : [id, ...favs].slice(0, 12);
    writeList(FAV_KEY, next);
  };
  const open = (id: string) => {
    const next = [id, ...recents.filter((r) => r !== id)].slice(0, 6);
    writeList(RECENT_KEY, next);
    setToolId(id);
    entered(id);
    window.scrollTo({ top: 0 });
  };

  const tool = props.tools.find((t) => t.id === toolId) ?? null;
  if (tool)
    return (
      <ToolPanel
        key={tool.id}
        tool={tool}
        onBack={leave}
        riskRef={riskRef}
        maxFileBytes={props.maxFileBytes}
        canSave={props.canSave}
        establishments={props.establishments}
        defaultEstablishment={props.defaultEstablishment}
        kinds={props.kinds}
        fav={favs.includes(tool.id)}
        onFav={() => toggleFav(tool.id)}
      />
    );

  const query = q.trim();
  const found = query ? searchTools(q) : props.tools;
  const byId = (id: string) => props.tools.find((t) => t.id === id);
  const favTools = favs.map(byId).filter((t): t is ToolDef => !!t);
  const recentTools = recents.map(byId).filter((t): t is ToolDef => !!t && !favs.includes(t.id));
  const essentials = ESSENTIALS.map((e) => ({ ...e, tool: e.tool ? byId(e.tool) : undefined }));

  const card = (t: ToolDef, cls = "") => (
    <li key={t.id} className={`relative ${cls}`}>
      <button
        type="button"
        onClick={() => open(t.id)}
        data-pdf-tool={t.id}
        className="flex h-full min-h-14 w-full items-center gap-3 rounded-card border border-border bg-surface py-2.5 pl-3 pr-12 text-left transition hover:border-border-strong hover:bg-surface-2"
      >
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-btn bg-accent-soft text-accent">
          <Icon name={t.icon} />
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-semibold leading-tight">{t.label}</span>
          <span className="block truncate text-xs text-muted">{t.hint}</span>
        </span>
      </button>
      <button
        type="button"
        onClick={() => toggleFav(t.id)}
        aria-pressed={favs.includes(t.id)}
        aria-label={favs.includes(t.id) ? `Retirer « ${t.label} » des favoris` : `Ajouter « ${t.label} » aux favoris`}
        className="absolute right-1 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full text-muted hover:text-warning lg:h-8 lg:w-8"
      >
        <Star className={`h-4 w-4 ${favs.includes(t.id) ? "fill-warning text-warning" : ""}`} aria-hidden />
      </button>
    </li>
  );
  const chip = (t: ToolDef) => (
    <button
      key={t.id}
      type="button"
      onClick={() => open(t.id)}
      className="inline-flex h-11 items-center gap-1.5 rounded-btn border border-border bg-surface px-3 hover:bg-surface-2 lg:h-8"
    >
      <Icon name={t.icon} className="h-4 w-4 text-accent" />
      {t.label}
    </button>
  );

  return (
    <div data-pdf-studio className="space-y-8">
      {/* Les outils de base d'abord, en grand (maquette validée par Jonas le 20/12). */}
      <section aria-label="Outils de base">
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-5" data-pdf-essentials>
          {essentials.map((e) => (
            <li key={e.label} className="last:odd:col-span-2 md:last:odd:col-span-1">
              <button
                type="button"
                onClick={() => {
                  if (e.tool) open(e.tool.id);
                  else {
                    const family = e.family!;
                    setOpenFamilies((c) => [...new Set([...c, family])]);
                    setTimeout(
                      () => document.getElementById(`famille-${family}`)?.scrollIntoView({ behavior: "smooth" }),
                      0,
                    );
                  }
                }}
                className="flex h-full w-full flex-col items-start gap-2 rounded-card border border-border bg-surface p-4 text-left shadow-xs transition hover:border-border-strong hover:bg-surface-2 sm:gap-3 sm:p-5"
              >
                <span className="grid h-12 w-12 place-items-center rounded-btn bg-accent text-white">
                  <Icon name={e.icon} className="h-6 w-6" />
                </span>
                <span className="text-base font-semibold">{e.label}</span>
                <span className="text-sm text-muted">{e.hint}</span>
              </button>
            </li>
          ))}
        </ul>
        {(favTools.length > 0 || recentTools.length > 0) && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            {favTools.length > 0 && (
              <>
                <Star className="h-4 w-4 fill-warning text-warning" aria-hidden />
                <span className="text-muted">Favoris</span>
                {favTools.map(chip)}
              </>
            )}
            {recentTools.length > 0 && (
              <>
                <span className="ml-1 text-muted">Récents</span>
                {recentTools.map(chip)}
              </>
            )}
          </div>
        )}
      </section>

      <RecentFiles recent={props.recent} tools={props.tools} />

      <section aria-label="Tous les outils">
        <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <h2 className="text-lg font-semibold">
            Tous les outils <span className="num text-muted">· {props.tools.length}</span>
          </h2>
          <div className="relative lg:w-80">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <Input
              ref={search}
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Chercher un outil"
              title="Raccourci clavier : touche /"
              aria-label="Chercher un outil"
              className="pl-9"
              data-pdf-search
            />
          </div>
        </div>
        {query ? (
          found.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted">Aucun outil ne correspond.</p>
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4" data-pdf-tools>
              {found.map((t) => card(t))}
            </ul>
          )
        ) : (
          // Colonnes qui se remplissent de haut en bas, familles à la suite : aucune case vide au milieu (Jonas, 20/12).
          <div className="gap-3 sm:columns-2 xl:columns-4" data-pdf-tools>
            {props.categories.map((c, i) => {
              const list = props.tools.filter((t) => t.category === c.code);
              if (!list.length) return null;
              return (
                <div key={c.code} id={`famille-${c.code}`} className="scroll-mt-24" data-pdf-category={c.code}>
                  <h3
                    className={`mb-2 hidden break-after-avoid text-xs font-semibold uppercase tracking-wide text-muted sm:block ${i ? "mt-5" : ""}`}
                  >
                    {c.label}
                  </h3>
                  {/* Téléphone : une ligne par famille, ouverte au toucher ; la liste entière faisait quatre écrans. */}
                  <button
                    type="button"
                    aria-expanded={openFamilies.includes(c.code)}
                    onClick={() =>
                      setOpenFamilies((cur) =>
                        cur.includes(c.code) ? cur.filter((x) => x !== c.code) : [...cur, c.code],
                      )
                    }
                    className="mb-2 flex min-h-14 w-full items-center gap-3 rounded-card border border-border bg-surface px-3 text-left sm:hidden"
                  >
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-btn bg-accent-soft text-accent">
                      <Icon name={c.icon} />
                    </span>
                    <span className="flex-1 text-sm font-semibold">{c.label}</span>
                    <span className="num text-sm text-muted">{list.length}</span>
                    <ChevronDown
                      className={`h-4 w-4 text-muted transition ${openFamilies.includes(c.code) ? "rotate-180" : ""}`}
                      aria-hidden
                    />
                  </button>
                  <ul className={openFamilies.includes(c.code) ? "" : "max-sm:hidden"}>
                    {list.map((t) => card(t, "mb-2 break-inside-avoid"))}
                  </ul>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <div className="space-y-2">
        <p className="text-xs text-muted">
          Traitement sur le serveur ALTAIR, sans service extérieur. Chaque fichier produit est contrôlé avant
          d&apos;être proposé ; il est effacé au bout de 30 minutes (vérifié toutes les 5 minutes). Fichiers de{" "}
          {frBytes(props.maxFileBytes)} au plus, {props.maxFiles} à la fois.
        </p>
        <EraseNow onErased={() => router.refresh()} />
      </div>
      <History lines={props.history} tools={props.tools} />
    </div>
  );
}

type HistoryLine = { at: string; tool: string; verdict: string | null; produced: number };

const minutesLeft = (until: number, now: number) => Math.max(1, Math.ceil((until - now) / 60_000));

/** Fichiers produits encore sur le serveur : à retélécharger si l'écran a été quitté trop vite. */
function RecentFiles({ recent, tools }: { recent: RecentResult[]; tools: ToolDef[] }) {
  // Heure lue après l'affichage seulement : le serveur et le navigateur n'ont pas la même horloge.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, []);
  const live = recent.filter((r) => now === null || r.until > now);
  if (!live.length) return null;
  return (
    <section aria-label="Vos derniers fichiers" data-pdf-recent>
      <h2 className="mb-3 text-lg font-semibold">Vos derniers fichiers</h2>
      <ul className="divide-y divide-border rounded-card border border-border bg-surface">
        {live.slice(0, 6).map((r) => {
          // Une archive est toujours le dernier fichier : elle contient les autres.
          const i = r.files.length - 1;
          const f = r.files[i];
          if (!f) return null;
          return (
            <li key={r.token} className="flex items-center gap-3 py-2 pl-3 pr-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{f.name}</span>
                <span className="block text-xs text-muted">
                  {tools.find((t) => t.id === r.tool)?.label ?? "Document"} · {frBytes(f.size)}
                  {now !== null && ` · encore ${minutesLeft(r.until, now)} min`}
                </span>
              </span>
              <a
                href={`/altair-pdf/resultat?t=${r.token}&i=${i}`}
                aria-label={`Télécharger ${f.name}`}
                className={buttonClass("secondary", "sm")}
              >
                <Download className="h-4 w-4" aria-hidden /> <span className="max-sm:hidden">Télécharger</span>
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const HISTORY_VERDICT: Record<string, string> = { ok: "réussi", attention: "à vérifier", echec: "refusé au contrôle" };

/** Derniers traitements, lus dans le journal (sans nom de fichier : il n'y est jamais écrit). */
function History({ lines, tools }: { lines: HistoryLine[]; tools: ToolDef[] }) {
  if (!lines.length) return null;
  return (
    <details className="rounded-card border border-border bg-surface" data-pdf-history>
      <summary className="flex min-h-12 cursor-pointer items-center px-4 text-sm font-semibold">
        Vos derniers traitements
      </summary>
      <ul className="divide-y divide-border border-t border-border text-sm">
        {lines.map((l, i) => (
          <li key={i} className="flex flex-wrap items-baseline gap-x-3 px-4 py-2">
            <span className="flex-1 font-medium">{tools.find((t) => t.id === l.tool)?.label ?? l.tool}</span>
            <span className="text-muted">
              {pluriel(l.produced, "fichier")}
              {l.verdict ? `, ${HISTORY_VERDICT[l.verdict] ?? l.verdict}` : ""}
            </span>
            <span className="num text-xs text-muted">{l.at}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Outils de base affichés en grand, dans l'ordre de Jonas : un outil, ou une famille entière (Convertir). */
const ESSENTIALS: { label: string; hint: string; icon: string; tool?: string; family?: ToolCategory }[] = [
  { label: "Modifier", hint: "Corriger le texte, écrire, signer", icon: "Pencil", tool: "modifier" },
  { label: "Fusionner", hint: "Plusieurs PDF en un seul", icon: "Combine", tool: "fusionner" },
  { label: "Diviser", hint: "Un PDF en plusieurs", icon: "Scissors", tool: "diviser" },
  { label: "Compresser", hint: "Plus léger, même lecture", icon: "Minimize2", tool: "compresser" },
  { label: "Convertir", hint: "Word, Excel, PowerPoint, images ⇄ PDF", icon: "ArrowLeftRight", family: "convertir" },
];

const OFFICE_ACCEPT = ".docx,.docm,.doc,.odt,.rtf,.txt,.md,.html,.htm,.xlsx,.xlsm,.xls,.ods,.csv,.pptx,.pptm,.ppt,.odp";
// Pas de HEIC dans la liste d'un iPhone : sans lui, il donne tout seul un JPEG. Ailleurs, le serveur le convertit.
const HEIC = ",.heic,.heif";
const onIphone = () => /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 0;
const acceptOf = (t: ToolDef) =>
  t.accepts === "office"
    ? OFFICE_ACCEPT
    : t.accepts === "pdf"
      ? "application/pdf,.pdf"
      : t.accepts === "image"
        ? "image/jpeg,image/png,image/webp,image/gif,image/avif,image/bmp,image/tiff,.jpg,.jpeg,.png,.webp,.gif,.avif,.bmp,.tif,.tiff"
        : "application/pdf,.pdf,image/jpeg,image/png,image/webp,image/gif,image/avif,image/bmp,image/tiff,.tif,.tiff";

/** Photo HEIC d'un iPhone, convertie en JPEG par l'appareil lui-même (Safari sait la lire) ; sinon laissée telle quelle. */
async function readablePhoto(f: File): Promise<File> {
  if (!/^image\/hei[cf]$/i.test(f.type) && !/\.hei[cf]$/i.test(f.name)) return f;
  const { photoFile, shrinkPhoto } = await import("@/lib/web/shrink-photo");
  const jpeg = await shrinkPhoto(f, { maxSide: 4096, quality: 0.92 });
  return jpeg === f ? f : photoFile(jpeg, f.name.replace(/\.[^.]*$/, ".jpg"), f.lastModified);
}

function defaults(tool: ToolDef): Record<string, string> {
  const o: Record<string, string> = {};
  for (const s of tool.options) {
    if (s.type === "select") o[s.key] = s.default;
    else if (s.type === "number") o[s.key] = String(s.default);
    else if (s.type === "checkbox") o[s.key] = s.default ? "1" : "0";
    else if (s.type === "text") o[s.key] = s.default ?? "";
    else o[s.key] = "";
  }
  return o;
}

function ToolPanel({
  tool,
  onBack,
  riskRef,
  maxFileBytes,
  canSave,
  establishments,
  defaultEstablishment,
  kinds,
  fav,
  onFav,
}: {
  tool: ToolDef;
  onBack: () => void;
  /** Ce que quitter l'outil ferait perdre, tenu à jour pour l'écran qui l'entoure. */
  riskRef: RefObject<AtRisk | null>;
  maxFileBytes: number;
  canSave: boolean;
  establishments: { id: string; name: string }[];
  defaultEstablishment: string | null;
  kinds: { code: string; label: string }[];
  fav: boolean;
  onFav: () => void;
}) {
  const [files, setFiles] = useState<Picked[]>([]);
  const [opts, setOpts] = useState<Record<string, string>>(() => defaults(tool));
  const [needPassword, setNeedPassword] = useState(false);
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PdfToolResult | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [over, setOver] = useState(false);
  const [order, setOrder] = useState<number[] | null>(null);
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [pageCount, setPageCount] = useState(0);
  const history = useHistory<Edit[]>([]);
  const { value: edits, set: setEdits, reset: resetEdits } = history;
  const [images, setImages] = useState<EditorImage[]>([]);
  const startOver = () => {
    resetEdits([]);
    for (const m of images) URL.revokeObjectURL(m.url);
    setImages([]);
  };
  const input = useRef<HTMLInputElement>(null);
  const heic = !useClientValue(onIphone, true);
  const resultBox = useRef<HTMLDivElement>(null);
  // Le résultat s'affiche au-dessus du bouton : sur un téléphone, il était hors de l'écran.
  useEffect(() => {
    if (result) resultBox.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [result]);
  const busy = step !== null;
  /** Dernier état enregistré : s'il n'a pas changé depuis, quitter ne perd rien. */
  const [saved, setSaved] = useState<{ edits: Edit[]; order: number[] | null } | null>(null);
  const moved = !!order && (order.length !== pageCount || order.some((p, i) => p !== i + 1));
  /** Texte en cours de frappe dans l'éditeur : il compte déjà comme un ajout. */
  const [writing, setWriting] = useState(false);
  const lost =
    writing || (edits.length && edits !== saved?.edits)
      ? "Vos ajouts sur ce PDF seront perdus."
      : tool.pageOrder && moved && order !== saved?.order
        ? "Le nouvel ordre des pages sera perdu."
        : null;
  useEffect(() => {
    riskRef.current = { files: files.length > 0, lost };
    return () => {
      riskRef.current = null;
    };
  }, [riskRef, files.length, lost]);

  /** Tout ce qui décide du résultat : s'il change après coup, le fichier proposé n'est plus le bon. */
  const asked = JSON.stringify([files.map((f) => f.id), opts, tool.pageOrder ? order : null, edits]);
  const [made, setMade] = useState<string | null>(null);
  const outdated = !!result && made !== null && made !== asked;

  const addFiles = async (list: FileList | File[]) => {
    // Ajouté pendant un envoi, un fichier disparaissait de la liste.
    if (busy) return;
    const arr: File[] = [];
    for (const f of [...list]) arr.push(tool.accepts === "pdf" ? f : await readablePhoto(f));
    const room = tool.maxFiles - files.length;
    const wrong = arr.map((f) => wrongFile(f.name, tool)).find((m) => m !== null);
    const fit = arr.filter((f) => wrongFile(f.name, tool) === null);
    const tooBig = fit.filter((f) => f.size > maxFileBytes);
    setError(
      wrong
        ? wrong
        : tooBig.length
          ? `${tooBig.map((f) => f.name).join(", ")} : ${frBytes(maxFileBytes)} au plus.`
          : fit.length > room
            ? `${pluriel(tool.maxFiles, "fichier")} au plus pour cet outil.`
            : null,
    );
    const ok = fit.filter((f) => f.size <= maxFileBytes).slice(0, Math.max(0, room));
    // Rien de gardé : le travail en cours sur les fichiers déjà là n'a pas à être effacé.
    if (!ok.length) return;
    setFiles((cur) => [
      ...cur,
      ...ok.map((file) => ({ id: `${file.name}-${file.size}-${Math.random()}`, file, uploadId: null })),
    ]);
    setResult(null);
    setOrder(null);
    setThumbs([]);
    startOver();
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (e.dataTransfer.files.length) void addFiles(e.dataTransfer.files);
  };

  const stop = useRef(false);
  /** Envoie chaque fichier en morceaux (une seule fois : il est gardé pour relancer). Progression réelle. */
  const upload = useCallback(
    async (again = false): Promise<string[] | null> => {
      const ids: string[] = [];
      const todo = files.filter((f) => again || !f.uploadId);
      const total = todo.reduce((s, f) => s + f.file.size, 0) || 1;
      let sent = 0;
      const next = [...files];
      stop.current = false;
      const failed = (message: string) => {
        // Les fichiers déjà arrivés ne sont pas renvoyés au prochain essai.
        setFiles(next);
        setError(message);
        return null;
      };
      for (const [n, p] of next.entries()) {
        if (p.uploadId && !again) {
          ids.push(p.uploadId);
          continue;
        }
        const got = await sendFile(
          p.file,
          (bytes) => {
            sent += bytes;
            setStep(`Envoi ${Math.round((sent / total) * 100)} %`);
          },
          { stopped: () => stop.current, onWait: () => setStep("Envoi : réseau coupé, nouvel essai…") },
        ).catch(() => ({ error: stop.current ? STOPPED : UPLOAD_CUT }));
        if ("error" in got) return failed(got.error === STOPPED ? STOPPED : `${p.file.name} : ${got.error}`);
        next[n] = { ...p, uploadId: got.uploadId };
        ids.push(got.uploadId);
      }
      setFiles(next);
      return ids;
    },
    [files],
  );

  // Un envoi est effacé du serveur après une heure : le navigateur a encore le fichier, il le renvoie sans rien demander
  // (sinon les ajouts en cours seraient perdus). Un seul renvoi à la fois.
  const resending = useRef<Promise<string[] | null> | null>(null);
  const resend = useCallback(
    () => (resending.current ??= upload(true).finally(() => (resending.current = null))),
    [upload],
  );

  /** `quiet` : ouverture automatique ; seul un mot de passe manquant est dit, les numéros peuvent toujours être écrits. */
  const loadThumbs = async (quiet = false) => {
    setError(null);
    setStep("Envoi…");
    try {
      const ids = await upload();
      if (!ids) return;
      setStep("Miniatures…");
      const r = await previewPdfPagesAction({ uploadId: ids[0]!, password: opts.password });
      if (!r.ok) {
        if (r.reason === "mot_de_passe") setNeedPassword(true);
        if (!quiet || r.reason === "mot_de_passe") setError(r.message);
        return;
      }
      setThumbs(r.preview.thumbs);
      setPageCount(r.preview.pages);
      setOrder(Array.from({ length: r.preview.pages }, (_, i) => i + 1));
    } catch {
      setError("L'envoi a été interrompu : vérifiez votre connexion et réessayez.");
    } finally {
      setStep(null);
    }
  };

  const firstUpload = files[0]?.uploadId ?? null;
  const askPage = useCallback(
    async (page: number, reading: boolean) => {
      if (!firstUpload) return "Rechargez le fichier.";
      const ask = (uploadId: string) =>
        renderPdfPageAction({ uploadId, page, password: opts.password, ...(reading ? { reading } : {}) });
      try {
        let r = await ask(firstUpload);
        const ids = expired(r) ? await resend() : null;
        if (ids) {
          setStep(null);
          r = await ask(ids[0]!);
        }
        return r.ok ? r.render : r.message;
      } catch {
        return "La page n'a pas pu être chargée : vérifiez votre connexion.";
      }
    },
    [firstUpload, opts.password, resend],
  );
  const loadPage = useCallback((page: number) => askPage(page, false), [askPage]);
  const readPage = useCallback((page: number) => askPage(page, true), [askPage]);
  const checkFont = useCallback(
    async (line: { font: string; text: string }, text: string) => {
      if (!firstUpload) return "Rechargez le fichier.";
      try {
        const r = await checkTextEditAction({
          uploadId: firstUpload,
          password: opts.password,
          font: line.font,
          original: line.text,
          text,
        });
        return r.ok ? r.verdict : r.message;
      } catch {
        return "Police non vérifiée : vérifiez votre connexion.";
      }
    },
    [firstUpload, opts.password],
  );
  const previewEdits = useCallback(
    async (page: number, list: Edit[]) => {
      if (!firstUpload) return { error: "Rechargez le fichier." };
      const packed = packImages(list, images);
      try {
        const r = await previewTextEditsAction({
          uploadId: firstUpload,
          password: opts.password,
          page,
          modifs: JSON.stringify(packed.edits),
          imageIds: packed.images.map((m) => m.uploadId),
        });
        return r.ok ? { image: r.image } : { error: r.message };
      } catch {
        return { error: "Aperçu interrompu : vérifiez votre connexion." };
      }
    },
    [firstUpload, opts.password, images],
  );
  const addImage = async (picked: File) => {
    const file = await readablePhoto(picked);
    const max = tool.extraImages ?? 0;
    if (images.length >= max) return `${pluriel(max, "image")} au plus par document.`;
    if (file.size > maxFileBytes) return `${file.name} : ${frBytes(maxFileBytes)} au plus.`;
    let read = await readImage(file);
    const sent = await sendFile(file).catch(() => ({ error: "envoi interrompu, vérifiez votre connexion." }));
    if ("error" in sent) {
      if (read) URL.revokeObjectURL(read.url);
      return `${file.name} : ${sent.error}`;
    }
    if (!read) {
      const seen = await previewPdfPhotoAction(sent.uploadId);
      if (!seen.ok) return seen.message;
      read = { file, url: seen.photo.image, w: seen.photo.w, h: seen.photo.h };
    }
    const image = { ...read, uploadId: sent.uploadId };
    setImages((c) => [...c, image]);
    return { i: images.length, image };
  };
  // « Modifier » ouvre le PDF tout de suite, comme les outils où l'on choisit des pages : envoi + miniatures dès le choix du fichier.
  const opened = useRef<string | null>(null);
  useEffect(() => {
    const file = files[0];
    const always = !!(tool.editor || tool.reader);
    if (!file || files.length !== 1 || order || busy || error || opened.current === file.id) return;
    if (!always && !((tool.pageOrder || tool.pickPages) && file.file.size < AUTO_BYTES)) return;
    opened.current = file.id;
    queueMicrotask(() => void loadThumbs(!always));
  });

  const run = async () => {
    if (busy || (tool.editor && !edits.length)) return;
    if (files.length < tool.minFiles) {
      setError(tool.minFiles > 1 ? `Choisissez au moins ${tool.minFiles} fichiers.` : "Choisissez un fichier.");
      return;
    }
    setError(null);
    setResult(null);
    setStep("Envoi…");
    try {
      const ids = await upload();
      if (!ids) return;
      setStep("Traitement en cours…");
      const options = { ...opts };
      if (tool.pageOrder && order) options.ordre = order.join(",");
      const packed = packImages(edits, images);
      if (tool.editor) options.modifs = JSON.stringify(packed.edits);
      const send = (uploadIds: string[]) => runPdfToolAction({ tool: tool.id, uploadIds, options });
      let r = await send([...ids, ...packed.images.map((m) => m.uploadId)]);
      if (expired(r)) {
        const again = await resend();
        if (!again) return;
        for (const m of packed.images) {
          const got = await sendFile(m.file);
          if ("error" in got) return setError(`${m.file.name} : ${got.error}`);
          again.push(got.uploadId);
          setImages((c) => c.map((x) => (x.url === m.url ? { ...x, uploadId: got.uploadId } : x)));
        }
        setStep("Traitement en cours…");
        r = await send(again);
      }
      if (!r.ok) {
        if (r.reason === "mot_de_passe") setNeedPassword(true);
        setError(r.message);
        return;
      }
      const done = (result: PdfToolResult) => {
        setResult(result);
        setMade(asked);
        if (result.files.length) setSaved({ edits, order });
      };
      if ("result" in r) return done(r.result);
      setJobId(r.jobId);
      const end = await followJob(r.jobId, (s, n) => {
        setStep(s);
        setSeconds(n);
      });
      if (end.ok) return done(end.result);
      if (end.reason === "mot_de_passe") setNeedPassword(true);
      setError(end.message);
    } catch {
      setError("Le traitement a été interrompu : vérifiez votre connexion et réessayez.");
    } finally {
      setStep(null);
      setJobId(null);
      setSeconds(0);
    }
  };

  const move = (i: number, d: -1 | 1) =>
    setFiles((cur) => {
      const n = [...cur];
      const j = i + d;
      if (j < 0 || j >= n.length) return cur;
      [n[i], n[j]] = [n[j]!, n[i]!];
      return n;
    });

  const pagesOpt = tool.options.find((o) => o.type === "pages" && optionShown(o, opts));
  const hasPasswordOpt = tool.options.some((o) => o.key === "password");

  const dropProps = {
    onDragOver: (e: DragEvent) => {
      e.preventDefault();
      setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop,
  };
  const kindLabel = ACCEPTS_LABEL[tool.accepts];

  // Écran d'un outil (maquette validée par Jonas le 20/12) : d'abord un seul gros bouton pour choisir le fichier, puis
  // les fichiers et les pages au centre, les réglages à droite et le gros bouton en bas.
  return (
    <div data-pdf-panel={tool.id} className="rounded-card border border-border bg-surface" style={{ overflow: "clip" }}>
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <button type="button" onClick={onBack} className={buttonClass("ghost", "sm")} data-pdf-back>
          <ChevronLeft className="h-4 w-4" aria-hidden /> Outils
        </button>
        <span className="grid h-8 w-8 place-items-center rounded-btn bg-accent-soft text-accent">
          <Icon name={tool.icon} />
        </span>
        <h2 className="min-w-0 truncate max-sm:flex-1 font-semibold">{tool.label}</h2>
        {files.length > 0 && (
          <span className="hidden min-w-0 truncate text-sm text-muted sm:block">
            {files.length === 1
              ? `${files[0]!.file.name} · ${frBytes(files[0]!.file.size)}`
              : `${files.length} fichiers · ${frBytes(files.reduce((n, f) => n + f.file.size, 0))}`}
          </span>
        )}
        <button
          type="button"
          onClick={onFav}
          aria-pressed={fav}
          aria-label={fav ? "Retirer des favoris" : "Ajouter aux favoris"}
          className="ml-auto grid h-11 w-11 place-items-center rounded-full text-muted hover:text-warning lg:h-8 lg:w-8"
        >
          <Star className={`h-4 w-4 ${fav ? "fill-warning text-warning" : ""}`} aria-hidden />
        </button>
      </div>
      <input
        ref={input}
        type="file"
        className="sr-only"
        accept={acceptOf(tool) + (heic && /image/.test(acceptOf(tool)) ? HEIC : "")}
        multiple={tool.maxFiles > 1}
        onChange={(e) => {
          if (e.target.files) void addFiles([...e.target.files]);
          e.target.value = "";
        }}
        data-pdf-input
        aria-label="Choisir des fichiers"
      />

      {files.length === 0 ? (
        <div
          {...dropProps}
          className={`grid min-h-104 place-items-center p-8 text-center transition ${over ? "bg-accent-soft" : "bg-surface-2"}`}
          data-pdf-drop
        >
          <div>
            <span className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-btn bg-accent text-white">
              <Icon name={tool.icon} className="h-7 w-7" />
            </span>
            <p className="mb-1 text-2xl font-semibold">{tool.label}</p>
            <p className="mb-6 text-muted">{tool.hint}</p>
            <Button type="button" className="h-14 px-8 text-base" onClick={() => input.current?.click()}>
              <Upload className="h-5 w-5" aria-hidden />{" "}
              {tool.maxFiles > 1 ? "Choisir les fichiers" : "Choisir le fichier"}
            </Button>
            <p className="mt-3 text-sm text-muted">
              ou glissez-{tool.maxFiles > 1 ? "les" : "le"} ici · {kindLabel} · {frBytes(maxFileBytes)} au plus
              {tool.maxFiles > 1 ? ` · ${tool.maxFiles} fichiers` : ""}
            </p>
            {error && (
              <div className="mx-auto mt-4 max-w-md text-left">
                <Alert tone="danger" title={error} />
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className={tool.reader ? "" : "grid xl:grid-cols-[minmax(0,1fr)_22rem]"}>
          <div
            {...dropProps}
            className={`min-w-0 space-y-4 p-4 transition lg:p-6 ${over ? "bg-accent-soft" : "bg-surface-2"}`}
            data-pdf-drop
          >
            {files.length > 0 && (
              <ul className="divide-y divide-border rounded-card border border-border bg-surface" data-pdf-files>
                {files.map((p, i) => (
                  <li key={p.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                    <FileText className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{p.file.name}</span>
                    <span className="num text-xs text-muted">{frBytes(p.file.size)}</span>
                    {files.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={() => move(i, -1)}
                          disabled={busy || i === 0}
                          aria-label={`Monter ${p.file.name}`}
                          className="grid h-11 w-11 place-items-center rounded-btn hover:bg-surface-2 disabled:opacity-30 lg:h-8 lg:w-8"
                        >
                          <ArrowUp className="h-4 w-4" aria-hidden />
                        </button>
                        <button
                          type="button"
                          onClick={() => move(i, 1)}
                          disabled={busy || i === files.length - 1}
                          aria-label={`Descendre ${p.file.name}`}
                          className="grid h-11 w-11 place-items-center rounded-btn hover:bg-surface-2 disabled:opacity-30 lg:h-8 lg:w-8"
                        >
                          <ArrowDown className="h-4 w-4" aria-hidden />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        if (
                          lost &&
                          !(await askConfirm({ message: `Retirer ce fichier ? ${lost}`, confirmLabel: "Retirer" }))
                        )
                          return;
                        setFiles((cur) => cur.filter((x) => x.id !== p.id));
                        setResult(null);
                        setOrder(null);
                        setThumbs([]);
                        startOver();
                      }}
                      aria-label={`Retirer ${p.file.name}`}
                      className="grid h-11 w-11 place-items-center rounded-btn text-muted hover:bg-surface-2 hover:text-danger disabled:opacity-30 lg:h-8 lg:w-8"
                    >
                      <X className="h-4 w-4" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {files.length < tool.maxFiles && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => input.current?.click()}
              >
                <Upload className="h-4 w-4" aria-hidden /> Ajouter {tool.maxFiles > 1 ? "des fichiers" : "un fichier"}
              </Button>
            )}
            {tool.editor && order && (
              <PdfEditor
                pages={order.length}
                thumbs={thumbs}
                loadPage={loadPage}
                history={history}
                images={images}
                addImage={addImage}
                imageAccept={`image/jpeg,image/png,image/webp${heic ? `,image/tiff,.tif,.tiff${HEIC}` : ""}`}
                saveButton={
                  <Button
                    type="button"
                    size="sm"
                    className="h-11"
                    onClick={run}
                    disabled={busy || (!edits.length && !writing)}
                    data-pdf-save
                  >
                    {busy ? (
                      <LoaderCircle className="h-4 w-4 animate-spin" aria-label="Enregistrement" />
                    ) : (
                      "Enregistrer"
                    )}
                  </Button>
                }
                checkFont={checkFont}
                previewEdits={previewEdits}
                onTyping={setWriting}
              />
            )}
            {tool.reader && order && <PdfReader pages={order.length} loadPage={readPage} />}
            {(tool.editor || tool.reader) && !order && busy && (
              <p className="flex items-center gap-2 text-sm text-muted" role="status">
                <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> Ouverture du PDF…
              </p>
            )}
            {!tool.editor && !tool.reader && (tool.pageOrder || (tool.accepts === "pdf" && files.length === 1)) && (
              <PageOrder
                thumbs={thumbs}
                order={order}
                setOrder={setOrder}
                onLoad={() => loadThumbs()}
                busy={busy}
                pick={
                  tool.pageOrder
                    ? undefined
                    : pagesOpt
                      ? {
                          value: opts[pagesOpt.key] ?? "",
                          onChange: (v) => setOpts((c) => ({ ...c, [pagesOpt.key]: v })),
                        }
                      : null
                }
              />
            )}
            {error && <Alert tone="danger" title={error} />}
            {result && (
              <div ref={resultBox} className="scroll-mt-24 space-y-3">
                {outdated && (
                  <Alert tone="warning" title="Ce résultat date d'avant vos derniers changements.">
                    Touchez « {tool.editor ? "Enregistrer le PDF" : tool.label} » pour en tenir compte.
                  </Alert>
                )}
                <ResultView
                  result={result}
                  canSave={canSave}
                  establishments={establishments}
                  defaultEstablishment={defaultEstablishment}
                  kinds={kinds}
                />
              </div>
            )}
          </div>

          <aside
            className={`border-t border-border p-5 ${tool.reader ? "" : "xl:border-l xl:border-t-0"}`}
            data-pdf-options
          >
            <div className={`flex flex-col gap-4 xl:sticky xl:top-24 ${tool.reader ? "" : "xl:min-h-112"}`}>
              {/* Entrée dans un champ lance l'outil, comme dans un formulaire. */}
              <div
                className="flex-1 space-y-3"
                onKeyDown={(e) => {
                  const field = e.target;
                  if (e.key !== "Enter" || !(field instanceof HTMLInputElement) || field.type === "checkbox") return;
                  e.preventDefault();
                  if (busy || files.length < tool.minFiles) return;
                  if (!order && (tool.reader || tool.editor)) void loadThumbs();
                  else if (!tool.reader && (!tool.editor || edits.length)) void run();
                }}
              >
                {tool.editor && (
                  <div data-pdf-edits>
                    <p className="mb-2 text-sm font-semibold">Ajouts ({edits.length})</p>
                    {edits.length === 0 ? (
                      <p className="text-sm text-muted">
                        Rien pour l&apos;instant : choisissez un outil au-dessus de la page.
                      </p>
                    ) : (
                      <ul className="max-h-72 divide-y divide-border overflow-auto rounded-card border border-border text-sm">
                        {edits.map((e, i) => (
                          <li key={i} className="flex items-center gap-2 px-3 py-1.5">
                            <span className="min-w-0 flex-1 truncate">
                              {editLabel(e)}
                              {"v" in e && e.t !== "champ" && e.v ? ` · ${e.v}` : ""}
                              {e.t === "champ" ? ` · ${e.n}` : ""}
                              {e.t === "remplacer" && !e.v ? " · ligne effacée" : ""}
                            </span>
                            <button
                              type="button"
                              onClick={() => setEdits((c) => c.filter((_, j) => j !== i))}
                              aria-label={`Retirer ${editLabel(e)}`}
                              className="grid h-11 w-11 place-items-center rounded-btn text-muted hover:bg-surface-2 hover:text-danger lg:h-8 lg:w-8"
                            >
                              <X className="h-4 w-4" aria-hidden />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
                {tool.options
                  .filter((o) => optionShown(o, opts) && !(tool.pageOrder && o.key === "ordre" && order))
                  .map((o) => (
                    <OptionField
                      key={o.key}
                      spec={o}
                      value={opts[o.key] ?? ""}
                      onChange={(v) => setOpts((c) => ({ ...c, [o.key]: v }))}
                    />
                  ))}
                {needPassword && !hasPasswordOpt && (
                  <OptionField
                    spec={{ key: "password", label: "Mot de passe du document", type: "password" }}
                    value={opts.password ?? ""}
                    onChange={(v) => setOpts((c) => ({ ...c, password: v }))}
                  />
                )}
              </div>
              <div className="space-y-2">
                {!tool.reader && (
                  <Button
                    type="button"
                    onClick={run}
                    disabled={busy || files.length < tool.minFiles || (tool.editor && !edits.length && !writing)}
                    className="h-12 w-full text-base"
                    data-pdf-run
                  >
                    {busy ? (
                      <>
                        <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> {step}
                      </>
                    ) : tool.editor ? (
                      "Enregistrer le PDF"
                    ) : (
                      tool.label
                    )}
                  </Button>
                )}
                {tool.reader && needPassword && !order && (
                  <Button type="button" onClick={() => loadThumbs()} disabled={busy} className="h-12 w-full text-base">
                    Ouvrir
                  </Button>
                )}
                {busy && step?.startsWith("Envoi ") && (
                  <Button
                    type="button"
                    variant="secondary"
                    className="w-full"
                    data-pdf-stop
                    onClick={() => {
                      stop.current = true;
                      setStep("Annulation");
                    }}
                  >
                    Annuler l&apos;envoi
                  </Button>
                )}
                {busy && jobId && (
                  <div className="space-y-2" data-pdf-job>
                    <p className="text-xs text-muted" role="status">
                      En cours depuis {duration(seconds)}. Vous pouvez continuer à utiliser ALTAIR dans un autre onglet.
                    </p>
                    <Button
                      type="button"
                      variant="secondary"
                      className="w-full"
                      data-pdf-cancel
                      onClick={() => {
                        setStep("Annulation");
                        void cancelPdfJobAction(jobId);
                      }}
                    >
                      Annuler
                    </Button>
                  </div>
                )}
                {!busy && (files.length > 0 || result) && (
                  <EraseNow
                    onErased={() => {
                      setFiles([]);
                      setResult(null);
                      setOrder(null);
                      setThumbs([]);
                      startOver();
                    }}
                  />
                )}
                <p className="text-center text-xs text-muted">L&apos;original est gardé tel quel.</p>
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

const UPLOAD_CUT = "envoi interrompu. Vérifiez votre connexion et réessayez.";

const duration = (s: number) => (s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`);

/** Le fichier déposé n'est plus sur le serveur (effacé après une heure). */
const expired = (r: { ok: boolean; message?: string }) => !r.ok && !!r.message?.startsWith("Envoi expiré");

/** Image choisie dans l'éditeur : taille lue par le navigateur (orientation de la photo comprise). */
async function readImage(file: File): Promise<Omit<EditorImage, "uploadId"> | null> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { file, url, w: img.naturalWidth, h: img.naturalHeight };
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

/** Geste d'un bouton : réseau coupé ou panne du serveur, il rend un message ; sans cela, le bouton restait éteint sans rien dire. */
const sansBlocage = <R extends { ok: boolean }>(envoi: Promise<R>) =>
  envoiSansCoupure<R | { ok: false; message: string }>(envoi, { ok: false, message: GESTE_COUPURE }).catch(() => ({
    ok: false as const,
    message: "Erreur technique : réessayez dans un instant.",
  }));

type JobEnd = { ok: true; result: PdfToolResult } | { ok: false; message: string; reason?: string | null };

/**
 * Suit un traitement long jusqu'à sa fin. Une coupure de réseau (métro, veille du téléphone) n'arrête pas le travail :
 * la page redemande, et n'abandonne qu'après une minute sans réponse.
 */
async function followJob(id: string, onStep: (step: string, seconds: number) => void): Promise<JobEnd> {
  let failures = 0;
  for (;;) {
    await new Promise((r) => setTimeout(r, 1200));
    try {
      const res = await fetch(`/altair-pdf/travail?id=${encodeURIComponent(id)}`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const j = (await res.json()) as
        { state: "cours"; step: string; seconds: number } | { state: "fini"; value: JobEnd } | { state: "perdu" };
      failures = 0;
      if (j.state === "fini") return j.value;
      if (j.state === "perdu") return { ok: false, message: "Le traitement a été interrompu : relancez-le." };
      onStep(j.step, j.seconds);
    } catch {
      if (++failures > 50) return { ok: false, message: "Connexion perdue : vérifiez le réseau, puis relancez." };
    }
  }
}

const ACCEPTS_LABEL: Record<ToolDef["accepts"], string> = {
  office: "Word, Excel, PowerPoint, OpenDocument, RTF, texte, CSV",
  pdf: "PDF",
  image: "JPG, PNG, WebP, GIF, AVIF, BMP",
  "pdf-ou-image": "PDF ou image",
};

function OptionField({ spec, value, onChange }: { spec: OptionSpec; value: string; onChange: (v: string) => void }) {
  const id = `opt-${spec.key}`;
  if (spec.type === "checkbox")
    return (
      <label className="flex min-h-11 items-center gap-2 text-sm lg:min-h-0">
        <input
          type="checkbox"
          checked={value === "1"}
          onChange={(e) => onChange(e.target.checked ? "1" : "0")}
          className="h-4 w-4"
        />
        {spec.label}
      </label>
    );
  return (
    <div>
      <Label htmlFor={id}>{spec.label}</Label>
      {spec.type === "select" ? (
        <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
          {spec.choices.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </Select>
      ) : spec.type === "number" ? (
        <div className="flex items-center gap-2">
          <Input
            id={id}
            type="number"
            inputMode={spec.step ? "decimal" : "numeric"}
            step={spec.step}
            min={spec.min}
            max={spec.max}
            value={value}
            onChange={(e) => onChange(e.target.value)}
          />
          {spec.unit && <span className="text-sm text-muted">{spec.unit}</span>}
        </div>
      ) : spec.type === "password" ? (
        <Input
          id={id}
          type="password"
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          data-pdf-password={spec.key}
        />
      ) : (
        <Input
          id={id}
          type="text"
          value={value}
          maxLength={spec.type === "text" ? (spec.max ?? 200) : 200}
          placeholder={spec.type === "pages" ? "1-3, 5, 8-fin" : spec.placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}

/** Ordre des pages par glisser-déposer : miniatures réelles, dupliquer, retirer. */
function PageOrder({
  thumbs,
  order,
  setOrder,
  onLoad,
  busy,
  pick,
}: {
  thumbs: string[];
  order: number[] | null;
  setOrder: (o: number[]) => void;
  onLoad: () => void;
  busy: boolean;
  /** Pages à choisir en les touchant ; `null` : aperçu seul ; absent : pages à remettre dans l'ordre. */
  pick?: { value: string; onChange: (v: string) => void } | null;
}) {
  const [drag, setDrag] = useState<number | null>(null);
  if (!order)
    return (
      <Button type="button" variant="secondary" onClick={onLoad} disabled={busy} data-pdf-thumbs>
        <LayoutGrid className="h-4 w-4" aria-hidden /> Afficher les pages
      </Button>
    );
  if (pick !== undefined) {
    const chosen = pick ? chosenPages(pick.value, order.length) : [];
    return (
      <div>
        {pick && (
          <p className="mb-2 text-sm text-muted" role="status" data-pdf-chosen>
            {chosen.length
              ? `${pluriel(chosen.length, "page choisie", "pages choisies")} sur ${order.length}`
              : "Touchez les pages à choisir, ou écrivez leurs numéros."}
          </p>
        )}
        <ol className="grid grid-cols-3 gap-3 sm:grid-cols-5 xl:grid-cols-6" data-pdf-pages>
          {order.map((p) => {
            const on = chosen.includes(p);
            const view = (
              <>
                {thumbs[p - 1] ? (
                  // eslint-disable-next-line @next/next/no-img-element -- vignette en data: URL produite par le serveur, pas d'optimisation possible
                  <img
                    src={thumbs[p - 1]}
                    alt={pick ? "" : `Page ${p}`}
                    className="mx-auto h-36 w-auto object-contain"
                  />
                ) : (
                  <span className="grid h-36 place-items-center text-muted">Page {p}</span>
                )}
                <span className="num">{p}</span>
              </>
            );
            return (
              <li key={p} className="text-center text-xs">
                {pick ? (
                  <button
                    type="button"
                    aria-pressed={on}
                    aria-label={`Page ${p}`}
                    onClick={() => pick.onChange(togglePage(pick.value, p, order.length))}
                    className={`relative w-full rounded-btn border p-1 ${on ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong"}`}
                  >
                    {view}
                    {on && (
                      <CircleCheck
                        className="absolute right-1 top-1 h-5 w-5 rounded-full bg-surface text-accent"
                        aria-hidden
                      />
                    )}
                  </button>
                ) : (
                  <div className="rounded-btn border border-border bg-surface p-1">{view}</div>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    );
  }
  const moveTo = (from: number, to: number) => {
    if (from === to) return;
    const n = [...order];
    const [x] = n.splice(from, 1);
    n.splice(to, 0, x!);
    setOrder(n);
  };
  return (
    <div>
      <p className="mb-2 text-xs text-muted">
        <span className="max-lg:hidden">Glissez les pages pour changer l&apos;ordre</span>
        <span className="lg:hidden">Déplacez les pages avec les flèches</span> ({order.length} page
        {order.length > 1 ? "s" : ""}).
      </p>
      <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-5" data-pdf-pages>
        {order.map((p, i) => (
          <li
            key={`${p}-${i}`}
            draggable
            onDragStart={() => setDrag(i)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              if (drag !== null) moveTo(drag, i);
              setDrag(null);
            }}
            className={`group relative cursor-grab rounded-btn border bg-surface p-1 ${drag === i ? "opacity-50" : ""} border-border`}
          >
            {thumbs[p - 1] ? (
              // eslint-disable-next-line @next/next/no-img-element -- vignette en data: URL produite par le serveur, pas d'optimisation possible
              <img
                src={thumbs[p - 1]}
                alt={`Page ${p}`}
                className="mx-auto h-28 w-auto object-contain"
                draggable={false}
              />
            ) : (
              <div className="grid h-28 place-items-center text-xs text-muted">Page {p}</div>
            )}
            <span className="num absolute left-1 top-1.5 rounded bg-surface/90 px-1.5 text-xs font-semibold shadow-xs">
              {p}
            </span>
            <div className="mt-1 grid grid-cols-2 sm:grid-cols-4">
              {[
                {
                  label: `Avancer la page ${p}`,
                  Icon: ArrowLeft,
                  off: i === 0,
                  act: () => moveTo(i, i - 1),
                },
                {
                  label: `Reculer la page ${p}`,
                  Icon: ArrowRight,
                  off: i === order.length - 1,
                  act: () => moveTo(i, i + 1),
                },
                {
                  label: `Dupliquer la page ${p}`,
                  Icon: Copy,
                  off: false,
                  act: () => setOrder([...order.slice(0, i + 1), p, ...order.slice(i + 1)]),
                },
                {
                  label: `Retirer la page ${p}`,
                  Icon: Trash2,
                  off: order.length <= 1,
                  act: () => setOrder(order.filter((_, k) => k !== i)),
                },
              ].map(({ label, Icon: I, off, act }) => (
                <button
                  key={label}
                  type="button"
                  aria-label={label}
                  disabled={off}
                  onClick={act}
                  className="grid h-11 min-w-0 place-items-center rounded hover:bg-surface-2 disabled:opacity-30 lg:h-8"
                >
                  <I className="h-4 w-4" aria-hidden />
                </button>
              ))}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

const VERDICT: Record<CheckStatus, { tone: "success" | "warning" | "danger"; label: string }> = {
  ok: { tone: "success", label: "Contrôle qualité réussi" },
  attention: { tone: "warning", label: "Prêt, avec des points à vérifier" },
  echec: { tone: "danger", label: "Un fichier n'a pas passé le contrôle : il n'est pas proposé" },
};

function Checks({ checks }: { checks: QcCheck[] }) {
  const list = (
    <ul className="mt-2 space-y-1 text-xs" data-pdf-checks>
      {checks.map((c, i) => (
        <li key={i} className="flex items-start gap-1.5">
          {STATUS_ICON[c.status]}
          <span>
            <span className="font-medium">{c.label}</span>
            {c.detail ? <span className="text-muted"> · {c.detail}</span> : null}
          </span>
        </li>
      ))}
    </ul>
  );
  // Tout est vert : les contrôles restent consultables d'un clic, sans allonger la page.
  if (checks.length > 1 && checks.every((c) => c.status === "ok"))
    return (
      <details className="mt-1 text-xs">
        <summary className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 text-success lg:min-h-0">
          {STATUS_ICON.ok} {checks.length} contrôles réussis
        </summary>
        {list}
      </details>
    );
  return list;
}

/** L'archive qui contient tous les fichiers est proposée en premier : elle était tout en bas d'une longue liste. */
const archiveFirst = <T extends { mime: string }>(files: T[]) => {
  const zip = (f: T) => f.mime === "application/zip";
  return [...files.filter(zip), ...files.filter((f) => !zip(f))];
};

function ResultView({
  result,
  canSave,
  establishments,
  defaultEstablishment,
  kinds,
}: {
  result: PdfToolResult;
  canSave: boolean;
  establishments: { id: string; name: string }[];
  defaultEstablishment: string | null;
  kinds: { code: string; label: string }[];
}) {
  const v = VERDICT[result.verdict];
  const hasFiles = result.files.length > 0 || result.rejected.length > 0;
  return (
    <div className="space-y-3" data-pdf-result={result.verdict}>
      {hasFiles && <Alert tone={v.tone} title={v.label} />}
      {result.notes.length > 0 && (
        <ul className="space-y-1 text-sm text-muted">
          {result.notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
      {archiveFirst(result.files).map((f) => (
        <Card key={f.index} className="p-3" data-pdf-file>
          <div className="flex flex-wrap items-center gap-2">
            {/* Téléphone : le nom a sa ligne ; à côté des boutons, il n'en restait que deux lettres. */}
            <span className="min-w-0 break-words text-sm font-semibold max-sm:basis-full sm:flex-1">{f.name}</span>
            <span className="num text-xs text-muted max-sm:flex-1">{frBytes(f.size)}</span>
            <a
              href={`/altair-pdf/resultat?t=${result.token}&i=${f.index}`}
              className={buttonClass("primary", "sm")}
              data-pdf-download
            >
              <Download className="h-4 w-4" aria-hidden /> Télécharger
            </a>
            {/^(application\/pdf|image\/)/.test(f.mime) && (
              <a
                href={`/altair-pdf/resultat?t=${result.token}&i=${f.index}&voir=1`}
                target="_blank"
                rel="noopener"
                className={buttonClass("secondary", "sm")}
              >
                <ExternalLink className="h-4 w-4" aria-hidden /> Ouvrir
              </a>
            )}
            {canSave && result.token && /^(application\/pdf|image\/(jpeg|png|webp))$/.test(f.mime) && (
              <SaveToFiles
                token={result.token}
                index={f.index}
                establishments={establishments}
                defaultEstablishment={defaultEstablishment}
                kinds={kinds}
              />
            )}
          </div>
          <Checks checks={f.checks} />
        </Card>
      ))}
      {result.rejected.map((r, i) => (
        <Card key={`r${i}`} className="border-danger/40 p-3" data-pdf-rejected>
          <p className="text-sm font-semibold text-danger">{r.name} : non proposé</p>
          <Checks checks={r.checks} />
        </Card>
      ))}
      <DataView data={result.data} />
      <p className="text-xs text-muted">
        {result.engines.join(" · ")} ·{" "}
        {Math.max(1, Math.round(result.durationMs / 100) / 10)
          .toString()
          .replace(".", ",")}{" "}
        s
      </p>
    </div>
  );
}

function SaveToFiles({
  token,
  index,
  establishments,
  defaultEstablishment,
  kinds,
}: {
  token: string;
  index: number;
  establishments: { id: string; name: string }[];
  defaultEstablishment: string | null;
  kinds: { code: string; label: string }[];
}) {
  const [openForm, setOpenForm] = useState(false);
  const page = defaultEstablishment ?? establishments[0]?.id ?? "";
  const [est, setEst] = useState(page);
  // Restaurant changé dans l'en-tête : la page n'est pas rechargée, le formulaire suit (audit 360°, C11-087).
  if (useChanged(page)) setEst(page);
  const [kind, setKind] = useState(kinds[0]?.code ?? "autre");
  const [state, setState] = useState<string | null>(null);
  if (!establishments.length) return null;
  if (!openForm)
    return (
      <button type="button" onClick={() => setOpenForm(true)} className={buttonClass("secondary", "sm")} data-pdf-save>
        <FolderInput className="h-4 w-4" aria-hidden /> Mes fichiers
      </button>
    );
  return (
    <div className="flex w-full flex-wrap items-center gap-2 pt-2">
      {establishments.length > 1 && (
        <Select aria-label="Établissement" value={est} onChange={(e) => setEst(e.target.value)} className="w-auto">
          {establishments.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </Select>
      )}
      <Select aria-label="Rangement" value={kind} onChange={(e) => setKind(e.target.value)} className="w-auto">
        {kinds.map((k) => (
          <option key={k.code} value={k.code}>
            {k.label}
          </option>
        ))}
      </Select>
      <Button
        type="button"
        size="sm"
        disabled={state === "…" || state === "Rangé"}
        onClick={async () => {
          setState("…");
          const r = await sansBlocage(saveToFilesAction({ token, index, establishmentId: est, kind }));
          setState(r.ok ? "Rangé" : r.message);
        }}
      >
        Ranger
      </Button>
      {state && state !== "…" && (
        <span className={`text-xs ${state === "Rangé" ? "text-success" : "text-danger"}`}>{state}</span>
      )}
    </div>
  );
}

const yes = (b: boolean) => (b ? "Oui" : "Non");

function DataView({ data }: { data: unknown }) {
  const d = data as { kind?: string } | null;
  if (!d?.kind) return null;
  if (d.kind === "analyse")
    return (
      <AnalyseView
        data={d as unknown as { info: PdfInspection; signatures: { signatures: SignatureCheck[] } | null }}
      />
    );
  if (d.kind === "signatures")
    return <SignaturesView sigs={(d as unknown as { report: { signatures: SignatureCheck[] } }).report.signatures} />;
  if (d.kind === "facture") return <FactureView report={(d as unknown as { report: FinanceReport }).report} />;
  if (d.kind === "ocr")
    return <OcrView data={d as unknown as { text: string; doubtful: { text: string; conf: number }[] }} />;
  if (d.kind === "comparaison")
    return (
      <CompareView
        data={
          d as unknown as {
            diff: { op: string; page: number; text: string }[];
            money: { op: string; page: number; text: string }[];
            visual: { page: number; ratio: number | null }[];
          }
        }
      />
    );
  return null;
}

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex justify-between gap-3 border-b border-border py-1.5 text-sm last:border-0">
      <span className="text-muted">{k}</span>
      <span className="text-right font-medium">{v}</span>
    </div>
  );
}

function AnalyseView({ data }: { data: { info: PdfInspection; signatures: { signatures: SignatureCheck[] } | null } }) {
  const i = data.info;
  if (i.locked) return <Alert tone="warning" title="Mot de passe d'ouverture : indiquez-le pour analyser le reste." />;
  const a = i.active;
  const active = [
    a.javascript && "scripts",
    a.openAction && "action à l'ouverture",
    a.launch && "lancement de programme",
    a.embeddedFiles && "pièces jointes",
    a.xfa && "formulaire XFA",
    a.richMedia && "multimédia",
    a.submitForm && "envoi de formulaire",
  ].filter(Boolean);
  const notEmbedded = i.fonts.filter((f) => !f.embedded);
  return (
    <Card className="p-3" data-pdf-analyse>
      <Row k="Pages" v={i.pages} />
      <Row k="Version PDF" v={i.pdfVersion ?? "Donnée manquante"} />
      <Row
        k="Protection"
        v={
          i.passwordKind === "ouverture"
            ? "Mot de passe d'ouverture"
            : i.passwordKind === "restrictions"
              ? "Restrictions (mot de passe propriétaire)"
              : "Aucune"
        }
      />
      {i.encryption && (
        <Row k="Chiffrement" v={`${i.encryption.method} ${i.encryption.bits} bits (R${i.encryption.revision})`} />
      )}
      {i.encryption && (
        <Row
          k="Droits"
          v={`Impression ${yes(i.permissions.print)} · Copie ${yes(i.permissions.copy)} · Modification ${yes(i.permissions.modify)} · Annotations ${yes(i.permissions.annotate)} · Formulaires ${yes(i.permissions.forms)} · Assemblage ${yes(i.permissions.assemble)}`}
        />
      )}
      <Row
        k="Pages avec texte"
        v={`${i.textPages.length} sur ${i.pages}${i.textPages.length < i.pages ? " (les autres sont scannées ou vides : OCR utile)" : ""}`}
      />
      <Row k="Images" v={i.imagesCount} />
      <Row
        k="Polices"
        v={`${i.fonts.length}${
          notEmbedded.length
            ? ` · non incorporées : ${notEmbedded
                .map((f) => f.name)
                .slice(0, 5)
                .join(", ")}`
            : " · toutes incorporées"
        }`}
      />
      <Row k="Champs de formulaire" v={i.formFields} />
      <Row k="Signets" v={i.outlines} />
      <Row k="Pièces jointes" v={i.attachments.length ? i.attachments.slice(0, 5).join(", ") : "Aucune"} />
      <Row k="Contenu actif" v={active.length ? <Badge tone="warning">{active.join(", ")}</Badge> : "Aucun"} />
      <Row
        k="Structure"
        v={
          i.structure === "saine" ? (
            "Saine"
          ) : i.structure === "avertissements" ? (
            "Avertissements (réparable)"
          ) : (
            <Badge tone="danger">Abîmée : utilisez Réparer</Badge>
          )
        }
      />
      <Row k="Signatures numériques" v={a.signatures || "Aucune"} />
      {data.signatures && <SignaturesView sigs={data.signatures.signatures} />}
    </Card>
  );
}

/** « 2026-12-25T10:30 » → « 25/12/2026 à 10:30 ». */
const signedOn = (at: string) => {
  const [day, time] = at.split("T") as [string, string?];
  return `${day.split("-").reverse().join("/")}${time ? ` à ${time}` : ""}`;
};

function SignaturesView({ sigs }: { sigs: SignatureCheck[] }) {
  if (!sigs.length) return null;
  return (
    <div className="space-y-2" data-pdf-signatures>
      {sigs.map((s) => {
        const v = signatureVerdict(s);
        return (
          <Card key={s.index} className="p-3">
            <Badge
              className="whitespace-normal! rounded-lg"
              tone={
                v.status === "valide"
                  ? "success"
                  : v.status === "complete"
                    ? "warning"
                    : v.status === "inconnu"
                      ? "neutral"
                      : "danger"
              }
            >
              {v.label}
            </Badge>
            <Row k={s.kind === "horodatage" ? "Horodaté par" : "Signataire"} v={s.signer ?? "Donnée manquante"} />
            <Row
              k="Émetteur du certificat"
              v={`${s.issuer ?? "Donnée manquante"}${s.certificate?.selfSigned ? " (auto-signé)" : ""}`}
            />
            <Row
              k={s.kind === "horodatage" ? "Horodaté le" : "Signé le"}
              v={
                s.signedAt
                  ? `${signedOn(s.signedAt)}${s.timestamped ? "" : " (heure du signataire)"}`
                  : "Donnée manquante"
              }
            />
            {s.certificate && (
              <Row
                k="Certificat valable"
                v={`du ${s.certificate.validFrom.split("-").reverse().join("/")} au ${s.certificate.validTo.split("-").reverse().join("/")}${outOfDate(s) ? " : pas valable le jour de la signature" : ""}`}
              />
            )}
            <Row k="Confiance (liste européenne)" v="Non vérifiée" />
          </Card>
        );
      })}
    </div>
  );
}

function FactureView({ report }: { report: FinanceReport }) {
  const tone = report.verdict === "ok" ? "success" : report.verdict === "incoherent" ? "danger" : "warning";
  return (
    <Card className="p-3" data-pdf-facture={report.verdict}>
      <div className="mb-2 flex flex-wrap gap-3 text-sm">
        <span>
          HT <b className="num">{fr(report.totals.ht)}</b>
        </span>
        <span>
          TVA <b className="num">{fr(report.totals.tva)}</b>
        </span>
        <span>
          TTC <b className="num">{fr(report.totals.ttc)}</b>
        </span>
        <Badge tone={tone}>
          {report.verdict === "ok" ? "Cohérente" : report.verdict === "incoherent" ? "Incohérente" : "À vérifier"}
        </Badge>
      </div>
      <ul className="space-y-1 text-xs">
        {report.findings
          .filter((f) => f.status !== "ok" || f.kind !== "ligne")
          .map((f, i) => (
            <li key={i} className="flex items-start gap-1.5">
              {STATUS_ICON[f.status === "ok" ? "ok" : f.status === "incoherent" ? "echec" : "attention"]}
              <span>
                <span className="font-medium">{f.message}</span>
                {f.line ? (
                  <span className="text-muted">
                    {" "}
                    · ligne {f.line} : « {f.source} »
                  </span>
                ) : null}
                {f.suggestion ? <span className="text-muted"> · lecture possible : {f.suggestion}</span> : null}
              </span>
            </li>
          ))}
      </ul>
      <p className="mt-2 text-xs text-muted">
        {report.lines.length >= 2
          ? `${report.lines.length} lignes d'article vérifiées`
          : `${report.lines.length} ligne d'article vérifiée`}{" "}
        par le calcul.
      </p>
    </Card>
  );
}

function OcrView({ data }: { data: { text: string; doubtful: { text: string; conf: number }[] } }) {
  const doubt = useMemo(() => new Set(data.doubtful.map((w) => w.text)), [data.doubtful]);
  const parts = data.text.replace(/\f/g, "\n").split(/(\s+)/);
  return (
    <Card className="p-3" data-pdf-ocr>
      <p className="mb-2 text-xs text-muted">Mots surlignés : lecture incertaine, à relire ({data.doubtful.length}).</p>
      <pre tabIndex={0} aria-label="Texte lu" className="max-h-96 overflow-auto whitespace-pre-wrap text-sm">
        {parts.slice(0, 20000).map((p, i) =>
          doubt.has(p) ? (
            <mark key={i} className="rounded bg-warning/20 px-0.5">
              {p}
            </mark>
          ) : (
            p
          ),
        )}
      </pre>
    </Card>
  );
}

function CompareView({
  data,
}: {
  data: {
    diff: { op: string; page: number; text: string }[];
    money: { op: string; page: number; text: string }[];
    visual: { page: number; ratio: number | null }[];
  };
}) {
  const [i, setI] = useState(0);
  const changed = data.visual.filter((v) => v.ratio === null || v.ratio > 0.001);
  return (
    <Card className="space-y-3 p-3" data-pdf-compare>
      <div className="flex flex-wrap gap-2 text-sm">
        <Badge tone="success">+{data.diff.filter((d) => d.op === "add").length}</Badge>
        <Badge tone="danger">−{data.diff.filter((d) => d.op === "del").length}</Badge>
        <Badge tone={data.money.length ? "warning" : "neutral"}>
          {pluriel(data.money.length, "ligne")} avec montant changé
        </Badge>
        <span className="text-muted">
          Pages qui changent à l&apos;œil : {changed.length ? changed.map((v) => v.page).join(", ") : "aucune"}
        </span>
      </div>
      {data.diff.length > 0 && (
        <>
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              className={buttonClass("secondary", "sm")}
              onClick={() => setI(Math.max(0, i - 1))}
              disabled={i === 0}
            >
              Précédente
            </button>
            <span className="num">
              {i + 1} / {data.diff.length}
            </span>
            <button
              type="button"
              className={buttonClass("secondary", "sm")}
              onClick={() => setI(Math.min(data.diff.length - 1, i + 1))}
              disabled={i >= data.diff.length - 1}
            >
              Suivante
            </button>
          </div>
          <ul
            tabIndex={0}
            aria-label="Lignes changées"
            className="max-h-96 space-y-0.5 overflow-auto font-mono text-xs"
          >
            {data.diff.map((d, k) => (
              <li
                key={k}
                ref={(el) => {
                  if (k === i && el) el.scrollIntoView({ block: "nearest" });
                }}
                className={`rounded px-1 ${d.op === "add" ? "bg-success/10 text-success" : "bg-danger/10 text-danger"} ${k === i ? "ring-2 ring-accent" : ""}`}
              >
                {d.op === "add" ? "+" : "−"} p.{d.page} {d.text}
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

/** « Effacer maintenant » : supprime tout de suite du serveur les fichiers déposés et produits de l'utilisateur. */
function EraseNow({ onErased }: { onErased?: () => void }) {
  const [state, setState] = useState("idle");
  return (
    <div className="flex items-center gap-2">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={state === "busy"}
        data-pdf-erase
        onClick={async () => {
          setState("busy");
          const r = await sansBlocage(eraseMyPdfFilesAction());
          setState(r.ok ? "done" : r.message);
          if (r.ok) onErased?.();
        }}
      >
        <Trash2 className="h-4 w-4" aria-hidden /> Effacer maintenant
      </Button>
      <span className="text-xs text-muted" role="status">
        {state === "done" ? "Vos fichiers sont effacés." : state === "idle" || state === "busy" ? "" : state}
      </span>
    </div>
  );
}
