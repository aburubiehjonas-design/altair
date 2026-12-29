import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import QRCode from "qrcode";
import { ArrowUpRight, ChevronDown, Globe, KeyRound, QrCode, Tablet } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { pathHidden, viewOf } from "@/lib/modules/packs";
import { hasPermission } from "@/lib/auth/permissions";
import { STORE_APPS, type StoreAppDef } from "@/lib/pwa/store-apps";
import { fr, frNode } from "@/lib/site/typo";
import { STORES, storeForUserAgent, type StoreId } from "@/lib/site/stores";
import { storeAppIcon } from "@/components/site/stores";
import { InstallSteps } from "@/components/shell/install-hint";
import { Img } from "@/components/ui/img";
import { PhoneFold } from "@/components/ui/phone-fold";
import { Card, PageHeader } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Les applications ALTAIR" };

/**
 * Aide › Applications (refaite en v0.634.9 à la demande de Jonas du 19/12/2026 : « vu que j'ai les applications sur
 * Play Store et App Store, mieux présenter et plus simple »).
 * Une carte par application des boutiques (`store-apps.json`) : à quoi elle sert, comment on s'y connecte, ses deux
 * boutons (adresses de `src/lib/site/stores.ts`, fiches vérifiées le 19/12/2026) et, sur ordinateur, un QR code
 * à scanner avec le téléphone (`/appli/<code>` ouvre la bonne boutique). L'installation par le navigateur reste en dessous.
 */

/** Pour qui, et comment se connecter (appairage par code : POINTEUSE, COMMANDE, HACCP ; compte seul : PLANNING, MARKETING). */
const USAGE: Record<string, { pour: string; connexion: "compte" | "appareil" }> = {
  planning: { pour: "Le téléphone de chaque salarié et du responsable", connexion: "compte" },
  pointeuse: { pour: "La tablette à l'entrée du personnel", connexion: "appareil" },
  haccp: { pour: "La tablette de la cuisine", connexion: "appareil" },
  commande: { pour: "Le téléphone ou la tablette de qui commande", connexion: "appareil" },
  marketing: { pour: "Le téléphone du gérant", connexion: "compte" },
};

const ORDER = ["planning", "pointeuse", "haccp", "commande", "marketing"];

function siteUrl(): string | null {
  return (
    process.env.APP_URL?.replace(/\/$/, "") ||
    (process.env.ALTAIR_DOMAIN && /^[a-z0-9.-]+$/i.test(process.env.ALTAIR_DOMAIN)
      ? `https://${process.env.ALTAIR_DOMAIN}`
      : null)
  );
}

/**
 * Sur un téléphone reconnu, un seul gros bouton : celui de sa boutique (tour 56). L'autre reste en petit, pour qui prépare
 * le téléphone d'un collègue. Sur ordinateur, et sur un iPad qui se présente comme un Mac, les deux.
 */
function StoreButtons({ app, phone }: { app: StoreAppDef; phone: StoreId | null }) {
  const mine = STORES.find((s) => s.id === phone && s.appUrl);
  if (mine)
    return (
      <div className="flex w-full items-center gap-2" data-store-mine={mine.id}>
        <a
          href={mine.appUrl!(app.bundleId)}
          target="_blank"
          rel="noopener"
          data-store-app={`${mine.id}:${app.code}`}
          aria-label={`Installer ALTAIR ${app.shortName} depuis ${mine.name}`}
          className="flex h-12 min-w-0 flex-1 items-center justify-center gap-2 rounded-btn bg-fg px-4 text-body font-semibold text-white shadow-xs hover:brightness-125"
        >
          Installer
          <ArrowUpRight className="h-4 w-4 opacity-60" aria-hidden />
        </a>
        {STORES.filter((s) => s.id !== mine.id && s.appUrl).map((s) => (
          <a
            key={s.id}
            href={s.appUrl!(app.bundleId)}
            target="_blank"
            rel="noopener"
            data-store-app={`${s.id}:${app.code}`}
            aria-label={`ALTAIR ${app.shortName} pour ${s.devices}, sur ${s.name}`}
            className="flex min-h-11 shrink-0 items-center px-2 text-sm text-muted underline underline-offset-2"
          >
            Pour {s.devices}
          </a>
        ))}
      </div>
    );
  return (
    <div className="flex flex-wrap gap-2">
      {STORES.map((s) =>
        s.appUrl ? (
          <a
            key={s.id}
            href={s.appUrl(app.bundleId)}
            target="_blank"
            rel="noopener"
            data-store-app={`${s.id}:${app.code}`}
            className="inline-flex h-12 items-center gap-2 rounded-btn bg-fg px-3.5 text-white shadow-xs hover:brightness-125"
          >
            <span className="text-left leading-none">
              <span className="block text-xs font-medium opacity-75">{s.devices}</span>
              <span className="mt-0.5 block text-sm font-semibold">{s.name}</span>
            </span>
            <ArrowUpRight className="h-3.5 w-3.5 opacity-60" aria-hidden />
          </a>
        ) : (
          <span key={s.id} className="inline-flex h-11 items-center px-1 text-sm text-muted">
            {s.name} · bientôt
          </span>
        ),
      )}
    </div>
  );
}

