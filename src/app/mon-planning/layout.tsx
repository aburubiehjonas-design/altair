import type { ReactNode } from "react";
import { LogOut } from "lucide-react";
import { moduleAppMetadata } from "@/lib/pwa/module-apps";
import { AltairMark } from "@/components/brand/logo";
import { logoutAction } from "../login/actions";
import { MyAppTabs } from "./tabs";

/**
 * Application salarié « Mon planning » (v0.235) : son icône sur l'écran d'accueil, aucun menu ; son planning et ses documents (v0.236), rien d'autre.
 * Le salarié se connecte avec l'e-mail et le mot de passe créés par son responsable (Équipe › fiche › Accès).
 */
export const metadata = { ...moduleAppMetadata("mon-planning"), title: "Mon planning" };

export default function MyPlanningAppLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-canvas">
      <header className="sticky top-0 z-20 flex h-14 items-center gap-2.5 border-b border-border bg-bg/90 px-4 pt-[env(safe-area-inset-top)] backdrop-blur">
        <AltairMark className="h-7 w-7" title="ALTAIR" />
        <span className="font-display text-[15px] font-bold tracking-[-0.01em] text-fg">Mon planning</span>
        <form action={logoutAction} className="ml-auto">
          <button type="submit" className="inline-flex h-9 items-center gap-1.5 rounded-[10px] px-2.5 text-xs font-medium text-muted hover:bg-surface hover:text-fg" aria-label="Se déconnecter">
            <LogOut className="h-4 w-4" aria-hidden /><span>Déconnexion</span>
          </button>
        </form>
      </header>
      <main className="mx-auto w-full max-w-xl px-4 pb-[calc(env(safe-area-inset-bottom)+5.5rem)] pt-5">{children}</main>
      <MyAppTabs />
    </div>
  );
}
