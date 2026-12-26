/**
 * AltairPDF : quitter un outil sans perdre son travail. Le retour du navigateur (ou le geste du téléphone) ramène à la liste
 * des outils ; des ajouts non enregistrés sont signalés avant d'être perdus, quel que soit le chemin pris pour partir.
 */
import { useCallback, useEffect, useRef, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { askConfirm } from "@/components/ui/confirm-dialog";

export interface AtRisk {
  /** Un fichier est choisi. */
  files: boolean;
  /** Ce qui serait perdu en quittant, en une phrase ; `null` si rien ne l'est. */
  lost: string | null;
}

const toolUrl = (id: string) => `/altair-pdf?outil=${id}`;
const sure = (lost: string) => askConfirm({ message: `Quitter sans enregistrer ? ${lost}`, confirmLabel: "Quitter" });

/** Lien suivi dans ce même onglet vers une autre page : le seul qui ferait perdre le travail en cours. Règle pure. */
export function leavingLink(
  link: { href: string; target: string; download: boolean },
  e: { button: number; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean },
  here: string,
): string | null {
  if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return null;
  if (link.download || (link.target && link.target !== "_self")) return null;
  const [to, from] = [new URL(link.href, here), new URL(here)];
  if (to.origin !== from.origin || to.pathname === "/altair-pdf/resultat") return null;
  if (to.pathname === from.pathname && to.search === from.search) return null;
  return to.pathname + to.search + to.hash;
}

export function useLeaving({
  riskRef,
  known,
  toolId,
  setToolId,
  toList,
}: {
  riskRef: RefObject<AtRisk | null>;
  known: (id: string) => boolean;
  toolId: string | null;
  setToolId: (id: string) => void;
  /** Referme l'outil et affiche la liste. */
  toList: () => void;
}) {
  const router = useRouter();
  /** L'outil a été ouvert depuis la liste : elle est l'étape d'avant. */
  const pushed = useRef(false);

  const entered = useCallback((id: string) => {
    window.history.pushState(null, "", toolUrl(id));
    pushed.current = true;
  }, []);

  const leave = useCallback(async () => {
    const lost = riskRef.current?.lost;
    if (lost && !(await sure(lost))) return;
    // La question a pu ajouter sa propre étape (téléphone) : l'adresse est alors remplacée, sans reculer.
    if (pushed.current && !lost) {
      pushed.current = false;
      window.history.back();
    } else window.history.replaceState(null, "", "/altair-pdf");
    toList();
  }, [riskRef, toList]);

  // Écouteur posé une seule fois : le retour redessine aussitôt l'écran, et un écouteur remplacé à ce moment-là n'est pas appelé.
  const now = useRef({ known, toolId, setToolId, toList });
  useEffect(() => {
    now.current = { known, toolId, setToolId, toList };
  });
  useEffect(() => {
    const onPop = async () => {
      const { known, toolId, setToolId, toList } = now.current;
      if (window.location.pathname !== "/altair-pdf") return;
      const id = new URLSearchParams(window.location.search).get("outil");
      if (id === toolId || (!id && !toolId)) return;
      const lost = riskRef.current?.lost;
      if (lost && toolId) {
        window.history.pushState(null, "", toolUrl(toolId));
        if (!(await sure(lost))) return;
        window.history.replaceState(null, "", "/altair-pdf");
        return toList();
      }
      pushed.current = false;
      if (id && known(id)) setToolId(id);
      else toList();
    };
    // Onglet fermé ou page rechargée : seul le navigateur peut poser la question.
    const onUnload = (e: BeforeUnloadEvent) => {
      if (riskRef.current?.lost) e.preventDefault();
    };
    const onClick = (e: MouseEvent) => {
      const lost = riskRef.current?.lost;
      const a = lost ? (e.target as Element | null)?.closest?.<HTMLAnchorElement>("a[href]") : null;
      if (!lost || !a) return;
      const link = { href: a.href, target: a.target, download: a.hasAttribute("download") };
      const to = leavingLink(link, e, window.location.href);
      if (!to) return;
      e.preventDefault();
      e.stopPropagation();
      void sure(lost).then((ok) => ok && router.push(to));
    };
    window.addEventListener("popstate", onPop);
    window.addEventListener("beforeunload", onUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("beforeunload", onUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [riskRef, router]);

  return { leave, entered };
}