export default async function AppsPage() {
  const s = await requirePage();
  const team = hasPermission(s.ctx, "team.manage") && !(s.org && pathHidden("/equipe", viewOf(s.org)));
  const devicePages = [
    { perm: "clock.manage", href: "/pointeuse/appareils", label: "Pointeuse" },
    { perm: "haccp.manage", href: "/haccp/appareils", label: "HACCP" },
    { perm: "purchases.manage", href: "/achats/appareils", label: "Achats" },
  ] as const;
  const myDevicePages = devicePages.filter(
    (d) => hasPermission(s.ctx, d.perm) && !(s.org && pathHidden(d.href, viewOf(s.org))),
  );
  const base = siteUrl();
  const phone = storeForUserAgent((await headers()).get("user-agent"));
  const apps = ORDER.map((c) => STORE_APPS.find((a) => a.code === c)).filter((a): a is StoreAppDef => !!a);
  const qrs = new Map<string, string>();
  if (base)
    for (const a of apps) qrs.set(a.code, await QRCode.toString(`${base}/appli/${a.code}`, { type: "svg", margin: 1 }));

  return frNode(
    <>
      <PageHeader
        eyebrow="Aide"
        title="Les applications ALTAIR"
        meta={`${apps.length} applications, une par métier, sur l'App Store et Google Play. Téléchargez, connectez-vous, c'est prêt.`}
      />
      <div className="grid max-w-6xl gap-6">
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" aria-label="Applications à télécharger">
          {apps.map((a) => {
            const u = USAGE[a.code];
            const qr = qrs.get(a.code);
            return (
              <li key={a.code} data-store-card={a.code}>
                <Card className="flex h-full flex-col gap-3 sm:gap-4">
                  <div className="flex items-start gap-3">
                    <Img
                      src={storeAppIcon(a.code)}
                      alt=""
                      width={56}
                      height={56}
                      className="h-14 w-14 shrink-0 rounded-2xl shadow-pop"
                    />
                    <div className="min-w-0">
                      <h2 className="text-lead font-semibold leading-snug text-fg">ALTAIR {a.shortName}</h2>
                      {u && <p className="mt-0.5 text-meta text-muted">{u.pour}</p>}
                    </div>
                  </div>
                  <p className="text-sm text-muted">{a.summary}</p>
                  {u && (
                    <p className="inline-flex items-center gap-1.5 text-meta text-fg">
                      {u.connexion === "appareil" ? (
                        <>
                          <QrCode className="h-4 w-4 text-accent" aria-hidden /> Compte ou code de l&apos;appareil
                        </>
                      ) : (
                        <>
                          <KeyRound className="h-4 w-4 text-accent" aria-hidden /> Connexion avec un compte
                        </>
                      )}
                    </p>
                  )}
                  <div className="mt-auto flex items-end justify-between gap-3">
                    <StoreButtons app={a} phone={phone} />
                    {qr && (
                      <figure className="hidden shrink-0 text-center lg:block" data-store-qr={a.code}>
                        <div
                          className="h-20 w-20 rounded-lg border border-border bg-white p-1 [&_svg]:h-full [&_svg]:w-full"
                          dangerouslySetInnerHTML={{ __html: qr }}
                        />
                        <figcaption className="mt-1 text-xs leading-tight text-muted">
                          Scanner avec
                          <br />
                          le téléphone
                        </figcaption>
                      </figure>
                    )}
                  </div>
                </Card>
              </li>
            );
          })}
          {/* Sixième case de la grille : la même chose sans rien installer. */}
          <li>
            <Card className="flex h-full flex-col gap-3" data-guide="navigateur">
              <div className="flex items-start gap-3">
                <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-surface-2 text-accent">
                  <Globe className="h-6 w-6" aria-hidden />
                </span>
                <div className="min-w-0">
                  <h2 className="text-lead font-semibold leading-snug text-fg">Sans rien installer</h2>
                  <p className="mt-0.5 text-meta text-muted">Dans le navigateur du téléphone</p>
                </div>
              </div>
              <ul className="space-y-1 text-sm text-muted">
                <li>
                  Responsable : <span className="font-medium text-fg">altair.paris</span>
                </li>
                <li>
                  Salarié : <span className="font-medium text-fg">altair.paris/mon-planning</span>
                </li>
                <li>
                  Tablette : <span className="font-medium text-fg">altair.paris/tablette</span>
                </li>
              </ul>
              <details className="group mt-auto">
                <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 text-sm font-semibold text-accent">
                  Mettre l&apos;icône sur l&apos;écran d&apos;accueil
                  <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden />
                </summary>
                <div className="text-sm text-muted">
                  <InstallSteps />
                </div>
              </details>
            </Card>
          </li>
        </ul>

        {/* Au téléphone, chaque explication s'ouvre d'un toucher : on arrive ici pour télécharger une application. */}
        <div className="grid gap-4 lg:grid-cols-2">
          <PhoneFold label="Se connecter avec un compte">
            <Card data-guide="compte">
              <h2 className="mb-3 flex items-center gap-2 text-lead font-semibold">
                <KeyRound className="h-5 w-5 text-accent" aria-hidden />
                Se connecter avec un compte
              </h2>
              <ol className="list-decimal space-y-2 pl-5 text-sm">
                <li>
                  {team ? (
                    <>
                      Ouvrez l&apos;accès du salarié :{" "}
                      <Link href="/equipe" className="text-accent underline underline-offset-2">
                        Équipe
                      </Link>
                      , sa fiche, « Accès à ALTAIR ». Choisissez son mot de passe.
                    </>
                  ) : (
                    <>Votre responsable ouvre votre accès et vous donne votre mot de passe.</>
                  )}
                </li>
                <li>Dans l&apos;appli, tapez l&apos;e-mail et le mot de passe, puis touchez « Se connecter ».</li>
                <li className="text-muted">
                  Mot de passe oublié : le responsable en choisit un nouveau sur la fiche (« Changer le mot de passe »).
                </li>
              </ol>
            </Card>
          </PhoneFold>

          <PhoneFold label="Lier une tablette du restaurant">
            <Card data-guide="appareil">
              <h2 className="mb-3 flex items-center gap-2 text-lead font-semibold">
                <QrCode className="h-5 w-5 text-accent" aria-hidden />
                Lier une tablette du restaurant
              </h2>
              <p className="mb-3 text-meta text-muted">Pointeuse, HACCP et Commande : sans compte ni salarié.</p>
              <ol className="list-decimal space-y-2 pl-5 text-sm">
                <li>
                  {myDevicePages.length > 0 ? (
                    <>
                      {myDevicePages.map((d, i) => (
                        <span key={d.href}>
                          {i > 0 ? " ou " : ""}
                          <Link href={d.href} className="text-accent underline underline-offset-2">
                            {d.label}
                          </Link>
                        </span>
                      ))}{" "}
                      › Tablettes et téléphones › « Ajouter un appareil ».
                    </>
                  ) : (
                    <>Le responsable ajoute l&apos;appareil dans le module › Tablettes et téléphones.</>
                  )}{" "}
                  Un code et un QR code s&apos;affichent (15 minutes).
                </li>
                <li>Dans l&apos;appli, touchez « Relier cet appareil », puis scannez le QR code ou tapez le code.</li>
                <li>L&apos;appli s&apos;ouvre ensuite toute seule sur le restaurant.</li>
              </ol>
            </Card>
          </PhoneFold>
        </div>

        <PhoneFold label="Bons réflexes pour une tablette">
          <Card data-guide="tablette">
            <h2 className="mb-3 flex items-center gap-2 text-lead font-semibold">
              <Tablet className="h-5 w-5 text-accent" aria-hidden />
              Bons réflexes pour une tablette
            </h2>
            <ul className="grid gap-2 text-sm sm:grid-cols-2">
              <li>
                <span className="font-medium">La garder sur ALTAIR :</span> iPad, Réglages › Accessibilité › « Accès
                guidé », puis trois appuis sur le bouton du côté (ou le bouton rond). Android, Réglages › Sécurité › «
                Épinglage d&apos;application ».
              </li>
              <li>
                <span className="font-medium">Toujours allumée :</span> sur secteur, mise en veille automatique coupée.
              </li>
              <li>
                <span className="font-medium">Perdue ou remplacée :</span> dans Tablettes et téléphones, « Retirer »
                coupe l&apos;accès, « Nouveau code » la relie à nouveau.
              </li>
              <li>
                <span className="font-medium">Photos de la pointeuse :</span> réglées dans Pointeuse › Réglages, vues du
                responsable seulement, effacées après 31 jours.
              </li>
            </ul>
          </Card>
        </PhoneFold>
      </div>
    </>,
    fr,
  );
}
