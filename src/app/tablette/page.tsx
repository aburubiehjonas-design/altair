import { ClearOfflineCopy } from "@/components/pwa/offline-planning";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Link from "next/link";
import { AltairMark } from "@/components/brand/logo";
import { ActionForm } from "@/components/ui/action-form";
import { currentTablet, tabletStopped } from "@/lib/auth/session";
import { getQrEnabled } from "@/lib/services/team/clock-qr";
import { kioskBoard } from "@/lib/services/team/emargement";
import { TABLET_HOME, TABLET_MODE_LABEL } from "@/lib/services/account/tablets";
import { ShiftKiosk } from "../(app)/pointeuse/borne/shift-kiosk";
import { ANCIENNES_ACTIONS } from "../(app)/pointeuse/borne/compat";
import { KioskQr } from "../(app)/pointeuse/borne/qr";
import { pairAction } from "./actions";
import { QrScanner } from "@/components/scan/qr-scanner";
import { DeviceLogout } from "@/components/shell/device-logout";
import { headers } from "next/headers";
import { storeAppFromUserAgent, storeAppPairingMode } from "@/lib/pwa/store-apps";
import { CURRENT_RELEASE } from "@/lib/releases";
import { KeepAwake } from "@/components/pwa/keep-awake";
import { StoreAppUpdate } from "@/components/shell/store-app-update";
import { StoreAppFiles } from "@/components/shell/store-app-files";

export const metadata: Metadata = { title: "Tablette de l'établissement" };

/**
 * Écran des tablettes de l'établissement (v0.154), sans compte connecté :
 * appairage par code, borne de pointage plein écran, ou HACCP de l'établissement (sans code depuis le 05/12/2026).
 */
