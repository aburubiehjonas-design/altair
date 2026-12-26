"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ChevronDown, Download, Search, Star } from "lucide-react";
import { pluriel } from "@/lib/format/pluriel";
import { Input, buttonClass } from "@/components/ui/primitives";
import { searchTools, type ToolCategory, type ToolDef } from "@/lib/pdf-engine/catalog";
import type { RecentResult } from "@/lib/pdf-engine/results";
import { frBytes } from "@/lib/pdf-engine/limits";
import { useLeaving, type AtRisk } from "./leaving";
import { Icon } from "./outil-commun";
import { ToolPanel } from "./outil";
import { EraseNow } from "./resultats";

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
