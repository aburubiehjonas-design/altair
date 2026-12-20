import type { Metadata } from "next";
import { LegalPage, Value } from "@/components/legal/legal-page";
import { EDITOR } from "@/lib/site/legal";

export const metadata: Metadata = {
  title: "Conditions générales d'utilisation",
  description:
    "Conditions d'utilisation d'ALTAIR, logiciel de gestion de restaurant : compte, données, disponibilité, responsabilité.",
  alternates: { canonical: "/cgu" },
};

/** CGU (v0.412, audit REG-003 ; v0.605 : éditeur seul interlocuteur, statut d'hébergeur, garantie du client, plafond) : alignées sur le service réel (aucune facturation aujourd'hui, compte actif tout de suite, export et suppression). v0.678 : plus de promesse de gratuité (demande du porteur du 20/12), § 4 Prix réécrit. */
export default function CguPage() {
  return (
    <LegalPage title="Conditions générales d'utilisation d'ALTAIR">
      <section>
        <h2>1. Objet</h2>
        <p>
          ALTAIR est une plateforme d&apos;entraide entre restaurants : un outil en ligne mis à disposition tel quel,
          pour gérer un restaurant (hygiène, équipe et planning, pointage, achats et stocks, communication). Les membres
          l&apos;utilisent en toute autonomie. Ces conditions s&apos;appliquent au restaurant qui crée un compte (« le
          client ») et aux personnes qu&apos;il invite. Créer un compte ou utiliser ALTAIR vaut acceptation de ces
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
        <h2>4. Prix</h2>
        <p>
          L&apos;utilisation d&apos;ALTAIR ne donne lieu aujourd&apos;hui à aucune facturation, et aucun moyen de
          paiement n&apos;est demandé. L&apos;éditeur peut rendre ALTAIR payant, en tout ou partie, y compris pour les
          comptes déjà ouverts. Le prix et sa date d&apos;entrée en vigueur sont annoncés au client au moins 30 jours à
          l&apos;avance. À partir de cette date, continuer à utiliser ALTAIR suppose d&apos;accepter ce prix et de le
          payer. Le client qui ne l&apos;accepte pas peut, avant cette date, exporter ses données et fermer son compte
          sans frais. Aucune somme n&apos;est due pour la période antérieure.
        </p>
      </section>
      <section>
        <h2>5. Compte</h2>
        <p>
          Le compte est créé par une personne habilitée à représenter le restaurant. Il est actif tout de suite. Cette
          personne devient « Propriétaire » : elle invite les autres et leur donne un rôle. Chacun garde son mot de
          passe pour lui et retire l&apos;accès des personnes qui partent. Tout ce qui est fait depuis un compte est
          fait sous la responsabilité du client.
        </p>
      </section>
      <section>
        <h2>6. Ce que fait ALTAIR, et ce qu&apos;il ne fait pas</h2>
        <ul>
          <li>
            ALTAIR est un outil d&apos;aide. Les chiffres sont calculés à partir des données du client. Une donnée
            absente s&apos;affiche « Donnée manquante » ; une estimation est signalée comme telle.
          </li>
          <li>
            ALTAIR ne tient pas la comptabilité officielle, ne fait pas la paie et ne remplace ni
            l&apos;expert-comptable, ni l&apos;avocat, ni la caisse.
          </li>
          <li>
            Les alertes (planning, hygiène…) aident sans décider : le client reste seul responsable du respect de ses
            obligations (hygiène, droit du travail, déclarations sociales et fiscales).
          </li>
          <li>
            Les documents générés (contrats, registres, affiches, bons de commande…) sont des modèles : le client les
            vérifie avant de les signer, de les afficher ou de les envoyer.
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
            et sous la responsabilité du client.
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
          Le client garantit qu&apos;il a le droit de les déposer et de les partager. Un contenu manifestement illicite
          peut être signalé à <Value v={EDITOR.email} what="e-mail de contact" /> ; l&apos;éditeur le retire alors
          promptement.
        </p>
      </section>
      <section>
        <h2>8. Engagements du client</h2>
        <ul>
          <li>
            Utiliser ALTAIR pour ses propres établissements, dans le respect de la loi, notamment du droit du travail et
            des données personnelles de ses salariés et clients (il les informe de l&apos;usage d&apos;ALTAIR, par
            exemple de la pointeuse).
          </li>
          <li>Ne pas tenter d&apos;accéder aux données d&apos;un autre restaurant ni de perturber le service.</li>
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
            administration) liée aux contenus du client ou à son usage d&apos;ALTAIR.
          </li>
        </ul>
      </section>
      <section>
        <h2>9. Services d&apos;autres sociétés</h2>
        <p>
          Les liaisons avec d&apos;autres services (Pennylane, Google, Meta, Apple, URSSAF…) et les applications
          téléchargées sur les stores ne marchent qu&apos;avec les accès du client et dépendent de ces sociétés.
          L&apos;éditeur ne répond pas de leurs pannes, de leurs changements ni des données qu&apos;elles fournissent.
        </p>
      </section>
      <section>
        <h2>10. Disponibilité et sauvegardes</h2>
        <p>
          ALTAIR est fourni tel quel. L&apos;éditeur fait de son mieux pour que le service fonctionne en continu, sans
          garantie de disponibilité ni d&apos;absence d&apos;erreur. La base est sauvegardée chaque jour et avant chaque
          mise à jour.
        </p>
      </section>
      <section>
        <h2>11. Données</h2>
        <p>
          Les données du client restent les siennes. L&apos;éditeur les traite pour son compte selon le{" "}
          <a href="/sous-traitance" className="text-accent hover:underline">
            contrat de sous-traitance
          </a>{" "}
          et la{" "}
          <a href="/confidentialite" className="text-accent hover:underline">
            politique de confidentialité
          </a>
          , acceptés à l&apos;inscription. Le client reste responsable des données qu&apos;il y met.
        </p>
        {/* Assistance (audit admin AD-15, v0.528) : texte validé par le porteur avant la mise en ligne. */}
        <p data-cgu-assistance>
          Assistance : pour aider le client, l&apos;équipe ALTAIR peut ouvrir son compte, à sa demande ou pour corriger
          un problème sur son compte. Chaque connexion dure 2 heures au plus et est inscrite au journal du compte (date,
          durée, personne d&apos;ALTAIR), que le client peut consulter.
        </p>
        {/* Groupes d'établissements (audit admin AA-02, v0.602) : texte à faire valider par le porteur avant la mise en ligne. */}
        <p data-cgu-groupes>
          Groupes d&apos;établissements : à la demande du client, l&apos;équipe ALTAIR peut donner à une personne
          qu&apos;il désigne (par exemple le gérant de plusieurs restaurants) un accès Administrateur limité à certains
          de ses établissements. La demande est inscrite au journal du compte et le propriétaire en est prévenu par
          e-mail ; l&apos;accès est retiré sur simple demande.
        </p>
      </section>
      <section>
        <h2>12. Fin d&apos;utilisation</h2>
        <p>
          Le client peut arrêter à tout moment, sans frais. Il télécharge ses données depuis ALTAIR (exports des
          registres, plannings, relevés…), puis demande la fermeture de son compte. Ses données sont alors supprimées
          dans les 30 jours, sauf celles que la loi impose de garder. L&apos;éditeur peut suspendre un compte utilisé
          contre ces conditions, après avoir prévenu le client sauf urgence. Il peut modifier ou arrêter tout ou partie
          du service à tout moment ; il s&apos;efforce alors de prévenir les membres pour qu&apos;ils exportent leurs
          données.
        </p>
      </section>
      <section>
        <h2>13. Propriété</h2>
        <p>
          L&apos;éditeur accorde au client un droit d&apos;utiliser ALTAIR, personnel, non exclusif et révocable, pour
          ses établissements. Le logiciel, ses textes et son logo ne peuvent être copiés, revendus ni modifiés. Le
          client reste propriétaire de ses contenus et autorise l&apos;éditeur à les héberger et à les afficher dans
          ALTAIR, seulement pour faire fonctionner le service.
        </p>
      </section>
      <section>
        <h2>14. Indépendance</h2>
        <p>
          L&apos;utilisation d&apos;ALTAIR ne crée aucune association, mandat, partenariat ni lien de travail entre
          l&apos;éditeur et le client ou ses salariés. L&apos;éditeur n&apos;est jamais employeur, commerçant ni vendeur
          des produits ou services des membres.
        </p>
      </section>
      <section>
        <h2>15. Responsabilité</h2>
        <ul>
          <li>
            Tant que le service n&apos;est pas facturé, l&apos;éditeur n&apos;est responsable que des dommages directs
            causés par sa faute prouvée, dans la limite de 100 € au total par client.
          </li>
          <li>
            Il ne répond pas des pertes indirectes (chiffre d&apos;affaires, image, données), ni des décisions prises
            par le client à partir des chiffres, alertes ou documents d&apos;ALTAIR, ni des contenus déposés par les
            utilisateurs, ni des pannes d&apos;autres services ou d&apos;Internet, ni des attaques informatiques malgré
            les mesures de sécurité prises, ni des cas de force majeure.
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
      <section>
        <h2>16. Modifications et droit applicable</h2>
        <p>
          Une modification importante de ces conditions est annoncée dans ALTAIR au moins 30 jours avant. Le droit
          français s&apos;applique. En cas de litige, les parties cherchent d&apos;abord un accord amiable ; à défaut,
          les tribunaux du ressort du siège de l&apos;éditeur sont compétents. Si une clause est jugée non valable, les
          autres restent applicables. Ne pas faire valoir une clause un jour ne vaut pas renonciation à celle-ci.
        </p>
      </section>
    </LegalPage>
  );
}
