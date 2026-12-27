"use client";
import { useRouter } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import type { ToolCategory, ToolDef } from "@/lib/pdf-engine/catalog";
import type { RecentResult } from "@/lib/pdf-engine/results";
import { frBytes } from "@/lib/pdf-engine/limits";
import { useLeaving, type AtRisk } from "./leaving";
import { ToolPanel } from "./outil";
import { EraseNow } from "./resultats";
import { History, RecentFiles, type HistoryLine } from "./studio-historique";
import { FAV_KEY, RECENT_KEY, useLocalList, writeList } from "./studio-listes";
import { OutilsDeBase, TousLesOutils } from "./studio-parties";
import { useRaccourcis } from "./studio-raccourcis";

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

  useRaccourcis(leave, riskRef, search);

  const toggleFav = (id: string) => {
    const next = favs.includes(id) ? favs.filter((f) => f !== id) : [id, ...favs];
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

  const basculer = (code: ToolCategory) =>
    setOpenFamilies((cur) => (cur.includes(code) ? cur.filter((x) => x !== code) : [...cur, code]));
  const montrerFamille = (family: ToolCategory) => {
    // Une recherche tapée remplace les familles : « Convertir » ne faisait rien (C12-298).
    setQ("");
    setOpenFamilies((c) => [...new Set([...c, family])]);
    setTimeout(() => document.getElementById(`famille-${family}`)?.scrollIntoView({ behavior: "smooth" }), 0);
  };
  return (
    <div data-pdf-studio className="space-y-8">
      <OutilsDeBase tools={props.tools} favs={favs} recents={recents} open={open} onFamille={montrerFamille} />
      <RecentFiles recent={props.recent} tools={props.tools} />
      <TousLesOutils
        tools={props.tools}
        categories={props.categories}
        q={q}
        setQ={setQ}
        search={search}
        openFamilies={openFamilies}
        basculer={basculer}
        g={{ favs, open, toggleFav }}
      />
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
