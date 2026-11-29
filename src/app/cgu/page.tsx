import type { Metadata } from "next";
import { LegalPage, ToComplete } from "@/components/legal/legal-page";

export const metadata: Metadata = { title: "Conditions générales d'utilisation" };

export default function CguPage() {
  return (
    <LegalPage title="Conditions générales d'utilisation d'ALTAIR">
      <section>
        <h2>1. Objet</h2>
        <p>ALTAIR est un logiciel en ligne d&apos;aide à la gestion de restaurants : suivi des ventes importées, achats et fournisseurs, stocks et fiches techniques, équipe et plannings, hygiène (HACCP), réservations, trésorerie, rapports. Les présentes conditions encadrent son utilisation par le restaurant qui crée un compte (« le client ») et par les personnes qu&apos;il y invite.</p>
      </section>
      <section>
        <h2>2. Éditeur et hébergement</h2>
        <ul>
          <li>Éditeur : <ToComplete what="nom ou raison sociale, forme, adresse, SIREN, adresse e-mail de contact" />.</li>
          <li>Hébergement : serveur privé virtuel (VPS) loué chez OVH (OVH SAS, 2 rue Kellermann, 59100 Roubaix). Localisation du centre de données : <ToComplete what="ville / pays du centre de données du serveur" />.</li>
        </ul>
      </section>
      <section>
        <h2>3. Création du compte</h2>
        <p>Le compte est créé depuis la page d&apos;inscription par une personne habilitée à représenter le restaurant. Elle indique des informations exactes et confirme son adresse e-mail : sans cette confirmation, le compte ne peut pas être utilisé et il est effacé après 7 jours. La personne qui crée le compte en devient « Propriétaire » : elle peut inviter d&apos;autres personnes et leur donner un rôle (direction, comptabilité, cuisine, salarié…).</p>
        <p>Chacun garde son mot de passe pour lui. La double authentification est proposée et peut être imposée par le restaurant aux rôles de direction.</p>
      </section>
      <section>
        <h2>4. Ce que fait ALTAIR, et ce qu&apos;il ne fait pas</h2>
        <ul>
          <li>Les indicateurs affichés sont calculés à partir des données saisies ou importées par le client. Une donnée absente est affichée « Donnée manquante ». Les estimations sont signalées comme telles.</li>
          <li>ALTAIR ne tient pas la comptabilité officielle et ne remplace ni l&apos;expert-comptable, ni le logiciel de caisse. Aucun résultat d&apos;ALTAIR n&apos;est un résultat comptable.</li>
          <li>Les documents générés (contrats, attestations, devis…) sont des modèles à faire relire par le client ou son conseil avant usage.</li>
          <li>Les liaisons avec d&apos;autres services (Gmail, Pennylane en lecture seule…) ne fonctionnent que si le client les active avec ses propres accès. La liaison avec la caisse Cashpad n&apos;est pas encore disponible.</li>
        </ul>
      </section>
      <section>
        <h2>5. Engagements du client</h2>
        <ul>
          <li>Utiliser ALTAIR pour la gestion de son propre établissement, dans le respect des lois, notamment du droit du travail et de la protection des données personnelles de ses salariés et de ses clients.</li>
          <li>N&apos;inviter que des personnes autorisées et retirer les accès des personnes qui partent.</li>
          <li>Ne pas tenter d&apos;accéder aux données d&apos;un autre restaurant, ni de perturber le service.</li>
        </ul>
      </section>
      <section>
        <h2>6. Disponibilité et sauvegardes</h2>
        <p>L&apos;éditeur fait ses meilleurs efforts pour que le service soit disponible et sauvegarde la base de données avant chaque mise à jour. Aucun taux de disponibilité n&apos;est garanti à ce jour : <ToComplete what="engagement de disponibilité et fréquence des sauvegardes, s'il y a lieu" />.</p>
      </section>
      <section>
        <h2>7. Prix</h2>
        <p><ToComplete what="conditions financières (gratuité, abonnement, période d'essai, facturation)" />.</p>
      </section>
      <section>
        <h2>8. Données personnelles</h2>
        <p>Voir la <a href="/confidentialite" className="text-accent hover:underline">politique de confidentialité</a>.</p>
      </section>
      <section>
        <h2>9. Fin d&apos;utilisation</h2>
        <p>Le client peut cesser d&apos;utiliser ALTAIR à tout moment. Modalités de récupération et de suppression des données à la fin du contrat : <ToComplete what="délai, format d'export, procédure de demande" />.</p>
      </section>
      <section>
        <h2>10. Responsabilité, modification, droit applicable</h2>
        <p><ToComplete what="limitation de responsabilité, modalités de modification des conditions, droit applicable et juridiction compétente" />.</p>
      </section>
    </LegalPage>
  );
}
