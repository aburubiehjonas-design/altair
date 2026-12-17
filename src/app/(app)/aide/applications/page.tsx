import type { Metadata } from "next";
import Link from "next/link";
import { ClipboardCheck, Smartphone, Tablet, Timer } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { InstallSteps } from "@/components/shell/install-hint";
import { Card, PageHeader } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Installer ALTAIR : téléphones et tablettes" };

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span
        aria-hidden
        className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent-soft text-xs font-semibold text-accent"
      >
        {n}
      </span>
      <div className="min-w-0 flex-1 text-sm">{children}</div>
    </li>
  );
}

/** Guide pas à pas (v0.154) : l'application salarié sur chaque téléphone, la borne de pointage et la tablette HACCP. */
export default async function InstallGuidePage() {
  const s = await requirePage();
  const manager = hasPermission(s.ctx, "clock.manage") || hasPermission(s.ctx, "haccp.manage");
  const team = hasPermission(s.ctx, "team.manage");
  return (
    <>
      <PageHeader
        eyebrow="Aide"
        title="Installer ALTAIR sur les téléphones et les tablettes"
        description="ALTAIR s'installe depuis le navigateur, sans passer par l'App Store ni le Play Store : une icône sur l'écran d'accueil, plein écran, notifications. Rien à payer en plus."
      />
      <div className="grid max-w-5xl gap-4">
        <Card data-guide="telephone">
          <h2 className="mb-1 flex items-center gap-2 text-base font-semibold">
            <Smartphone className="h-5 w-5 text-accent" aria-hidden />
            1. L&apos;application « Mon planning » sur le téléphone de chaque salarié
          </h2>
          <p className="mb-4 text-sm text-muted">
            Le salarié voit son planning de la semaine et ses documents (contrat, fiches de paie), et il peut envoyer un
            document (arrêt maladie…). Rien d&apos;autre : ni collègues, ni messages.
          </p>
          <ol className="space-y-3">
            <Step n={1}>
              {team ? (
                <>
                  Le responsable ouvre l&apos;accès :{" "}
                  <Link href="/equipe" className="text-accent underline underline-offset-2">
                    Équipe
                  </Link>
                  , fiche du salarié, onglet « Planification et accès », case « Mon planning », et il choisit le mot de
                  passe du salarié (12 caractères au moins).{" "}
                </>
              ) : (
                <>Votre responsable ouvre votre accès depuis votre fiche salarié et vous donne votre mot de passe. </>
              )}
              Le salarié se connecte avec son e-mail et ce mot de passe.
            </Step>
            <Step n={2}>
              Sur son téléphone, il ouvre <span className="font-mono">altair.paris/mon-planning</span> et se connecte.
            </Step>
            <Step n={3}>
              <span className="font-medium">
                Ajouter l&apos;icône « Mon planning » sur l&apos;écran d&apos;accueil :
              </span>
              <div className="mt-2">
                <InstallSteps />
              </div>
            </Step>
            <Step n={4}>
              Mot de passe oublié : le responsable en choisit un nouveau sur la fiche du salarié (« Changer le mot de
              passe »).
            </Step>
          </ol>
        </Card>

        <Card data-guide="borne">
          <h2 className="mb-1 flex items-center gap-2 text-base font-semibold">
            <Timer className="h-5 w-5 text-accent" aria-hidden />
            2. La borne de pointage (tablette à l&apos;entrée du personnel)
          </h2>
          <p className="mb-4 text-sm text-muted">
            Chaque salarié touche la carte de son shift du jour, « Commencer mon shift » ou « Terminer mon shift », puis
            il signe au doigt, avec une photo de temps en temps selon votre réglage : pas de code à retenir. Sans
            réseau, les pointages sont gardés et envoyés au retour (à valider). Le salarié peut aussi scanner le QR code
            de la borne avec son téléphone.
          </p>
          <ol className="space-y-3">
            <Step n={1}>
              {manager ? (
                <>
                  Ajouter les salariés dans{" "}
                  <Link href="/equipe" className="text-accent underline underline-offset-2">
                    Équipe
                  </Link>{" "}
                  :{" "}
                </>
              ) : null}
              chacun a sa carte sur la borne, sans code à retenir.
            </Step>
            <Step n={2}>
              {manager ? (
                <>
                  <Link href="/pointeuse/appareils" className="text-accent underline underline-offset-2">
                    Pointeuse › Tablettes et téléphones
                  </Link>
                  , « Ajouter un appareil ».{" "}
                </>
              ) : (
                <>Le responsable ajoute la tablette dans Pointeuse › Tablettes et téléphones. </>
              )}
              Un code de 8 caractères et un QR code s&apos;affichent (valables 15 minutes).
            </Step>
            <Step n={3}>
              Sur la tablette, ouvrir <span className="font-mono">altair.paris/tablette</span> (ou scanner le QR code
              avec l&apos;appareil photo) et taper le code. Aucun compte n&apos;est ouvert sur la tablette.
            </Step>
            <Step n={4}>
              Ajouter l&apos;icône sur l&apos;écran d&apos;accueil de la tablette (iPad : Safari, Partager, « Sur
              l&apos;écran d&apos;accueil » ; Android : Chrome, menu ⋮, « Installer l&apos;application ») : elle
              s&apos;ouvre en plein écran.
            </Step>
            <Step n={5}>
              <span className="font-medium">Verrouiller la tablette sur ALTAIR :</span> iPad : Réglages, Accessibilité,
              « Accès guidé », puis triple clic sur le bouton latéral dans ALTAIR. Android : Réglages, Sécurité, «
              Épinglage d&apos;application », puis épingler ALTAIR. Désactiver la mise en veille automatique et laisser
              la tablette sur secteur.
            </Step>
            <Step n={6}>
              La borne fait signer à chaque pointage. La photo se règle dans Pointeuse › Réglages : jamais, au hasard
              (conseillé par la CNIL) ou à chaque fois. La photo (aucune reconnaissance faciale) et la signature sont
              visibles du responsable seulement et effacées après 31 jours. Informez l&apos;équipe avant (note de
              service).
            </Step>
          </ol>
        </Card>

        <Card data-guide="haccp">
          <h2 className="mb-1 flex items-center gap-2 text-base font-semibold">
            <ClipboardCheck className="h-5 w-5 text-accent" aria-hidden />
            3. La tablette HACCP (en cuisine)
          </h2>
          <p className="mb-4 text-sm text-muted">
            La tablette n&apos;ouvre que l&apos;HACCP de l&apos;établissement, directement, sans code ni salarié :
            relevés de température, réceptions, nettoyage, listes de contrôle, huiles, traçabilité. Chaque relevé porte
            le nom de la tablette.
          </p>
          <ol className="space-y-3">
            <Step n={1}>
              {manager ? (
                <>
                  <Link href="/haccp/appareils" className="text-accent underline underline-offset-2">
                    HACCP › Tablettes et téléphones
                  </Link>
                  , « Ajouter un appareil ».{" "}
                </>
              ) : (
                <>Le responsable ajoute la tablette dans HACCP › Tablettes et téléphones. </>
              )}
              Puis, sur la tablette, comme la borne : <span className="font-mono">altair.paris/tablette</span> (ou le QR
              code), le code, l&apos;icône, l&apos;accès guidé.
            </Step>
            <Step n={2}>
              La tablette s&apos;ouvre ensuite toute seule sur l&apos;HACCP. Pour une tablette Achats (commandes,
              réceptions, inventaire), même chose depuis Achats › Tablettes et téléphones.
            </Step>
          </ol>
        </Card>

        <Card>
          <h2 className="mb-1 flex items-center gap-2 text-base font-semibold">
            <Tablet className="h-5 w-5 text-accent" aria-hidden />
            Tablette perdue, volée ou remplacée
          </h2>
          <p className="text-sm text-muted">
            Dans Tablettes : « Retirer » coupe l&apos;accès tout de suite ; « Réappairer » donne un nouveau code pour la
            tablette de remplacement (l&apos;ancienne est déconnectée).
          </p>
        </Card>
      </div>
    </>
  );
}
