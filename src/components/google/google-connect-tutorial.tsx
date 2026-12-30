import { Badge, Card, CardTitle } from "@/components/ui/primitives";

const primary =
  "inline-flex h-11 items-center rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong lg:h-10";

/**
 * Tutoriel « Relier votre fiche Google » (v0.280, demande du porteur) : pas à pas pour le restaurant, affiché tant que le
 * compte Google n'est pas relié ou que la fiche n'est pas choisie, puis masqué. Sans application Google d'ALTAIR déclarée,
 * il annonce la connexion « bientôt disponible » (aucun bouton inutilisable).
 */
export function GoogleConnectTutorial({
  available,
  canConnect,
  connectHref,
  step,
}: {
  available: boolean;
  canConnect: boolean;
  connectHref: string;
  step: "account" | "location";
}) {
  const done = (n: number) => (step === "location" && n <= 3 ? " text-muted line-through" : "");
  return (
    <Card data-google-tutorial={step}>
      <CardTitle hint="Gratuit. Le compte Google qui gère la fiche de votre établissement se relie une seule fois ; ce guide disparaît ensuite.">
        Relier votre fiche Google
      </CardTitle>
      {!available && (
        <div className="mb-3">
          <Badge tone="warning">Bientôt disponible : ALTAIR finalise son accès chez Google</Badge>
        </div>
      )}
      <ol className="mb-4 list-decimal space-y-2 pl-5 text-sm">
        <li className={done(1)}>
          <strong>Avoir une fiche Google</strong> pour l&apos;établissement : cherchez son nom sur Google Maps. Pas de
          fiche ? Créez-la sur{" "}
          <a
            className="font-semibold text-accent underline"
            href="https://business.google.com/create"
            target="_blank"
            rel="noreferrer"
          >
            business.google.com
          </a>{" "}
          (nom, adresse, catégorie «&nbsp;Restaurant&nbsp;»).
        </li>
        <li className={done(2)}>
          <strong>Être propriétaire de la fiche</strong> : si Google affiche «&nbsp;Vous êtes le propriétaire de cet
          établissement ?&nbsp;», cliquez dessus et validez (code par SMS, appel, e-mail ou courte vidéo selon ce que
          propose Google). La validation peut prendre quelques jours.
        </li>
        <li className={done(3)}>
          <strong>Se connecter avec Google</strong> : cliquez sur le bouton ci-dessous, choisissez le compte Google qui
          gère la fiche et acceptez «&nbsp;gérer vos fiches d&apos;établissement&nbsp;». Vous revenez ici
          automatiquement.
        </li>
        <li>
          <strong>Choisir la fiche</strong> de chaque établissement dans la liste qui apparaît. Vos avis arrivent alors
          tout seuls, et les réponses et actualités suivent vos réglages (rien n&apos;est publié sans votre accord).
        </li>
      </ol>
      {step === "account" && available && canConnect && (
        <a href={connectHref} className={primary} data-google-connect>
          Se connecter avec Google
        </a>
      )}
      {step === "account" && available && !canConnect && (
        <p className="text-sm text-muted">Un propriétaire ou un administrateur du compte peut relier Google.</p>
      )}
    </Card>
  );
}
