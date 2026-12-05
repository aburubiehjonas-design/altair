import type { Metadata } from "next";
import { LegalPage, ToComplete } from "@/components/legal/legal-page";

export const metadata: Metadata = { title: "Politique de confidentialité" };

export default function PrivacyPage() {
  return (
    <LegalPage title="Politique de confidentialité d'ALTAIR">
      <section>
        <h2>1. Qui est responsable de quoi</h2>
        <ul>
          <li>Pour les comptes ALTAIR (nom, adresse e-mail, mot de passe, connexions) : l&apos;éditeur d&apos;ALTAIR, <ToComplete what="identité et coordonnées de l'éditeur, contact pour les questions de données personnelles" />.</li>
          <li>Pour les données que le restaurant saisit sur ses salariés, ses clients et ses fournisseurs : le restaurant décide de ce qu&apos;il enregistre ; ALTAIR les héberge et les traite pour son compte. <ToComplete what="qualification exacte des rôles et contrat de sous-traitance (article 28 du RGPD), à valider par un professionnel" />.</li>
        </ul>
      </section>
      <section>
        <h2>2. Données traitées</h2>
        <ul>
          <li><strong>Compte</strong> : prénom, nom, adresse e-mail, empreinte du mot de passe (le mot de passe lui-même n&apos;est jamais conservé), secret de double authentification chiffré, rôle, date de dernière connexion.</li>
          <li><strong>Sécurité</strong> : adresse IP et navigateur des connexions, tentatives refusées (limitation des abus), journal des actions importantes (qui a fait quoi et quand).</li>
          <li><strong>Restaurant</strong> : société, établissements, ventes importées, achats, fournisseurs, stocks, recettes, charges, budget, relevés bancaires importés (seuls les 4 derniers caractères de l&apos;IBAN du compte sont gardés).</li>
          <li><strong>Salariés</strong> (si le restaurant les saisit) : identité, coordonnées, contrats, plannings, heures, absences, documents RH ; le numéro de sécurité sociale et l&apos;IBAN sont chiffrés.</li>
          <li><strong>Clients du restaurant</strong> (si le restaurant les saisit) : réservations, coordonnées, préférences et consentements aux communications.</li>
        </ul>
      </section>
      <section>
        <h2>3. Pourquoi</h2>
        <p>Uniquement pour fournir le service au restaurant : afficher ses indicateurs, préparer ses documents, envoyer les e-mails qu&apos;il déclenche, sécuriser les accès. Aucune publicité, aucune revente de données. ALTAIR ne dépose qu&apos;un cookie de session nécessaire à la connexion (et un cookie temporaire pendant la double authentification) ; aucun cookie de mesure d&apos;audience ni de publicité. Le navigateur garde aussi quelques préférences d&apos;affichage (thème clair ou sombre, messages déjà vus), qui ne quittent pas l&apos;appareil.</p>
        <p>Bases légales : <ToComplete what="base légale de chaque traitement (contrat, obligation légale, intérêt légitime…)" />.</p>
      </section>
      <section>
        <h2>4. Où sont les données, et qui d&apos;autre les reçoit</h2>
        <ul>
          <li><strong>Hébergement</strong> : serveur loué chez OVH (OVH SAS, France). Centre de données : <ToComplete what="localisation du centre de données" />.</li>
          <li><strong>E-mails</strong> : envoyés par la boîte Gmail (Google) que le restaurant relie lui-même à ALTAIR ; les e-mails de confirmation d&apos;inscription partent d&apos;une boîte Gmail de la plateforme ALTAIR.</li>
          <li><strong>Pennylane</strong> : seulement si le restaurant relie son compte, en lecture seule. Rien n&apos;est écrit dans Pennylane.</li>
          <li><strong>Assistant IA</strong> : seulement si le restaurant enregistre sa propre clé Anthropic ; les questions posées et les chiffres nécessaires à la réponse sont alors envoyés à Anthropic. <ToComplete what="pays de traitement et garanties des transferts hors Union européenne pour Google et Anthropic" />.</li>
        </ul>
      </section>
      <section>
        <h2>5. Combien de temps</h2>
        <ul>
          <li>Inscription jamais confirmée : compte effacé après 7 jours (adresse e-mail, nom et mot de passe), l&apos;adresse redevient libre.</li>
          <li>Session de connexion : 12 heures par défaut. Tentatives de connexion refusées : effacées au bout d&apos;un jour environ.</li>
          <li>Autres données : <ToComplete what="durées de conservation par type de donnée, notamment après la fin du contrat" />.</li>
        </ul>
      </section>
      <section>
        <h2>6. Sécurité</h2>
        <p>Connexion chiffrée (HTTPS), mots de passe protégés par une empreinte argon2id, alerte à chaque connexion depuis un nouvel appareil, données les plus sensibles chiffrées, données de chaque restaurant isolées, journal des actions, sauvegarde de la base avant chaque mise à jour. Aucune certification n&apos;est revendiquée.</p>
      </section>
      <section>
        <h2>7. Vos droits</h2>
        <p>Vous pouvez demander l&apos;accès à vos données, leur correction ou leur suppression, et vous opposer à certains traitements. Salariés et clients d&apos;un restaurant : adressez-vous d&apos;abord au restaurant. Contact : <ToComplete what="adresse e-mail ou postale pour exercer ses droits" />. Vous pouvez aussi saisir la CNIL (www.cnil.fr).</p>
      </section>
    </LegalPage>
  );
}
