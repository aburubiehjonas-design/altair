import { offerShown } from "@/lib/billing/switch";
import type { Metadata } from "next";
import { LegalPage, Value } from "@/components/legal/legal-page";
import { EDITOR, HOST, SUIVI_ERREURS_DEBUT_LABEL } from "@/lib/site/legal";
import {
  AUDIT_IP_MONTHS,
  BACKUP_KEEP_DAYS,
  NOTICE_DAYS,
  durationLabel,
  ruleOf,
  type RetentionRuleKey,
} from "@/lib/privacy/retention";

export const metadata: Metadata = {
  title: "Politique de confidentialité",
  description:
    "Quelles données ALTAIR traite, pourquoi, où elles vont, combien de temps elles sont gardées, et vos droits.",
  alternates: { canonical: "/confidentialite" },
};

/** Durée réellement appliquée chaque nuit : la page la lit dans les règles, elle ne peut pas s'en écarter. */
const duree = (key: RetentionRuleKey) => durationLabel(ruleOf(key)!.months);

/** Politique de confidentialité (RGPD art. 13 ; v0.412, audit REG-002 et REG-013). */
export default function PrivacyPage() {
  return (
    <LegalPage
      title="Politique de confidentialité d'ALTAIR"
      essentials={[
        "Le site et la base sont hébergés en France. Leur copie de secours est chiffrée et reste dans l'Union européenne.",
        "Les données sensibles, comme le numéro de sécurité sociale et l'IBAN, sont chiffrées.",
        "Aucune question posée à IA.LTAIR n'est transmise à un service d'intelligence artificielle.",
        "Vous pouvez demander l'accès, la correction ou la suppression de vos données. Réponse sous un mois.",
        "Vous êtes salarié ou client d'un restaurant : adressez-vous d'abord à ce restaurant.",
      ]}
    >
      <section>
        <h2>1. Qui est responsable</h2>
        <ul>
          <li>
            <strong>Comptes ALTAIR</strong> (nom, e-mail, mot de passe, connexions) : l&apos;éditeur, {EDITOR.name} (
            <a href="/mentions-legales" className="text-accent hover:underline">
              mentions légales
            </a>
            ).
          </li>
          <li>
            <strong>Données que le restaurant enregistre</strong> sur ses salariés, clients et fournisseurs : le
            restaurant est responsable ; ALTAIR les traite pour lui, selon le{" "}
            <a href="/sous-traitance" className="text-accent hover:underline">
              contrat de sous-traitance
            </a>
            .
          </li>
        </ul>
        <p>
          Contact pour vos données : <Value v={EDITOR.email} what="e-mail de contact" />.
        </p>
      </section>
      <section>
        <h2>2. Données, raisons et bases légales</h2>
        <ul>
          <li>
            <strong>Compte</strong> : prénom, nom, e-mail, empreinte du mot de passe (jamais le mot de passe), rôle.
            Pour fournir le service (contrat).
          </li>
          <li>
            <strong>Sécurité</strong> : adresse IP, navigateur, tentatives refusées, journal des actions (qui a fait
            quoi et quand). Pour protéger les comptes et prouver les modifications (intérêt légitime).
          </li>
          <li>
            <strong>Restaurant</strong> : sociétés, établissements, achats, fournisseurs, stocks, recettes, relevés
            d&apos;hygiène. Pour le service (contrat) et les obligations d&apos;hygiène du restaurant (obligation
            légale).
          </li>
          {offerShown() && (
            <li data-confidentialite-abonnement>
              <strong>Abonnement</strong> : société, SIREN, adresse, e-mail de facturation, IBAN chiffré, factures, et
              preuve de la signature en ligne (nom, date, adresse IP, navigateur). Pour facturer et prélever (contrat)
              et tenir la comptabilité de l&apos;éditeur (obligation légale). L&apos;éditeur en est responsable.
            </li>
          )}
          <li>
            <strong>Salariés</strong>, si le restaurant les saisit : identité, contrat, planning, heures, absences,
            documents ; numéro de sécurité sociale et IBAN chiffrés. Pointage : signature, et photo seulement si le
            restaurant l&apos;active (au hasard ou à chaque pointage). Pointage au téléphone, si le restaurant a fixé
            une zone : la position est lue au moment du geste, seulement pour vérifier la distance ; ALTAIR garde la
            distance et la précision, jamais la position. Pour la gestion du personnel par le restaurant (contrat de
            travail, obligations légales).
          </li>
          <li>
            <strong>Clients du restaurant</strong>, si le restaurant les saisit ou s&apos;ils réservent en ligne :
            coordonnées, réservations, accords pour la newsletter, les SMS ou WhatsApp, allergies signalées (donnée de
            santé, utilisée seulement pour le service), avis. Le restaurant en est responsable ; ALTAIR les traite pour
            son compte (voir le contrat de sous-traitance).
          </li>
          <li>
            <strong>Mesure des e-mails d&apos;information</strong> : l&apos;ouverture (image invisible) et les clics ne
            sont mesurés que si le client l&apos;a accepté par une case séparée, comme le demande la CNIL pour les
            pixels de suivi. Chaque e-mail mesuré le dit et permet d&apos;arrêter la mesure en un clic, sans se
            désabonner. Sans cet accord, l&apos;e-mail part sans image ni lien suivi.
          </li>
        </ul>
        <p>
          Aucune publicité, aucune revente, aucune reconnaissance faciale. Seulement des cookies nécessaires au
          fonctionnement (connexion, appareil ou tablette reconnus, établissement choisi) ; aucun cookie de mesure
          d&apos;audience ni de publicité.
        </p>
      </section>
      <section>
        <h2>3. Où vont les données</h2>
        <ul>
          <li>
            <strong>Hébergement</strong> : {HOST.name}, France{HOST.datacenter ? ` (${HOST.datacenter})` : ""}.
          </li>
          <li>
            <strong>Copie de secours</strong> : Backblaze, Union européenne. Elle est chiffrée avant l&apos;envoi :
            Backblaze ne peut pas la lire.
          </li>
          <li>
            <strong>Notifications</strong>, seulement si vous les activez sur votre appareil : leur texte passe par
            Google ou Apple pour les applications, et par le service de votre navigateur (Google, Apple, Mozilla…) pour
            le site.
          </li>
          <li>
            <strong>Suivi des pannes</strong> : à partir du {SUIVI_ERREURS_DEBUT_LABEL}, quand une erreur survient, son
            détail technique (type d&apos;erreur, endroit du code, écran, version, type d&apos;appareil) est envoyé par
            notre serveur à Sentry, qui le garde 30 jours en Allemagne. Sans compte, restaurant, adresse IP ni contenu
            saisi ; les e-mails, numéros et textes cités dans le message sont masqués avant l&apos;envoi. Aucun
            enregistrement d&apos;écran.
          </li>
          <li>
            <strong>E-mails</strong> : envoyés par Gmail (Google), depuis la boîte de la plateforme ALTAIR ou celle que
            le restaurant relie.
          </li>
          {offerShown() && (
            <li>
              <strong>Abonnement</strong> : pour chaque prélèvement, la banque de l&apos;éditeur reçoit le nom de la
              société, son IBAN, la référence du mandat et le montant. Une fois la facture électronique activée,
              Pennylane, plateforme agréée par l&apos;État, reçoit la facture (nom, SIREN, adresse, e-mail) pour la
              transmettre à la plateforme du membre et à l&apos;administration fiscale.
            </li>
          )}
          <li>
            <strong>Services reliés par le restaurant</strong>, seulement s&apos;il le fait : Pennylane (lecture, et les
            écritures que le restaurant demande lui-même : facture, catégorie, paiement, selon les droits de son jeton),
            Cashpad (lecture des ventes), Google (fiche d&apos;établissement), Meta (Instagram, Facebook), URSSAF
            (déclaration d&apos;embauche envoyée par le restaurant).
          </li>
          <li>
            <strong>Recherche d&apos;adresse</strong> : l&apos;adresse tapée dans une fiche est envoyée par notre
            serveur à l&apos;IGN, service public français, pour proposer la suite. Jamais le nom ni une autre donnée.
          </li>
          <li>
            <strong>IA.LTAIR</strong> : les réponses sont calculées sur nos serveurs, par des règles, avec les données
            que la personne a déjà le droit de voir. Aucune question ni aucun chiffre n&apos;est transmis à un service
            d&apos;intelligence artificielle. Chaque personne voit et efface ses seules conversations ; elles sont
            supprimées après douze mois sans question.
          </li>
          <li>
            <strong>Cartes de fidélité</strong> : si un client ajoute sa carte à Google Wallet, Google reçoit son
            prénom, le nom du restaurant et son nombre de tampons. Une carte Apple Wallet est un fichier remis au client
            et gardé sur son téléphone ; ALTAIR ne transmet rien d&apos;autre à Apple.
          </li>
          <li>
            Google peut traiter des données aux États-Unis : ce transfert repose sur le cadre de protection des données
            UE-États-Unis (décision d&apos;adéquation de la Commission européenne du 10 juillet 2023) ou sur les clauses
            contractuelles types du prestataire. Il en va de même pour les autres services reliés hors de l&apos;Union
            européenne.
          </li>
        </ul>
      </section>
      <section id="donnees-google">
        <h2>4. Données reçues de Google</h2>
        <p>
          Si le restaurant relie son compte Google (bouton « Relier Google »), ALTAIR demande seulement : son adresse
          e-mail et son nom (openid, email, profile), et la gestion de sa fiche d&apos;établissement Google
          (business.manage).
        </p>
        <ul>
          <li>
            <strong>Ce qu&apos;ALTAIR lit</strong> : les fiches d&apos;établissement du compte, leurs informations (nom,
            adresse, horaires, téléphone, site, description, menu), les avis des clients et leurs réponses, les
            actualités publiées et les statistiques de la fiche.
          </li>
          <li>
            <strong>Ce qu&apos;ALTAIR en fait</strong> : les afficher au restaurant dans son espace Marketing, préparer
            des réponses aux avis, et modifier la fiche, répondre à un avis ou publier une actualité uniquement quand
            une personne du restaurant le valide (ou a activé elle-même la publication automatique).
          </li>
          <li>
            <strong>Ce qu&apos;ALTAIR ne fait jamais</strong> : vendre ou transmettre ces données, s&apos;en servir pour
            de la publicité, les utiliser pour entraîner une intelligence artificielle, ou les laisser lire par une
            personne, sauf accord du restaurant pour l&apos;aider, raison de sécurité ou obligation légale.
          </li>
          <li>
            <strong>Conservation</strong> : les jetons d&apos;accès Google sont chiffrés. En cliquant sur « Déconnecter
            Google », ou quand le compte ALTAIR du restaurant est effacé, l&apos;accès est retiré chez Google et les
            données reçues de Google sont supprimées d&apos;ALTAIR. Vous pouvez aussi retirer l&apos;accès depuis votre
            compte Google (myaccount.google.com/permissions).
          </li>
        </ul>
        <p lang="en">
          ALTAIR&apos;s use and transfer to any other app of information received from Google APIs will adhere to the{" "}
          <a
            href="https://developers.google.com/terms/api-services-user-data-policy"
            className="text-accent hover:underline"
          >
            Google API Services User Data Policy
          </a>
          , including the Limited Use requirements.
        </p>
      </section>
      <section>
        <h2>5. Combien de temps</h2>
        <ul>
          <li>
            Session de connexion : 12 heures dans un navigateur ; dans les applications ALTAIR, 30 jours prolongés à
            l&apos;usage, 90 jours au plus après la connexion. Tentatives de connexion refusées : environ 1 jour.
          </li>
          <li>Copies des e-mails envoyés par ALTAIR : {duree("emails")}.</li>
          <li>
            Photos et signatures de pointage : 31 jours. Photos d&apos;étiquettes HACCP : 6 mois (le texte reste).
            Photos de réception et de nettoyage : {duree("photos_haccp")} (le relevé reste).
          </li>
          <li>
            Pointages : {duree("pointages")}. Les heures reportées dans le planning restent. Signatures de planning :{" "}
            {duree("signatures")}.
          </li>
          <li id="salaries">
            Salarié parti : son identité et ses documents sont retirés {duree("salarie_identite")} après son départ, son
            IBAN et son numéro de sécurité sociale {duree("salarie_banque")} après. Candidat non retenu :{" "}
            {duree("candidats")} après le dernier contact.
          </li>
          <li id="clients">
            Clients d&apos;un restaurant : nom, coordonnées et notes sont retirés {duree("clients")} après la dernière
            visite. Le restaurant les supprime plus tôt à votre demande.
          </li>
          <li>
            Le restaurant est prévenu {NOTICE_DAYS} jours avant l&apos;effacement d&apos;un salarié, d&apos;un candidat
            ou d&apos;un client. Il peut garder une fiche plus longtemps pour un motif précis, par exemple un litige.
          </li>
          <li>
            Autres données du restaurant, dont les plannings et les relevés d&apos;hygiène : tant que le compte existe.
            Le restaurant reste tenu de garder ce que la loi lui impose ; il le télécharge avant de fermer son compte.
          </li>
          <li>
            Adresse IP dans le journal des actions et appareils qui ne servent plus : {durationLabel(AUDIT_IP_MONTHS)}.
          </li>
          <li>
            Compte supprimé par un membre depuis « Mon compte », ou après connexion si le restaurant lui a retiré son
            accès : e-mail, mot de passe, appareils et réglages effacés aussitôt. Son nom reste sur les relevés et
            signatures que le restaurant doit garder.
          </li>
          {offerShown() && (
            <li>
              Abonnement : factures 10 ans après l&apos;année comptable (Code de commerce, art. L123-22), mandats de
              prélèvement et preuves de signature 5 ans après leur fin. Ils restent gardés si le compte est fermé.
            </li>
          )}
          <li>
            {offerShown() ? (
              <>
                Empreintes servant à n&apos;accorder qu&apos;une période gratuite par entreprise (SIREN, e-mail, nom et
                code postal du restaurant, transformés par un calcul à sens unique), avec la référence d&apos;une
                facture impayée s&apos;il y en a une : tant que le compte existe, puis 3 ans (intérêt légitime de
                l&apos;éditeur).
              </>
            ) : (
              <>
                Empreintes du SIREN, de l&apos;e-mail, du nom et du code postal du restaurant (calcul à sens unique),
                enregistrées seulement pour les comptes créés du 26 au 28 décembre 2026 : tant que le compte existe,
                puis 3 ans (intérêt légitime de l&apos;éditeur).
              </>
            )}
          </li>
          <li>
            Compte du restaurant fermé : données supprimées dans les 30 jours. Le journal des actions (sans les données
            sensibles, masquées) est gardé pour la preuve des modifications.
          </li>
          <li>
            Sauvegardes : ce qui est effacé d&apos;ALTAIR reste encore {BACKUP_KEEP_DAYS} jours au plus dans les copies
            de sauvegarde, puis en disparaît. Elles ne servent qu&apos;à remettre le service en marche après une panne.
          </li>
        </ul>
      </section>
      <section>
        <h2>6. Sécurité</h2>
        <p>
          Connexion chiffrée (HTTPS), mots de passe protégés (argon2id), blocage après plusieurs erreurs, données
          sensibles chiffrées, données de chaque restaurant isolées, journal des actions, sauvegardes quotidiennes.
          Aucune certification n&apos;est revendiquée.
        </p>
      </section>
      <section>
        <h2>7. Vos droits</h2>
        <p>
          Accès, correction, suppression, limitation, opposition et portabilité. Salariés et clients d&apos;un
          restaurant : adressez-vous d&apos;abord au restaurant. Sinon :{" "}
          <Value v={EDITOR.email} what="e-mail de contact" />. Réponse sous un mois. Vous pouvez aussi saisir la CNIL
          (cnil.fr).
        </p>
      </section>
    </LegalPage>
  );
}
