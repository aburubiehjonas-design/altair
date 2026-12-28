import {
  COMMITMENT_MONTHS,
  GROUP_DISCOUNT_PERCENT,
  GROUP_MIN_ESTABLISHMENTS,
  LAUNCH_MONTHS,
  LAUNCH_PLACES,
  TRIAL_MONTHS,
  VAT_PERCENT,
  monthQuote,
  priceLabel,
} from "@/lib/billing/pricing";
import { ADDED_PLACE_DAYS, COLLECT_DAY, ISSUE_DAY, NOTICE_DAYS } from "@/lib/billing/calendar";
import { GRACE_DAYS } from "@/lib/billing/state";
import { EDITOR } from "@/lib/site/legal";

/** Article 4 des CGU quand l'offre payante est visible : prix, essai, engagement et prélèvement. Prix et délais viennent du code. */
export function ArticlePrix() {
  return (
    <ul data-cgu-prix>
      <li>
        <strong>Offre de lancement</strong> : les {LAUNCH_PLACES} premiers restaurants inscrits utilisent ALTAIR
        gratuitement pendant {LAUNCH_MONTHS} mois. La place est acquise quand l&apos;adresse e-mail du compte est
        confirmée, dans la limite des places restantes affichées sur le site. Les restaurants inscrits avant
        l&apos;entrée en vigueur de cet article reçoivent aussi ces {LAUNCH_MONTHS} mois, à compter de l&apos;e-mail qui
        leur annonce l&apos;offre.
      </li>
      <li>
        <strong>Essai gratuit</strong> : les restaurants inscrits ensuite ont {TRIAL_MONTHS} mois d&apos;essai gratuit.
        Aucun moyen de paiement n&apos;est demandé pour l&apos;offre de lancement ni pour l&apos;essai.
      </li>
      <li>
        <strong>Une seule période gratuite par entreprise</strong> : l&apos;offre de lancement et l&apos;essai ne se
        cumulent pas et ne recommencent pas. Un nouveau compte ouvert pour la même entreprise (même SIREN) ou le même
        restaurant reprend la date de fin du premier. L&apos;éditeur corrige à la demande une erreur, par exemple pour
        un restaurant qui a changé de propriétaire.
      </li>
      <li>
        <strong>Prix</strong> : {priceLabel(monthQuote().ht)} hors taxes par restaurant et par mois, tous les modules
        compris, soit {priceLabel(monthQuote().ttc)} avec la TVA de {VAT_PERCENT} %. Un établissement créé dans ALTAIR
        correspond à un seul lieu : gérer plusieurs restaurants dans un seul établissement est un manquement (article
        20).
      </li>
      <li>
        <strong>Tarif groupe</strong> : dès que {GROUP_MIN_ESTABLISHMENTS} restaurants d&apos;un même compte sont
        abonnés, une remise de {GROUP_DISCOUNT_PERCENT} % s&apos;applique automatiquement à chaque facture émise
        ensuite. Elle prend fin quand il n&apos;en reste qu&apos;un.
      </li>
      <li>
        <strong>Souscription</strong> : le propriétaire du compte s&apos;abonne dans Réglages, Abonnement. Il indique
        l&apos;IBAN de sa société, lit les conditions et le mandat de prélèvement, puis signe en ligne. Le document
        signé précise le prix, les dates et le premier paiement ; il est envoyé par e-mail. Chaque restaurant a son
        abonnement et sa facture, au nom de sa société. Le membre indique le SIREN exact de chaque société.
      </li>
      <li>
        <strong>Engagement d&apos;un an</strong> : l&apos;abonnement est conclu pour {COMMITMENT_MONTHS} mois à partir
        du premier jour payant, plus la fin du mois en cours s&apos;il a déjà commencé. Il reprend ensuite pour{" "}
        {COMMITMENT_MONTHS} mois à chaque échéance. L&apos;éditeur le rappelle par e-mail environ deux mois avant ; si
        ce rappel n&apos;est pas parti à temps, l&apos;abonnement continue seulement de mois en mois.
      </li>
      <li>
        <strong>Arrêt</strong> : le membre demande l&apos;arrêt en ligne, sans motif ni frais, jusqu&apos;à un mois
        avant l&apos;échéance. L&apos;accès et les paiements continuent jusqu&apos;à la fin de l&apos;engagement en
        cours. Le membre peut arrêter sans attendre, et sans rien devoir pour la suite, si l&apos;éditeur cesse le
        service ou manque gravement à ses obligations.
      </li>
      <li>
        <strong>Paiement d&apos;avance</strong> : chaque mois se paie avant de commencer, par prélèvement SEPA fait par{" "}
        {EDITOR.name}. La facture part le {ISSUE_DAY} et le prélèvement a lieu le {COLLECT_DAY}, ou le premier jour
        ouvré suivant, pour le mois d&apos;après. Le membre est prévenu par e-mail au moins {NOTICE_DAYS} jours avant.
        Un premier mois demandé trop tard pour le prélèvement, ou un prélèvement refusé, se règle par virement.
      </li>
      <li>
        <strong>Remboursement d&apos;un prélèvement</strong> : le membre peut demander à sa banque le remboursement dans
        les huit semaines qui suivent le débit. La somme reste due si le service a été fourni. Un membre qui n&apos;est
        pas d&apos;accord avec une facture écrit d&apos;abord à l&apos;éditeur.
      </li>
      <li>
        <strong>Sans paiement, pas d&apos;accès</strong> : l&apos;accès du compte se ferme le premier jour du mois
        impayé, ou tout de suite si ce mois a commencé. Le membre est prévenu par e-mail. Rien n&apos;est effacé, les
        données restent téléchargeables et l&apos;accès rouvre dès que le paiement est reçu. Les mois de
        l&apos;engagement restent dus, et une dette se règle avant de reprendre un abonnement, même avec un nouveau
        compte de la même entreprise.
      </li>
      <li>
        <strong>Retard</strong> : toute somme en retard porte intérêt à trois fois le taux d&apos;intérêt légal, et une
        indemnité forfaitaire de 40 € pour frais de recouvrement est due (Code de commerce, art. L441-10 et D441-5).
        Aucun escompte n&apos;est accordé pour paiement anticipé.
      </li>
      <li>
        <strong>Restaurant ajouté</strong> : quand un compte est abonné, chaque restaurant ajouté doit l&apos;être
        aussi. Le membre a {GRACE_DAYS} jours pour l&apos;abonner ou le supprimer, et toujours au moins jusqu&apos;à la
        fin de sa période gratuite, puis l&apos;accès du compte se ferme. Supprimer puis recréer un restaurant ne fait
        pas repartir ce délai. Si le compte est à jour, le premier virement de ce restaurant se règle dans les{" "}
        {ADDED_PLACE_DAYS} jours.
      </li>
      <li>
        <strong>Factures</strong> : elles sont envoyées par e-mail sous forme électronique, et le membre accepte ce
        format. Au plus tard à la date fixée par la loi, elles lui sont aussi transmises par une plateforme agréée par
        l&apos;État.
      </li>
      <li>
        <strong>Fin de la période gratuite</strong> : la période gratuite se termine toujours avec un mois. Le membre
        est prévenu par e-mail avant la fin. Sans abonnement à cette date, l&apos;accès de son équipe se ferme et rien
        n&apos;est facturé. Les envois, publications et synchronisations automatiques s&apos;arrêtent avec l&apos;accès.
        Le propriétaire peut encore se connecter pour s&apos;abonner, télécharger ses données ou fermer son compte.
        L&apos;éditeur garde les données au moins 90 jours après la fermeture de l&apos;accès, puis peut fermer le
        compte après un préavis de 30 jours par e-mail.
      </li>
      <li>
        <strong>Changement de prix</strong> : un nouveau prix ne change pas un engagement en cours. Il s&apos;applique à
        la reprise suivante, s&apos;il a été annoncé avec le rappel. Le membre qui le refuse demande l&apos;arrêt avant
        l&apos;échéance.
      </li>
    </ul>
  );
}

/** Article 4 tant que l'offre est masquée (porteur, 28/12/2026) : rien n'est facturé, aucune promesse pour toujours. */
export function ArticleSansPaiement() {
  return (
    <p data-cgu-sans-paiement>
      L&apos;utilisation d&apos;ALTAIR ne donne lieu aujourd&apos;hui à aucune facturation, et aucun moyen de paiement
      n&apos;est demandé. L&apos;éditeur peut rendre ALTAIR payant, en tout ou partie, y compris pour les comptes déjà
      ouverts. Le prix et sa date d&apos;entrée en vigueur sont annoncés au membre au moins 30 jours à l&apos;avance.
      Rien n&apos;est facturé sans son accord. Le membre qui n&apos;accepte pas ce prix peut, avant cette date,
      télécharger ses données et fermer son compte sans frais. Aucune somme n&apos;est due pour la période antérieure.
    </p>
  );
}
