"use client";
/** Morceaux de la liste d'outils d'AltairPDF (`studio.tsx`) : outils de base, cartes, familles et recherche. */
import type { RefObject } from "react";
import { ChevronDown, Search, Star } from "lucide-react";
import { Input } from "@/components/ui/primitives";
import { searchTools, type ToolCategory, type ToolDef } from "@/lib/pdf-engine/catalog";
import { Icon } from "./outil-commun";

type Categorie = { code: ToolCategory; label: string; icon: string };
/** Gestes communs à toutes les cartes : ouvrir un outil, le mettre en favori. */
export type Gestes = { favs: string[]; open: (id: string) => void; toggleFav: (id: string) => void };

/** Outils de base affichés en grand, dans l'ordre de Jonas : un outil, ou une famille entière (Convertir). */
const ESSENTIALS: { label: string; hint: string; icon: string; tool?: string; family?: ToolCategory }[] = [
  { label: "Modifier", hint: "Corriger le texte, écrire, signer", icon: "Pencil", tool: "modifier" },
  { label: "Fusionner", hint: "Plusieurs PDF en un seul", icon: "Combine", tool: "fusionner" },
  { label: "Diviser", hint: "Un PDF en plusieurs", icon: "Scissors", tool: "diviser" },
  { label: "Compresser", hint: "Plus léger, même lecture", icon: "Minimize2", tool: "compresser" },
  { label: "Convertir", hint: "Word, Excel, PowerPoint, images ⇄ PDF", icon: "ArrowLeftRight", family: "convertir" },
];

function CarteOutil({ t, cls = "", g: { favs, open, toggleFav } }: { t: ToolDef; cls?: string; g: Gestes }) {
  return (
    <li className={`relative ${cls}`}>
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
}

function Puce({ t, open }: { t: ToolDef; open: Gestes["open"] }) {
  return (
    <button
      type="button"
      onClick={() => open(t.id)}
      className="inline-flex h-11 items-center gap-1.5 rounded-btn border border-border bg-surface px-3 hover:bg-surface-2 lg:h-8"
    >
      <Icon name={t.icon} className="h-4 w-4 text-accent" />
      {t.label}
    </button>
  );
}

function FavorisEtRecents({
  favTools,
  recentTools,
  open,
}: {
  favTools: ToolDef[];
  recentTools: ToolDef[];
  open: Gestes["open"];
}) {
  return (
    <>
      {(favTools.length > 0 || recentTools.length > 0) && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          {favTools.length > 0 && (
            <>
              <Star className="h-4 w-4 fill-warning text-warning" aria-hidden />
              <span className="text-muted">Favoris</span>
              {favTools.map((t) => (
                <Puce key={t.id} t={t} open={open} />
              ))}
            </>
          )}
          {recentTools.length > 0 && (
            <>
              <span className="ml-1 text-muted">Récents</span>
              {recentTools.map((t) => (
                <Puce key={t.id} t={t} open={open} />
              ))}
            </>
          )}
        </div>
      )}
    </>
  );
}

export function OutilsDeBase({
  tools,
  favs,
  recents,
  open,
  onFamille,
}: {
  tools: ToolDef[];
  favs: string[];
  recents: string[];
  open: Gestes["open"];
  onFamille: (c: ToolCategory) => void;
}) {
  const byId = (id: string) => tools.find((t) => t.id === id);
  const favTools = favs.map(byId).filter((t): t is ToolDef => !!t);
  const recentTools = recents.map(byId).filter((t): t is ToolDef => !!t && !favs.includes(t.id));
  const essentials = ESSENTIALS.map((e) => ({ ...e, tool: e.tool ? byId(e.tool) : undefined }));

  return (
    <section aria-label="Outils de base">
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-5" data-pdf-essentials>
        {essentials.map((e) => (
          <li key={e.label} className="last:odd:col-span-2 md:last:odd:col-span-1">
            <button
              type="button"
              onClick={() => (e.tool ? open(e.tool.id) : onFamille(e.family!))}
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
      <FavorisEtRecents favTools={favTools} recentTools={recentTools} open={open} />
    </section>
  );
}

function Famille({
  c,
  i,
  list,
  ouverte,
  basculer,
  g,
}: {
  c: Categorie;
  i: number;
  list: ToolDef[];
  ouverte: boolean;
  basculer: () => void;
  g: Gestes;
}) {
  return (
    <div id={`famille-${c.code}`} className="scroll-mt-24" data-pdf-category={c.code}>
      <h3
        className={`mb-2 hidden break-after-avoid text-xs font-semibold uppercase tracking-wide text-muted sm:block ${i ? "mt-5" : ""}`}
      >
        {c.label}
      </h3>
      {/* Téléphone : une ligne par famille, ouverte au toucher ; la liste entière faisait quatre écrans. */}
      <button
        type="button"
        aria-expanded={ouverte}
        onClick={basculer}
        className="mb-2 flex min-h-14 w-full items-center gap-3 rounded-card border border-border bg-surface px-3 text-left sm:hidden"
      >
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-btn bg-accent-soft text-accent">
          <Icon name={c.icon} />
        </span>
        <span className="flex-1 text-sm font-semibold">{c.label}</span>
        <span className="num text-sm text-muted">{list.length}</span>
        <ChevronDown className={`h-4 w-4 text-muted transition ${ouverte ? "rotate-180" : ""}`} aria-hidden />
      </button>
      <ul className={ouverte ? "" : "max-sm:hidden"}>
        {list.map((t) => (
          <CarteOutil key={t.id} t={t} cls="mb-2 break-inside-avoid" g={g} />
        ))}
      </ul>
    </div>
  );
}

export function TousLesOutils({
  tools,
  categories,
  q,
  setQ,
  search,
  openFamilies,
  basculer,
  g,
}: {
  tools: ToolDef[];
  categories: Categorie[];
  q: string;
  setQ: (q: string) => void;
  search: RefObject<HTMLInputElement | null>;
  openFamilies: ToolCategory[];
  basculer: (c: ToolCategory) => void;
  g: Gestes;
}) {
  const query = q.trim();
  const found = query ? searchTools(q) : tools;
  return (
    <section aria-label="Tous les outils">
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <h2 className="text-lg font-semibold">
          Tous les outils <span className="num text-muted">· {tools.length}</span>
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
            {found.map((t) => (
              <CarteOutil key={t.id} t={t} g={g} />
            ))}
          </ul>
        )
      ) : (
        // Colonnes qui se remplissent de haut en bas, familles à la suite : aucune case vide au milieu (Jonas, 20/12).
        <div className="gap-3 sm:columns-2 xl:columns-4" data-pdf-tools>
          {categories.map((c, i) => {
            const list = tools.filter((t) => t.category === c.code);
            if (!list.length) return null;
            return (
              <Famille
                key={c.code}
                c={c}
                i={i}
                list={list}
                ouverte={openFamilies.includes(c.code)}
                basculer={() => basculer(c.code)}
                g={g}
              />
            );
          })}
        </div>
      )}
    </section>
  );
}