export default async function TabletPage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string; deconnecte?: string; retire?: string }>;
}) {
  const t = await currentTablet();
  const { code, deconnecte, retire } = await searchParams;
  // Applications des stores (v0.343) : POINTEUSE, COMMANDE et HACCP s'appairent ; PLANNING et MARKETING se connectent
  // seulement avec le compte du salarié.
  const storeApp = storeAppFromUserAgent((await headers()).get("user-agent"));
  if (storeApp && !storeAppPairingMode(storeApp) && !t) redirect("/login");
  // Code d'appairage reçu (QR code scanné) : le formulaire s'affiche même si le téléphone est déjà appairé à un autre
  // module, pour ajouter ce module à côté (v0.253) ; avant, le téléphone repartait sur son premier module.
  if (!t || code) {
    return (
      <main
        data-auth
        className="grid min-h-dvh place-items-center bg-canvas px-5 pb-[calc(env(safe-area-inset-bottom)+2.5rem)] pt-[calc(var(--encoche-haut,env(safe-area-inset-top))+2.5rem)]"
      >
        <div className="w-full max-w-md">
          <div className="mb-8 flex flex-col items-center text-center">
            <AltairMark className="h-11 w-11" />
            <h1 className="mt-6 text-2xl font-semibold tracking-[-0.02em]">Relier cet appareil</h1>
            <p className="mt-1.5 text-sm text-muted">
              Pour un appareil partagé du restaurant, sans compte personnel. Un responsable crée le code dans{" "}
              <span className="text-fg">
                {storeApp
                  ? PAIRING_PLACE[storeApp.code]
                  : "Tablettes et téléphones du module (HACCP, Pointeuse ou Achats)"}
              </span>
              , valable 15 minutes.
            </p>
          </div>
          {/* Appareil déconnecté : la réception commencée (et toute page gardée) ne se montre pas à la personne suivante. */}
          {(deconnecte === "1" || retire) && <ClearOfflineCopy />}
          {deconnecte === "1" && (
            <p role="status" className="mb-4 rounded-xl border border-border bg-surface px-4 py-3 text-center text-sm">
              Appareil déconnecté. Reliez-le à nouveau ou connectez-vous avec votre compte.
            </p>
          )}
          {retire && deconnecte !== "1" && (
            <p
              role="status"
              data-appareil-retire
              className="mb-4 rounded-xl border border-border bg-surface px-4 py-3 text-center text-sm"
            >
              Cet appareil n&apos;est plus relié au restaurant. Un responsable peut le remettre en service ou donner un
              nouveau code.
              {retire === "haccp" &&
                " Les relevés gardés sans réseau sur cet appareil ne sont pas perdus : ils partiront dès que l'appareil sera relié."}
            </p>
          )}
          <div>
            <ActionForm
              action={pairAction}
              submit="Relier l'appareil"
              pending="Vérification…"
              buttonClass="inline-flex h-12 w-full items-center justify-center rounded-btn bg-accent text-base font-semibold text-white disabled:opacity-50"
            >
              <QrScanner />
              <label className="block pt-1 text-sm font-medium" htmlFor="code">
                Ou tapez le code
              </label>
              <input
                id="code"
                name="code"
                required
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                defaultValue={code ?? ""}
                maxLength={12}
                placeholder="XXXX-XXXX"
                className="h-14 w-full rounded-btn border border-border px-4 text-center font-mono text-2xl uppercase tracking-[0.3em] text-fg"
              />
            </ActionForm>
            <p className="mt-4 text-center text-xs text-muted">
              L&apos;appareil reste relié sans compte ouvert : personne ne peut aller dans la gestion depuis lui. Si un
              compte était connecté sur ce navigateur, il est fermé.
            </p>
          </div>
          <p className="mt-4 text-center text-xs text-muted">
            <Link href="/login" className="hover:text-fg">
              Se connecter avec un compte
            </Link>
          </p>
        </div>
      </main>
    );
  }

  // Tablette ou téléphone HACCP ou Achats : ouvert directement sur son module, sans code ni salarié (v0.196, v0.202).
  if (await tabletStopped(t)) redirect("/acces-arrete");
  if (t.device.mode !== "pointeuse") redirect(TABLET_HOME[t.device.mode]);

  const board = await kioskBoard(t.ctx, t.device.establishmentId);
  const qr = await getQrEnabled(t.ctx, t.device.establishmentId);
  return (
    <main
      className="mx-auto min-h-dvh max-w-[1600px] px-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-[calc(var(--encoche-haut,env(safe-area-inset-top))+0.75rem)]"
      data-tablet="pointeuse"
    >
      {/* R1-01 (audit applis tour 1, v0.776) : la borne de l'appli POINTEUSE vit ici, hors de la mise en page des
          modules : elle voit aussi « Mettez à jour » et enregistre la copie hors ligne (démarrage sans réseau). */}
      {/* L'écran de la borne reste allumé, comme celui des tablettes HACCP et Achats (il s'éteignait tout seul). */}
      <KeepAwake />
      {storeApp && <StoreAppUpdate />}
      {storeApp && <StoreAppFiles />}
      <TabletHeader
        title={TABLET_MODE_LABEL.pointeuse}
        name={t.device.name}
        establishment={t.device.establishmentName}
        action={
          <DeviceLogout
            mode="pointeuse"
            deviceName={t.device.name}
            establishment={t.device.establishmentName}
            moduleLabel="la pointeuse"
          />
        }
      />
      <ShiftKiosk
        establishmentId={t.device.establishmentId}
        establishmentName={board.establishment.name}
        initial={{ cards: board.cards, day: board.day, syncedAt: board.syncedAt, photoMode: board.photoMode }}
        version={CURRENT_RELEASE.version}
        compat={ANCIENNES_ACTIONS}
        device
      />
      {qr && <KioskQr establishmentId={t.device.establishmentId} />}
    </main>
  );
}

/** Où le responsable crée le code, par application des stores. */
const PAIRING_PLACE: Record<string, string> = {
  pointeuse: "Pointeuse › Tablettes et téléphones",
  haccp: "HACCP › Tablettes et téléphones",
  commande: "Achats › Tablettes et téléphones",
};

function TabletHeader({
  title,
  name,
  establishment,
  action,
}: {
  title: string;
  name: string;
  establishment: string;
  action?: React.ReactNode;
}) {
  return (
    <header className="mb-3 flex items-center gap-3">
      <AltairMark className="h-9 w-9 shrink-0" />
      <div className="min-w-0 flex-1">
        <h1 className="text-sm font-semibold">{title}</h1>
        <p className="truncate text-xs text-muted">
          {establishment} · {name}
        </p>
      </div>
      {action}
    </header>
  );
}
