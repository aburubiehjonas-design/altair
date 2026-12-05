import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Link from "next/link";
import { AltairMark } from "@/components/brand/logo";
import { ActionForm } from "@/components/ui/action-form";
import { currentTablet } from "@/lib/auth/session";
import { getQrEnabled } from "@/lib/services/clock";
import { kioskBoard } from "@/lib/services/emargement";
import { TABLET_MODE_LABEL, tabletPeople } from "@/lib/services/tablets";
import { ShiftKiosk } from "../(app)/pointeuse/borne/shift-kiosk";
import { KioskQr } from "../(app)/pointeuse/borne/qr";
import { pairAction } from "./actions";
import { HaccpLogin } from "./haccp-login";
import { CodeLogin } from "./code-login";

export const metadata: Metadata = { title: "Tablette de l'établissement" };

/**
 * Écran des tablettes de l'établissement (v0.154), sans compte connecté :
 * appairage par code, borne de pointage plein écran, ou identification par code PIN pour l'HACCP.
 */
export default async function TabletPage({ searchParams }: { searchParams: Promise<{ code?: string }> }) {
  const t = await currentTablet();
  if (!t) {
    const { code } = await searchParams;
    return (
      <main className="grid min-h-dvh place-items-center px-4 py-10">
        <div className="w-full max-w-md">
          <div className="mb-6 flex flex-col items-center text-center">
            <AltairMark className="h-16 w-16" />
            <h1 className="mt-4 text-xl font-semibold">Appairer cette tablette ou ce téléphone</h1>
            <p className="mt-2 text-sm text-muted">Dans ALTAIR, sur votre ordinateur ou votre téléphone : menu <span className="text-fg">HACCP › Tablettes et téléphones</span> (ou <span className="text-fg">Tablettes</span> pour la borne). Tapez ici le code affiché (valable 15 minutes).</p>
          </div>
          <div className="rounded-2xl border border-border bg-surface p-6 shadow-xs">
            <ActionForm action={pairAction} submit="Appairer l'appareil" pending="Vérification…" buttonClass="inline-flex h-12 w-full items-center justify-center rounded-xl bg-accent text-base font-semibold text-white disabled:opacity-50">
              <label className="block text-sm font-medium" htmlFor="code">Code d&apos;appairage</label>
              <input id="code" name="code" required autoComplete="off" autoCapitalize="characters" spellCheck={false} defaultValue={code ?? ""} maxLength={12} placeholder="K7PM-4QXT"
                className="h-14 w-full rounded-xl border border-border px-4 text-center font-mono text-2xl uppercase tracking-[0.3em] text-fg" />
            </ActionForm>
            <p className="mt-4 text-xs text-muted">La tablette reste appairée sans compte ouvert : personne ne peut aller dans la gestion depuis elle. Si un compte était connecté sur ce navigateur, il est fermé.</p>
          </div>
          <p className="mt-4 text-center text-xs text-muted"><Link href="/login" className="hover:text-fg">Se connecter avec un compte</Link></p>
        </div>
      </main>
    );
  }

  if (t.device.mode === "haccp") {
    if (t.operator) redirect("/haccp");
    // Code de l'établissement fixé : un seul pavé numérique, sans liste de salariés (v0.192).
    if (t.establishmentCode) return (
      <main className="flex min-h-dvh flex-col px-4 py-6">
        <TabletHeader title={TABLET_MODE_LABEL.haccp} name={t.device.name} establishment={t.device.establishmentName} />
        <div className="grid flex-1 place-items-center py-4"><CodeLogin establishment={t.device.establishmentName} /></div>
      </main>
    );
    const people = await tabletPeople(t.device);
    return (
      <main className="mx-auto min-h-dvh max-w-5xl px-4 py-6">
        <TabletHeader title={TABLET_MODE_LABEL.haccp} name={t.device.name} establishment={t.device.establishmentName} />
        <HaccpLogin people={people} />
      </main>
    );
  }

  const board = await kioskBoard(t.ctx, t.device.establishmentId);
  const qr = await getQrEnabled(t.ctx, t.device.establishmentId);
  return (
    <main className="mx-auto min-h-dvh max-w-[1600px] px-3 py-3" data-tablet="pointeuse">
      <TabletHeader title={TABLET_MODE_LABEL.pointeuse} name={t.device.name} establishment={t.device.establishmentName} />
      <ShiftKiosk establishmentId={t.device.establishmentId} establishmentName={board.establishment.name} initial={{ cards: board.cards, late: board.late, syncedAt: board.syncedAt }} />
      {qr && <KioskQr establishmentId={t.device.establishmentId} />}
    </main>
  );
}

function TabletHeader({ title, name, establishment }: { title: string; name: string; establishment: string }) {
  return (
    <header className="mb-3 flex items-center gap-3">
      <AltairMark className="h-9 w-9" />
      <div className="min-w-0">
        <p className="text-sm font-semibold">{title}</p>
        <p className="truncate text-xs text-muted">{establishment} · {name}</p>
      </div>
    </header>
  );
}
