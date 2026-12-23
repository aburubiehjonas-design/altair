import type { Metadata } from "next";
import { LegalPage, Value } from "@/components/legal/legal-page";
import {
  ALL_MODULES_PRICE_CENTS,
  GROUP_DISCOUNT_PERCENT,
  GROUP_MIN_ESTABLISHMENTS,
  LAUNCH_MONTHS,
  LAUNCH_PLACES,
  MODULE_PRICE_CENTS,
  TRIAL_MONTHS,
  priceCents,
} from "@/lib/billing/pricing";
import { GRACE_DAYS, SHORT_GRACE_DAYS } from "@/lib/billing/state";
import { EDITOR } from "@/lib/site/legal";

export const metadata: Metadata = {
  title: "Conditions générales d'utilisation",
  description:
    "Conditions d'utilisation d'ALTAIR, logiciel de gestion de restaurant : compte, données, disponibilité, responsabilité.",
  alternates: { canonical: "/cgu" },
};

/** CGU (v0.412, audit REG-003 ; v0.605 : éditeur seul interlocuteur, statut d'hébergeur, garantie du client, plafond) : alignées sur le service réel (aucune facturation à l'époque, compte actif tout de suite, export et suppression). v0.689 : plus de promesse de gratuité (demande du porteur du 20/12), § 4 Prix réécrit. v0.742 : propriété renforcée, retours des membres, usages interdits, confidentialité, marque, manquements, accord complet, tribunal (art. 13 à 22), documents RH, RGPD, force majeure. v0.887 : offre payante (art. 4 Prix, essai et paiement, art. 12 et 19), « membre » au lieu de « client » (décisions du porteur du 21/12). */
export default function CguPage() {
  return (
    <LegalPage title="Conditions générales d'utilisation d'ALTAIR">
      <section>
        <h2>1. Objet</h2>
        <p>
          ALTAIR est une plateforme d&apos;entraide entre restaurants : un outil en ligne mis à disposition tel quel,
          pour gérer un restaurant (hygiène, équipe et planning, pointage, achats et stocks, communication). Les membres
          l&apos;utilisent en toute autonomie. Ces conditions s&apos;appliquent au restaurant qui crée un compte (« le
          membre ») et aux personnes qu&apos;il invite. Créer un compte ou utiliser ALTAIR vaut acceptation de ces
          conditions.
        </p>
      </section>
      <section>
        <h2>2. Éditeur, seul interlocuteur</h2>
        <p>
          ALTAIR est édité par la société {EDITOR.name}, voir les{" "}
          <a href="/mentions-legales" className="text-accent hover:underline">
            mentions légales
          </a>
          . Contact : <Value v={EDITOR.email} what="e-mail de contact" />. Le contrat est conclu avec la société{" "}
          {EDITOR.name} seule : ses dirigeants, associés et membres de l&apos;équipe ALTAIR n&apos;y sont pas parties à
          titre personnel.
        </p>
      </section>
      <section>
        <h2>3. Réservé aux professionnels</h2>
        <p>
          ALTAIR est destiné aux restaurants et à leurs équipes, pour leur activité professionnelle. Il n&apos;est pas
          proposé aux consommateurs.
        </p>
      </section>
      <section>
        <h2>4. Prix, essai et paiement</h2>
        <ul data-cgu-prix>
          <li>
            <strong>Offre de lancement</strong> : les {LAUNCH_PLACES} premiers restaurants inscrits utilisent ALTAIR
            gratuitement pendant {LAUNCH_MONTHS} mois. La place est acquise quand l&apos;adresse e-mail du compte est
            confirmée, dans la limite des places restantes affichées sur le site. Les restaurants inscrits avant
            l&apos;entrée en vigueur de cet article reçoivent aussi ces {LAUNCH_MONTHS} mois, à compter de l&apos;e-mail
            qui leur annonce l&apos;offre.
          </li>
          <li>
            <strong>Essai gratuit</strong> : les restaurants inscrits ensuite ont {TRIAL_MONTHS} mois d&apos;essai
            gratuit. Aucun moyen de paiement n&apos;est demandé pour l&apos;offre de lancement ni pour l&apos;essai.
          </li>
          <li>
            <strong>Une seule période gratuite par entreprise</strong> : l&apos;offre de lancement et l&apos;essai ne se
            cumulent pas et ne recommencent pas. Un nouveau compte ouvert pour la même entreprise (même SIREN) ou le
            même restaurant reprend la date de fin du premier. L&apos;éditeur corrige à la demande une erreur, par
            exemple pour un restaurant qui a changé de propriétaire.
          </li>
          <li>
            <strong>Prix</strong> : {priceCents(MODULE_PRICE_CENTS)} hors taxes par module, par établissement et par
            mois, ou {priceCents(ALL_MODULES_PRICE_CENTS)} hors taxes par établissement et par mois pour tous les
            modules. La TVA s&apos;ajoute au taux en vigueur. Le nombre d&apos;établissements facturés est celui des
            établissements créés dans le compte. Un établissement correspond à un seul lieu : gérer plusieurs
            restaurants dans un seul établissement est un manquement (article 20).
          </li>
          <li>
            <strong>Sans engagement</strong> : l&apos;abonnement est mensuel et se renouvelle chaque mois. Le membre
            peut le résilier à tout moment depuis Réglages, Abonnement ; il prend fin au terme du mois payé, sans frais
            ni remboursement du mois commencé.
          </li>
          <li>
            <strong>Un abonnement et une facture par établissement</strong> : chaque établissement du compte a son
            abonnement, avec les mêmes modules, et sa facture au nom de sa société. Un établissement ajouté est abonné
            avec le moyen de paiement déjà enregistré pour sa société. Si elle n&apos;en a pas, le membre a {GRACE_DAYS}{" "}
            jours pour l&apos;ajouter ou pour supprimer cet établissement, puis l&apos;accès du compte s&apos;arrête.
            Supprimer puis recréer un établissement ne fait pas repartir ce délai.
          </li>
          <li>
            <strong>Tarif groupe</strong> : dès que {GROUP_MIN_ESTABLISHMENTS} établissements d&apos;un même compte sont
            abonnés, une remise de {GROUP_DISCOUNT_PERCENT} % s&apos;applique automatiquement à chacun, sans engagement.
            Elle prend effet à la facture suivante pour un établissement déjà abonné. Elle prend fin quand il n&apos;en
            reste qu&apos;un.
          </li>
          <li>
            <strong>Changement de formule</strong> : un module ou un établissement ajouté est facturé tout de suite,
            pour les jours qui restent dans le mois payé. Un module ou un établissement retiré reste ouvert et payé
            jusqu&apos;à la fin de ce mois, sans remboursement, puis n&apos;est plus facturé.
          </li>
          <li>
            <strong>Paiement et factures</strong> : le paiement se fait d&apos;avance, chaque mois, par carte bancaire
            ou prélèvement SEPA, par l&apos;intermédiaire du prestataire de paiement Stripe. Le premier paiement a lieu
            à la fin de la période gratuite. Une facture est mise à la disposition du membre à chaque paiement, sous
            forme numérique, et le membre accepte ce format. Dès l&apos;activation de ce service, et au plus tard à la
            date fixée par la loi, elle lui est aussi transmise en facture électronique par une plateforme agréée par
            l&apos;État. Le membre indique pour cela le SIREN exact de chaque société. Aucun escompte n&apos;est accordé
            pour paiement anticipé.
          </li>
          <li>
            <strong>Prélèvement SEPA</strong> : en donnant son IBAN, le membre signe un mandat qui autorise Stripe à
            envoyer des instructions à sa banque, et sa banque à débiter son compte. Il est prévenu par e-mail avant
            chaque débit. Il peut demander à sa banque le remboursement d&apos;un prélèvement dans les huit semaines qui
            suivent le débit ; la somme reste alors due si le service a été fourni.
          </li>
          <li>
            <strong>Retard</strong> : en cas de paiement refusé, le membre est prévenu et a {GRACE_DAYS} jours pour
            régulariser, ou {SHORT_GRACE_DAYS} jours si c&apos;est son tout premier paiement, puis l&apos;accès
            s&apos;arrête. Les factures déjà émises restent dues : elles se règlent avant de reprendre un abonnement,
            même avec un nouveau compte de la même entreprise. Toute somme en retard porte intérêt à trois fois le taux
            d&apos;intérêt légal, et une indemnité forfaitaire de 40 € pour frais de recouvrement est due (Code de
            commerce, art. L441-10 et D441-5).
          </li>
          <li>
            <strong>Paiement contesté</strong> : un membre qui n&apos;est pas d&apos;accord avec une facture écrit
            d&apos;abord à l&apos;éditeur. Si un paiement est repris par la banque du membre, la somme redevient due :
            le membre a {GRACE_DAYS} jours pour la régler, puis l&apos;accès et l&apos;abonnement s&apos;arrêtent.
          </li>
          <li>
            <strong>Fin de la période gratuite</strong> : le membre est prévenu par e-mail avant la fin. Sans abonnement
            à cette date, l&apos;accès de son équipe s&apos;arrête et rien n&apos;est facturé. Les envois, publications
            et synchronisations automatiques s&apos;arrêtent avec l&apos;accès. Le propriétaire peut encore se connecter
            pour s&apos;abonner, télécharger ses données ou fermer son compte. L&apos;éditeur garde les données au moins
            90 jours après l&apos;arrêt, puis peut fermer le compte après un préavis de 30 jours par e-mail.
          </li>
          <li>
            <strong>Changement de prix</strong> : un nouveau prix est annoncé par e-mail au moins 30 jours à
            l&apos;avance. Le membre qui le refuse peut résilier avant son entrée en vigueur.
          </li>
        </ul>
      </section>
      <section>
        <h2>5. Compte</h2>
        <p>
          Le compte est créé par une personne habilitée à représenter le restaurant. Il est actif une fois
          l&apos;adresse e-mail confirmée. Cette personne devient « Propriétaire » : elle invite les autres et leur
          donne un rôle. Chacun garde son mot de passe pour lui et retire l&apos;accès des personnes qui partent. Tout
          ce qui est fait depuis un compte est fait sous la responsabilité du membre.
        </p>
      </section>
      <section>
        <h2>6. Ce que fait ALTAIR, et ce qu&apos;il ne fait pas</h2>
        <ul>
          <li>
            ALTAIR est un outil d&apos;aide. Les chiffres sont calculés à partir des données du membre. Une donnée
            absente s&apos;affiche « Donnée manquante » ; une estimation est signalée comme telle.
          </li>
          <li>
            ALTAIR ne tient pas la comptabilité officielle, ne fait pas la paie et ne remplace ni
            l&apos;expert-comptable, ni l&apos;avocat, ni la caisse.
          </li>
          <li>
            Les alertes (planning, hygiène…) aident sans décider : le membre reste seul responsable du respect de ses
            obligations (hygiène, droit du travail, déclarations sociales et fiscales).
          </li>
          <li>
            Les documents générés (contrats, registres, affiches, bons de commande…) sont des modèles : le membre les
            vérifie avant de les signer, de les afficher ou de les envoyer.
          </li>
          <li data-cgu-documents-rh>
            En particulier, les contrats de travail, DPAE, registres et relevés HACCP, plannings, exports pour la paie
            et documents de fin de contrat sont préparés à partir des saisies du membre. Il en vérifie
            l&apos;exactitude, et reste seul responsable de leur contenu, de leur signature, de leur envoi et de leurs
            conséquences.
          </li>
          <li>
            ALTAIR ne donne aucun conseil juridique, comptable, social, fiscal ou sanitaire. Les calculs automatiques et
            suggestions (y compris par intelligence artificielle) sont indicatifs et peuvent contenir des erreurs.
          </li>
          <li>
            Les informations venant d&apos;autres membres ou de sources publiques (prix, fournisseurs, fiches, photos,
            textes de loi résumés) sont fournies à titre indicatif, sans garantie d&apos;exactitude ni de mise à jour.
          </li>
          <li>
            Les envois faits depuis ALTAIR (commandes aux fournisseurs, déclarations, publications…) sont faits au nom
            et sous la responsabilité du membre.
          </li>
        </ul>
      </section>
      <section>
        <h2>7. Fichiers et contenus déposés par les utilisateurs</h2>
        <p>
          Les fichiers, photos, textes et données mis en ligne dans ALTAIR (documents de salariés, factures, photos,
          publications…) sont déposés par les utilisateurs, sous leur seule responsabilité. Pour ces contenus,
          l&apos;éditeur agit comme simple hébergeur (loi n° 2004-575 du 21 juin 2004, art. 6) : il ne les choisit pas,
          ne les contrôle pas avant leur mise en ligne et n&apos;en connaît pas le contenu. Les membres agissent seuls :
          l&apos;éditeur n&apos;a aucun rôle dans ce qu&apos;ils font, publient ou échangent.
        </p>
        <p>
          Le membre garantit qu&apos;il a le droit de les déposer et de les partager. Un contenu manifestement illicite
          peut être signalé à <Value v={EDITOR.email} what="e-mail de contact" /> ; l&apos;éditeur le retire alors
          promptement.
        </p>
      </section>
      <section>
        <h2>8. Engagements du membre</h2>
        <ul>
          <li>
            Utiliser ALTAIR pour ses propres établissements, dans le respect de la loi, notamment du droit du travail et
            des données personnelles de ses salariés et clients (il les informe de l&apos;usage d&apos;ALTAIR, par
            exemple de la pointeuse).
          </li>
          <li>Ne pas tenter d&apos;accéder aux données d&apos;un autre restaurant ni de perturber le service.</li>
          <li>Saisir des informations exactes et à jour : l&apos;éditeur ne vérifie pas les saisies.</li>
          <li>
            Répondre des actes de toutes les personnes qu&apos;il invite (salariés, gérants, comptable…) comme de ses
            propres actes.
          </li>
          <li>
            Garder ses propres copies des documents importants, grâce aux exports d&apos;ALTAIR : l&apos;éditeur ne
            répond pas de la perte de données.
          </li>
          <li>
            Protéger ses appareils (téléphones, tablettes, ordinateurs), ses mots de passe et ses liens d&apos;accès ;
            l&apos;éditeur ne répond pas d&apos;un accès fait avec ces moyens.
          </li>
          <li>
            Vérifier les informations avant de s&apos;en servir, et respecter seul ses obligations envers ses salariés,
            clients, fournisseurs et administrations.
          </li>
          <li>
            Garantir l&apos;éditeur contre toute réclamation d&apos;un tiers (salarié, client, fournisseur,
            administration) liée aux contenus du membre ou à son usage d&apos;ALTAIR.
          </li>
        </ul>
      </section>
      <section>
        <h2>9. Services d&apos;autres sociétés</h2>
        <p>
          Les liaisons avec d&apos;autres services (Pennylane, Google, Meta, Apple, URSSAF…) et les applications
          téléchargées sur les stores ne marchent qu&apos;avec les accès du membre et dépendent de ces sociétés.
          L&apos;éditeur ne répond pas de leurs pannes, de leurs changements ni des données qu&apos;elles fournissent.
        </p>
      </section>
      <section>
        <h2>10. Disponibilité et sauvegardes</h2>
        <p>
          ALTAIR est fourni tel quel. L&apos;éditeur fait de son mieux pour que le service fonctionne en continu, sans
          garantie de disponibilité ni d&apos;absence d&apos;erreur. La base est sauvegardée chaque jour et avant chaque
          mise à jour. Les sauvegardes servent à remettre le service en marche. Elles ne remplacent pas les exports du
          membre.
        </p>
      </section>
      <section>
        <h2>11. Données</h2>
        <p>
          Les données du membre restent les siennes. L&apos;éditeur les traite pour son compte selon le{" "}
          <a href="/sous-traitance" className="text-accent hover:underline">
            contrat de sous-traitance
          </a>{" "}
          et la{" "}
          <a href="/confidentialite" className="text-accent hover:underline">
            politique de confidentialité
          </a>
          , acceptés à l&apos;inscription. Le membre reste responsable des données qu&apos;il y met.
        </p>
        <p data-cgu-rgpd>
          Pour les données personnelles mises dans ALTAIR (salariés, clients du restaurant), le membre est responsable
          du traitement et {EDITOR.name} est son sous-traitant, au sens de l&apos;article 28 du RGPD. Le membre informe
          les personnes concernées et répond à leurs demandes, avec l&apos;aide des outils d&apos;ALTAIR.
        </p>
        {/* Assistance (audit admin AD-15, v0.528) : texte validé par le porteur avant la mise en ligne. */}
        <p data-cgu-assistance>
          Assistance : pour aider le membre, l&apos;équipe ALTAIR peut ouvrir son compte, à sa demande ou pour corriger
          un problème sur son compte. Chaque connexion dure 2 heures au plus et est inscrite au journal du compte (date,
          durée, personne d&apos;ALTAIR), que le membre peut consulter.
        </p>
        {/* Groupes d'établissements (audit admin AA-02, v0.602) : texte à faire valider par le porteur avant la mise en ligne. */}
        <p data-cgu-groupes>
          Groupes d&apos;établissements : à la demande du membre, l&apos;équipe ALTAIR peut donner à une personne
          qu&apos;il désigne (par exemple le gérant de plusieurs restaurants) un accès Administrateur limité à certains
          de ses établissements. La demande est inscrite au journal du compte et le propriétaire en est prévenu par
          e-mail ; l&apos;accès est retiré sur simple demande.
        </p>
      </section>
      <section>
        <h2>12. Fin d&apos;utilisation</h2>
        <p>
          Le membre peut arrêter à tout moment, sans frais. S&apos;il a un abonnement, il le résilie d&apos;abord. Il
          télécharge ses données depuis ALTAIR (exports des registres, plannings, relevés…), puis demande la fermeture
          de son compte. Ses données sont alors supprimées dans les 30 jours, sauf celles que la loi impose de garder.
          L&apos;éditeur peut suspendre un compte utilisé contre ces conditions, après avoir prévenu le membre sauf
          urgence. Il peut suspendre un compte sans préavis en cas de contenu manifestement illicite, d&apos;atteinte à
          la sécurité ou de manquement aux articles 13 à 17, et le fermer si le manquement continue. Il peut modifier ou
          arrêter tout ou partie du service à tout moment ; il s&apos;efforce alors de prévenir les membres pour
          qu&apos;ils exportent leurs données.
        </p>
      </section>
      <section data-cgu-propriete>
        <h2>13. Propriété</h2>
        <p>
          ALTAIR (le logiciel, son code, ses bases de données, ses textes, ses modèles de documents, son design, son nom
          et son logo) appartient à la société {EDITOR.name} et reste sa propriété. Utiliser ALTAIR donne seulement au
          membre un droit d&apos;utilisation personnel, non exclusif, non transférable et révocable, pour ses propres
          établissements et pendant la durée d&apos;utilisation. Aucun droit de propriété, aucune licence sur le code et
          aucun droit sur la marque ne sont transmis au membre. Cela vaut quels que soient la durée d&apos;utilisation,
          les demandes faites ou les fonctions créées à partir de ses retours. Le membre ne peut pas copier, modifier,
          adapter, revendre, louer ou décompiler ALTAIR, ni en créer une version dérivée, sauf dans les cas où la loi
          l&apos;autorise. Le membre reste propriétaire de ses contenus. Il autorise l&apos;éditeur à les héberger et à
          les afficher dans ALTAIR, seulement pour faire fonctionner le service.
        </p>
      </section>
      <section data-cgu-retours>
        <h2>14. Suggestions et retours</h2>
        <p>
          Les idées, suggestions, demandes de fonctions, remarques et signalements qu&apos;un membre envoie à
          l&apos;éditeur, par n&apos;importe quel moyen (e-mail, téléphone, message, réunion, document), sont des
          retours d&apos;utilisateur, donnés librement et sans contrepartie. L&apos;éditeur est libre de les utiliser ou
          non, de les modifier et de les intégrer à ALTAIR pour tous les membres, sans obligation, sans rémunération et
          sans citer leur auteur. Pour cela, le membre accorde à l&apos;éditeur, sans contrepartie, de façon
          irrévocable, pour le monde entier et pour toute la durée des droits, le droit de reproduire, modifier,
          adapter, intégrer et exploiter ses retours.
        </p>
        <p>
          Un retour, même mis en œuvre, ne donne à son auteur aucun droit sur ALTAIR, sur les fonctions qui en découlent
          ni sur la marque. Il ne crée aucune commande, aucun contrat de développement et aucune exclusivité. Tout cela
          s&apos;applique même si le membre a par ailleurs un autre contrat avec l&apos;éditeur, ses dirigeants ou une
          société liée, sauf écrit signé par l&apos;éditeur qui dise le contraire.
        </p>
      </section>
      <section data-cgu-usages-interdits>
        <h2>15. Usages interdits</h2>
        <p>Sauf accord écrit de {EDITOR.name}, il est interdit :</p>
        <ul>
          <li>
            d&apos;extraire, d&apos;aspirer, de copier en masse ou de réutiliser les données, bases, catalogues, modèles
            et textes d&apos;ALTAIR (robots, scripts, captures en série). Seuls sont permis les exports prévus pour ses
            propres données ;
          </li>
          <li>
            de décompiler ALTAIR ou de chercher à reconstituer son code, son architecture ou ses calculs, sauf dans les
            limites de l&apos;article L122-6-1 du Code de la propriété intellectuelle ;
          </li>
          <li>
            d&apos;utiliser ALTAIR (écrans, textes, fonctions, code, y compris le dépôt de code public) pour concevoir,
            entraîner, développer ou vendre un logiciel ou un service semblable ou concurrent, ou pour aider un tiers à
            le faire ;
          </li>
          <li>
            de donner accès à ALTAIR à une personne extérieure aux établissements du membre, et de prêter, louer,
            revendre ou partager son accès ;
          </li>
          <li>de contourner les sécurités ou les contrôles d&apos;accès, ou de tester la sécurité d&apos;ALTAIR.</li>
        </ul>
        <p>Ces interdictions valent pendant l&apos;utilisation et après.</p>
      </section>
      <section data-cgu-confidentialite>
        <h2>16. Confidentialité</h2>
        <p>
          Ce qui n&apos;est pas public dans ALTAIR (écrans réservés aux membres, fonctions en préparation, documents,
          échanges avec l&apos;équipe ALTAIR) est confidentiel. Le membre ne le communique à aucun tiers et ne s&apos;en
          sert que pour utiliser ALTAIR. Cette obligation dure pendant l&apos;utilisation et 5 ans après la fermeture du
          compte. Elle ne vise ni ce qui est déjà public, ni les données du membre.
        </p>
      </section>
      <section data-cgu-marque>
        <h2>17. Marque et nom</h2>
        <p>
          Le nom ALTAIR, son logo et son nom de domaine sont des signes de {EDITOR.name}. Sans accord écrit de{" "}
          {EDITOR.name}, le membre ne peut ni les utiliser, ni déposer ou utiliser une marque, un nom de société, un nom
          de domaine ou un compte de réseau social identique ou proche.
        </p>
      </section>
      <section>
        <h2>18. Indépendance</h2>
        <p>
          L&apos;utilisation d&apos;ALTAIR ne crée aucune association, mandat, partenariat ni lien de travail entre
          l&apos;éditeur et le membre ou ses salariés. L&apos;éditeur n&apos;est jamais employeur, commerçant ni vendeur
          des produits ou services des membres.
        </p>
      </section>
      <section>
        <h2>19. Responsabilité</h2>
        <ul>
          <li>
            L&apos;éditeur n&apos;est responsable que des dommages directs causés par sa faute prouvée, dans la limite,
            au total par membre, des sommes hors taxes payées pour ALTAIR au cours des 12 mois précédant le dommage, ou
            de 100 € si elles sont inférieures ou si le service était gratuit.
          </li>
          <li>
            Il ne répond pas des pertes indirectes (chiffre d&apos;affaires, image, données), ni des décisions prises
            par le membre à partir des chiffres, alertes ou documents d&apos;ALTAIR, ni des contenus déposés par les
            utilisateurs, ni des pannes d&apos;autres services ou d&apos;Internet, ni des attaques informatiques malgré
            les mesures de sécurité prises, ni des cas de force majeure.
          </li>
          <li>
            Est un cas de force majeure, au sens de l&apos;article 1218 du Code civil, tout événement hors du contrôle
            de l&apos;éditeur : panne de l&apos;hébergeur ou du réseau, cyberattaque, catastrophe, décision
            administrative…
          </li>
          <li>
            Toute réclamation doit être adressée d&apos;abord par écrit à l&apos;éditeur, et toute action en justice
            engagée dans un délai d&apos;un an après le fait qui la cause.
          </li>
          <li>
            Ces limites ne s&apos;appliquent pas en cas de faute lourde ou intentionnelle, ni lorsque la loi les
            interdit.
          </li>
        </ul>
      </section>
      <section data-cgu-manquements>
        <h2>20. Manquements</h2>
        <p>
          En cas de manquement à l&apos;article 4 (nombre réel d&apos;établissements) ou aux articles 13 à 17,{" "}
          {EDITOR.name} peut suspendre l&apos;accès tout de suite, puis fermer le compte après avoir permis au membre de
          s&apos;expliquer. {EDITOR.name} peut aussi demander des dommages et intérêts et agir en contrefaçon (Code de
          la propriété intellectuelle, art. L335-2 et L335-3) ou en concurrence déloyale. Le membre rembourse les frais
          raisonnables engagés par {EDITOR.name} pour faire constater et arrêter le manquement.
        </p>
      </section>
      <section data-cgu-accord-complet>
        <h2>21. Accord complet et preuve</h2>
        <p>
          Ces conditions, la politique de confidentialité et le contrat de sous-traitance forment tout l&apos;accord
          entre {EDITOR.name} et le membre sur ALTAIR. Aucun échange, demande, réunion, message ni promesse orale ne les
          modifie. Aucun ne crée non plus d&apos;engagement de développement, de cession de droits ou
          d&apos;association, sauf écrit signé par le président de {EDITOR.name} qui vise expressément ces conditions.
          Les journaux d&apos;ALTAIR (connexions, actions, acceptation des conditions) font preuve, sauf preuve
          contraire. Le membre ne peut pas transférer son compte ni ces conditions à un tiers sans accord écrit de{" "}
          {EDITOR.name}.
        </p>
      </section>
      <section data-cgu-tribunal>
        <h2>22. Modifications, droit applicable et tribunal</h2>
        <p>
          Une modification importante de ces conditions est annoncée dans ALTAIR ou par e-mail au moins 30 jours avant.
          Le droit français s&apos;applique. En cas de litige, les parties cherchent d&apos;abord un accord amiable. À
          défaut, le litige entre commerçants est porté devant le tribunal de commerce de Bobigny, y compris en référé
          et s&apos;il y a plusieurs défendeurs, sauf pour les litiges que la loi réserve à un autre tribunal (par
          exemple la propriété intellectuelle, réservée au tribunal judiciaire de Paris). Les articles 13 à 17 et 19 à
          21 restent applicables après la fermeture du compte. Si une clause est jugée non valable, les autres restent
          applicables. Ne pas faire valoir une clause un jour ne vaut pas renonciation à celle-ci.
        </p>
      </section>
    </LegalPage>
  );
}
