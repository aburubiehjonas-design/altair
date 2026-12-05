import type { Metadata } from "next";
import Link from "next/link";
import { ClipboardCheck, Smartphone, Tablet, Timer } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { InstallButton, InstallSteps } from "@/components/shell/install-hint";
import { Card, PageHeader } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Installer ALTAIR : téléphones et tablettes" };

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span aria-hidden className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent-soft text-xs font-semibold text-accent">{n}</span>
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
      <PageHeader eyebrow="Aide" title="Installer ALTAIR sur les téléphones et les tablettes"
        description="ALTAIR s'installe depuis le navigateur, sans passer par l'App Store ni le Play Store : une icône sur l'écran d'accueil, plein écran, notifications. Rien à payer en plus." />
      <div className="grid max-w-5xl gap-4">
        <Card data-guide="telephone">
          <h2 className="mb-1 flex items-center gap-2 text-base font-semibold"><Smartphone className="h-5 w-5 text-accent" aria-hidden />1. L&apos;application salarié sur le téléphone de chacun</h2>
          <p className="mb-4 text-sm text-muted">Chaque salarié voit son planning, ses documents (bulletins, contrats à signer), pointe, reçoit les messages de l&apos;équipe et du staff.</p>
          <ol className="space-y-3">
            <Step n={1}>{team ? <>Le responsable ouvre l&apos;accès : <Link href="/equipe" className="text-accent hover:underline">Équipe</Link>, fiche du salarié, « Accès salarié » (cocher « Espace salarié », et « HACCP » ou « RH et planning » si besoin). Pour plusieurs salariés d&apos;un coup : cochez-les dans la liste de l&apos;équipe. </> : <>Votre responsable ouvre votre accès depuis votre fiche salarié. </>}Le salarié reçoit un e-mail pour choisir son mot de passe.</Step>
            <Step n={2}>Sur son téléphone, il ouvre le lien de l&apos;e-mail puis se connecte.</Step>
            <Step n={3}><span className="font-medium">Ajouter l&apos;icône sur l&apos;écran d&apos;accueil :</span><div className="mt-2"><InstallSteps /></div><div className="mt-3"><InstallButton /></div></Step>
            <Step n={4}>Dans <Link href="/notifications" className="text-accent hover:underline">Notifications</Link>, activer les notifications sur ce téléphone (planning publié, message reçu, document à signer). Sur iPhone, il faut d&apos;abord ajouter l&apos;icône (étape 3).</Step>
          </ol>
        </Card>

        <Card data-guide="borne">
          <h2 className="mb-1 flex items-center gap-2 text-base font-semibold"><Timer className="h-5 w-5 text-accent" aria-hidden />2. La borne de pointage (tablette à l&apos;entrée du personnel)</h2>
          <p className="mb-4 text-sm text-muted">Chaque salarié touche la carte de son shift du jour, « Commencer mon shift » ou « Terminer mon shift », puis la borne le prend en photo (3, 2, 1) et il signe au doigt : pas de code à retenir. Sans réseau, les pointages sont gardés et envoyés au retour (à valider). Le salarié peut aussi scanner le QR code de la borne avec son téléphone.</p>
          <ol className="space-y-3">
            <Step n={1}>{manager ? <>Créer les codes PIN : <Link href="/pointeuse/codes" className="text-accent hover:underline">Pointeuse, Codes PIN</Link> (4 à 6 chiffres, à donner de vive voix). </> : <>Le responsable crée un code PIN pour chaque salarié. </>}C&apos;est le même code pour la tablette HACCP.</Step>
            <Step n={2}>{manager ? <><Link href="/tablettes" className="text-accent hover:underline">Tablettes</Link>, « Ajouter une tablette », usage « Borne de pointage ». </> : <>Le responsable ajoute la tablette dans le menu Tablettes. </>}Un code de 8 caractères et un QR code s&apos;affichent (valables 15 minutes).</Step>
            <Step n={3}>Sur la tablette, ouvrir <span className="font-mono">altair.klencio.fr/tablette</span> (ou scanner le QR code avec l&apos;appareil photo) et taper le code. Aucun compte n&apos;est ouvert sur la tablette.</Step>
            <Step n={4}>Ajouter l&apos;icône sur l&apos;écran d&apos;accueil de la tablette (iPad : Safari, Partager, « Sur l&apos;écran d&apos;accueil » ; Android : Chrome, menu ⋮, « Installer l&apos;application ») : elle s&apos;ouvre en plein écran.</Step>
            <Step n={5}><span className="font-medium">Verrouiller la tablette sur ALTAIR :</span> iPad : Réglages, Accessibilité, « Accès guidé », puis triple clic sur le bouton latéral dans ALTAIR. Android : Réglages, Sécurité, « Épinglage d&apos;application », puis épingler ALTAIR. Désactiver la mise en veille automatique et laisser la tablette sur secteur.</Step>
            <Step n={6}>La borne prend une photo et fait signer à chaque pointage, c&apos;est obligatoire. La photo (aucune reconnaissance faciale) et la signature sont visibles du responsable seulement et effacées après 31 jours. Informez l&apos;équipe avant (note de service).</Step>
          </ol>
        </Card>

        <Card data-guide="haccp">
          <h2 className="mb-1 flex items-center gap-2 text-base font-semibold"><ClipboardCheck className="h-5 w-5 text-accent" aria-hidden />3. La tablette HACCP (en cuisine)</h2>
          <p className="mb-4 text-sm text-muted">La tablette n&apos;ouvre que les modules choisis (HACCP seul, ou cuisine : HACCP, commandes, stocks, inventaires, fiches techniques, réception ; bar ; manager : réservations, groupes, checklists, maintenance, planning, validation des pointages). Chaque action porte le nom du salarié identifié, qui n&apos;y voit que ce que ses propres droits permettent.</p>
          <ol className="space-y-3">
            <Step n={1}>Chaque salarié qui fait des relevés a un accès ALTAIR (étape 1, case « HACCP » cochée) et un code à 4 chiffres : fixé par le responsable dans Pointeuse › Codes PIN, ou choisi par le salarié dans Mon profil si vous l&apos;avez permis.</Step>
            <Step n={2}>{manager ? <><Link href="/tablettes" className="text-accent hover:underline">Tablettes</Link>, « Ajouter une tablette », usage « Tablette de service », modèle « Tablette HACCP seule » ou « Tablette cuisine » (vous cochez les modules affichés). </> : <>Le responsable ajoute la tablette dans le menu Tablettes et choisit ses modules. </>}Puis, sur la tablette, comme la borne : <span className="font-mono">altair.klencio.fr/tablette</span>, le code, l&apos;icône, l&apos;accès guidé.</Step>
            <Step n={3}>Pour un relevé : toucher son nom, taper son code PIN, faire le relevé, puis « Terminer ». Sans toucher l&apos;écran pendant 3 minutes, la tablette se referme seule.</Step>
          </ol>
        </Card>

        <Card>
          <h2 className="mb-1 flex items-center gap-2 text-base font-semibold"><Tablet className="h-5 w-5 text-accent" aria-hidden />Tablette perdue, volée ou remplacée</h2>
          <p className="text-sm text-muted">Dans Tablettes : « Révoquer » coupe l&apos;accès tout de suite, même si la tablette revient en ligne plus tard ; « Réappairer » donne un nouveau code pour la tablette de remplacement (l&apos;ancienne est déconnectée).</p>
        </Card>
      </div>
    </>
  );
}
