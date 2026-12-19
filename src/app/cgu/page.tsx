import type { Metadata } from "next";
import { LegalPage, Value } from "@/components/legal/legal-page";
import { EDITOR } from "@/lib/site/legal";

export const metadata: Metadata = {
  title: "Conditions générales d'utilisation",
  description:
    "Conditions d'utilisation d'ALTAIR, logiciel de restaurant gratuit : compte, données, disponibilité, responsabilité.",
  alternates: { canonical: "/cgu" },
};

/** CGU (v0.412, audit REG-003) : alignées sur le service réel (gratuit, compte actif tout de suite, export et suppression). */
export default function CguPage() {
  return (
    <LegalPage title="Conditions générales d'utilisation d'ALTAIR">
      <section>
        <h2>1. Objet</h2>
        <p>
          ALTAIR est un logiciel en ligne pour gérer un restaurant : hygiène (HACCP), équipe et planning, pointage,
          achats et stocks, communication. Ces conditions s&apos;appliquent au restaurant qui crée un compte (« le
          client ») et aux personnes qu&apos;il invite.
        </p>
      </section>
      <section>
        <h2>2. Éditeur</h2>
        <p>
          {EDITOR.name}, voir les{" "}
          <a href="/mentions-legales" className="text-accent hover:underline">
            mentions légales
          </a>
          . Contact : <Value v={EDITOR.email} what="e-mail de contact" />.
        </p>
      </section>
      <section>
        <h2>3. Prix</h2>
        <p>ALTAIR est gratuit : aucun abonnement, aucune option payante, aucune carte bancaire demandée.</p>
      </section>
      <section>
        <h2>4. Compte</h2>
        <p>
          Le compte est créé par une personne habilitée à représenter le restaurant. Il est actif tout de suite. Cette
          personne devient « Propriétaire » : elle invite les autres et leur donne un rôle. Chacun garde son mot de
          passe pour lui et retire l&apos;accès des personnes qui partent.
        </p>
      </section>
      <section>
        <h2>5. Ce que fait ALTAIR, et ce qu&apos;il ne fait pas</h2>
        <ul>
          <li>
            Les chiffres sont calculés à partir des données du client. Une donnée absente s&apos;affiche « Donnée
            manquante » ; une estimation est signalée comme telle.
          </li>
          <li>
            ALTAIR ne tient pas la comptabilité officielle, ne fait pas la paie et ne remplace ni
            l&apos;expert-comptable ni la caisse.
          </li>
          <li>
            Les alertes (planning, hygiène…) aident sans décider : le client reste responsable du respect de ses
            obligations.
          </li>
          <li>Les documents générés (contrats, registres, affiches…) sont des modèles à vérifier avant usage.</li>
          <li>
            Les liaisons avec d&apos;autres services (Pennylane, Google, Meta…) ne marchent qu&apos;avec les accès du
            client.
          </li>
        </ul>
      </section>
      <section>
        <h2>6. Engagements du client</h2>
        <ul>
          <li>
            Utiliser ALTAIR pour ses propres établissements, dans le respect de la loi, notamment du droit du travail et
            des données personnelles de ses salariés et clients (il les informe de l&apos;usage d&apos;ALTAIR, par
            exemple de la pointeuse).
          </li>
          <li>Ne pas tenter d&apos;accéder aux données d&apos;un autre restaurant ni de perturber le service.</li>
        </ul>
      </section>
      <section>
        <h2>7. Disponibilité et sauvegardes</h2>
        <p>
          L&apos;éditeur fait de son mieux pour que le service fonctionne en continu, sans garantie de disponibilité. La
          base est sauvegardée chaque jour et avant chaque mise à jour.
        </p>
      </section>
      <section>
        <h2>8. Données</h2>
        <p>
          Les données du client restent les siennes. L&apos;éditeur les traite pour son compte selon le{" "}
          <a href="/sous-traitance" className="text-accent hover:underline">
            contrat de sous-traitance
          </a>{" "}
          et la{" "}
          <a href="/confidentialite" className="text-accent hover:underline">
            politique de confidentialité
          </a>
          , acceptés à l&apos;inscription.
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
        <h2>9. Fin d&apos;utilisation</h2>
        <p>
          Le client peut arrêter à tout moment, sans frais. Il télécharge ses données depuis ALTAIR (exports des
          registres, plannings, relevés…), puis demande la fermeture de son compte. Ses données sont alors supprimées
          dans les 30 jours, sauf celles que la loi impose de garder. L&apos;éditeur peut suspendre un compte utilisé
          contre ces conditions, après avoir prévenu le client sauf urgence.
        </p>
      </section>
      <section>
        <h2>10. Responsabilité</h2>
        <p>
          Le service étant gratuit, l&apos;éditeur n&apos;est responsable que des dommages directs causés par sa faute
          prouvée. Il ne répond pas des pertes indirectes (chiffre d&apos;affaires, image), ni des décisions prises par
          le client à partir des chiffres ou alertes d&apos;ALTAIR.
        </p>
      </section>
      <section>
        <h2>11. Modifications et droit applicable</h2>
        <p>
          Une modification importante de ces conditions est annoncée dans ALTAIR au moins 30 jours avant. Le droit
          français s&apos;applique. En cas de litige, les parties cherchent d&apos;abord un accord amiable ; à défaut,
          les tribunaux du ressort du siège de l&apos;éditeur sont compétents.
        </p>
      </section>
    </LegalPage>
  );
}
