# Problèmes connus et limites

| Id | Gravité | Description | Contournement / plan |
|---|---|---|---|
| ~~K-001~~ | Résolu 28/11 | Double authentification TOTP livrée (v0.4.0) ; reste à l'activer sur le compte du porteur | `/profil` |
| ~~K-002~~ | Résolu 28/11 | Content-Security-Policy avec nonce (v0.4.0) | — |
| K-003 | Élevée | Isolation tenant applicative uniquement (pas de RLS) | Tests d'intégration en place ; T-006 |
| ~~K-004~~ | Résolu 28/11 | Limitation de débit par IP sur la connexion et la 2FA (v0.4.0) | — |
| K-005 | Moyenne | Un lot d'import ne peut pas encore être annulé | T-008 ; en attendant, corriger via la base avec trace manuelle (RUNBOOK) |
| K-006 | Moyenne | Invitations, réinitialisation de mot de passe et gestion des rôles absentes de l'interface | Script `pnpm db:create-admin` ; T-004/T-005 |
| K-007 | Moyenne | Charges proratisées en jours calendaires uniquement ; pas de TVA non récupérable | FINANCIAL_RULES §8 |
| K-008 | Info | Format d'export Cashpad non analysé ; seul le format ALTAIR v1 est accepté | T-009 |
| K-009 | Info | Le seed démo ne se réinitialise pas (triggers d'audit) : recréer la base de dev | RUNBOOK |
| K-010 | Info | Comparaisons N-1, budget et granularité horaire non implémentées | Phase 2 |
| K-012 | Moyenne | Sauvegardes stockées sur le même VPS | Activer la sauvegarde OVH et copier vers Object Storage (T-012) |
| K-013 | Info | Pas encore de supervision externe | T-013 |
| K-011 | Info | Le texte intégral du cahier des charges n'est pas encore versionné (synthèse uniquement) | T-001 |
| K-014 | Info | Serveur partagé avec Klencio : le jeton `/installation` reste dans `.env` après création du compte (sans effet, la page se ferme) | Le retirer du `.env` après la première connexion |
| K-015 | Moyenne | `/home/altair/.ssh/authorized_keys` contient encore 2 anciennes clés de déploiement (l'une affichée dans un terminal local le 28/11, l'autre sans clé privée), restreintes au compte altair | Révocation reportée par décision du porteur ; T-014 |
| K-016 | Info | Actions GitHub sur Node 20 (déprécié) | T-015 |
| K-017 | Moyenne | La 2FA reste facultative (bandeau d'alerte) : pas encore imposée par rôle | Rendre obligatoire pour propriétaire/administrateur une fois activée par le porteur |
| K-018 | Info | Perte de `ALTAIR_ENCRYPTION_KEY` = secrets 2FA illisibles | RUNBOOK ; sauvegarde de la clé avec T-012 |
| K-019 | Moyenne | Le résultat estimé compte les achats à la date de facture ; la consommation réelle entre deux inventaires est calculée sur la page Stocks mais n'alimente pas encore le résultat | Comparer avec la page Stocks ; intégration au résultat à faire |
| K-020 | Moyenne | Double comptage possible si des achats alimentaires/boissons sont saisis à la fois en factures (Achats) et en charges (Charges) | Avertissement sur la page Charges ; saisir les achats uniquement dans Achats |
| K-021 | Info | Factures d'achat saisies à la main : pas encore d'OCR ni de rapprochement Pennylane | Lots 7–8 |
| K-022 | Info | Coût des fiches techniques au dernier prix (achat ou mercuriale plus récente), tous établissements confondus ; la valorisation CUMP/FIFO ne concerne que le stock | ADR-024, ADR-033 |
| K-023 | Info | Pas encore de stock théorique (ventes × fiches), de DLC ni de menu engineering (sous-recettes livrées en v0.11.0) | Suite du lot 3 après import des ventes par plat |
| ~~K-024~~ | Résolu 28/11 | Les produits peuvent être créés sans facture (v0.7.0) | — |
| K-025 | Moyenne | Le stock en continu ne déduit pas encore les ventes (consommation théorique par plat) : entre deux inventaires, il ne baisse qu'avec les pertes | Ventes par plat (import caisse) + fiches techniques, étape ultérieure |
| K-027 | Info | Aucun envoi automatique des commandes : e-mail prérempli ou bon imprimable | Envoi réel seulement avec un fournisseur d'e-mail validé par le porteur |
| K-028 | Info | La pastille « Nouveautés » est mémorisée par navigateur (pas par compte) | Suffisant pour un usage personnel |
| K-029 | Info | Pas encore de photo jointe à une demande d'avoir | Module Documents (stockage de fichiers) |
| K-030 | Info | Une demande d'avoir créée depuis une facture sans réception pour un produit manquant : le stock reste surévalué jusqu'à la saisie de l'avoir | Saisir l'avoir dès réception, ou déclarer une perte |
| K-026 | Info | Un produit non compté lors du dernier inventaire est considéré à 0 | Compter tous les produits stockés lors de chaque inventaire |
| K-031 | Info | Pas de mode hors ligne : sans réseau, la saisie reste sur l'appareil (inventaire) mais ne peut pas être enregistrée | Enregistrer dès le retour du réseau ; service worker à envisager |
| K-032 | Info | Pas encore de commande multi-fournisseurs, de modèles de commande ni de scan de code-barres | Suite de l'étape téléphone |
| K-033 | Info | Les allergènes dépendent de ce qui est coché sur les fiches produits : ALTAIR ne les devine pas | Vérifier les étiquettes fournisseurs ; la fiche reste sous la responsabilité du restaurateur |
| K-034 | Info | Les anciens fichiers Excel (.xls) ne sont pas lus ; les formules des .xlsx sont lues à leur dernière valeur enregistrée | Réenregistrer en .xlsx ou .csv |
| K-035 | Info | Les alertes sont calculées à l'ouverture de la page : pas encore de notification e-mail ou push | Avec un prestataire d'envoi validé par le porteur |
| K-036 | Info | Le registre du personnel est un export CSV : pas encore de PDF signé ni de date de sortie par avenant (une ligne par embauche) | Documents RH, étape 4 du lot 4 |
| K-037 | Info | Les minima conventionnels HCR et le SMIC ne sont pas contrôlés à la saisie du salaire (ils changent par avenant) | À vérifier avec l'expert-comptable ; contrôle possible avec une grille datée |
| K-038 | Info | Le coût du planning est un coût brut estimé (heures × taux du contrat) : sans charges patronales, majorations d'heures supplémentaires, primes ni avantages en nature | Heures réelles et budget (étape 3) ; la paie reste celle du cabinet |
| K-039 | Info | Les alertes HCR sont une aide : pas de moyenne sur 12 semaines, pas de règles mineurs, veilleurs ou cadres au forfait | Compléter si besoin avec l'expert-comptable |
| K-040 | Info | La publication du planning ne prévient pas encore les salariés | Étape 6 (e-mails via Gmail) |
| K-041 | Info | Les heures réelles sont saisies par le responsable : pas encore de pointeuse (badge, QR, PIN) | Module Pointeuse (phase 4) |
| K-043 | Info | Les documents RH sont générés à la demande et non archivés ; pas encore de signature électronique | Étape 6 (signature électronique, PDF scellé conservé) |
| K-044 | Info | L'attestation pour France Travail n'est pas produite : elle est transmise par la DSN du cabinet de paie | Hors périmètre (DSN) |
| K-045 | Info | Le contrat à temps partiel ne détaille pas la répartition des heures par jour : à compléter à la main si nécessaire avant signature | Modèles relus par l'expert-comptable |
| K-046 | Résolu (v0.19.0) | Le lien d'invitation est envoyé par e-mail dès que la boîte Gmail est configurée ; il reste copiable | — |
| K-047 | Info | Messagerie rafraîchie toutes les 8 à 15 s (pas de temps réel) et sans notification e-mail des nouveaux messages | Notification des messages non lus si besoin |
| K-048 | Info | Les fichiers des salariés sont stockés dans PostgreSQL (5 Mo maximum) : volume à surveiller, sauvegardés avec la base | Stockage objet si le volume grandit |
| K-049 | Info | Les avertissements et la fin de période d'essai sont générés à la demande sans registre des sanctions ni contrôle des délais de la procédure disciplinaire (convocation, 2 jours ouvrables, 1 mois) ni du délai de prévenance | Registre et rappels de délais si besoin |
| K-050 | Info | Le RCS est imprimé avec le SIREN (9 premiers chiffres du SIRET), et les heures mensuelles de l'avenant sont recalculées à partir des heures hebdomadaires plutôt que reprises du modèle | Faire valider par l'expert-comptable |
| ~~K-051~~ | Résolu (v0.20.0) | Envoi Gmail confirmé depuis la production le 28/11/2026 (e-mail de test reçu). Rappel : Google révoque le mot de passe d'application si le mot de passe du compte change, à recoller alors dans Équipe › E-mails et signature | — |
| K-052 | Info | Signature électronique simple (eIDAS art. 3, Code civil 1366-1367), sans certificat qualifié ni horodatage par un tiers : suffisante pour un contrat de travail, à compléter par un prestataire qualifié en cas de besoin de preuve renforcée | Prestataire qualifié si besoin |
| K-053 | Info | Les e-mails partent juste après l'action ; en cas d'échec, ils sont retentés au prochain envoi ou au clic sur « Envoyer un e-mail de test » (pas de tâche planifiée) | Tâche planifiée si besoin |
| K-042 | Info | Le CA par jour provient des ventes importées (date de service) ; un service après minuit est compté sur la date du ticket | Ventes Cashpad par service quand l'export réel sera disponible |
| K-060 | Info | HACCP : les relevés sont horodatés à l'enregistrement ; un relevé oublié ne peut pas être saisi après coup avec une autre heure (choix d'intégrité). Pas encore de sonde connectée ni de rappel automatique par e-mail | Commentaire sur le relevé suivant ; sondes et rappels plus tard |
| K-061 | Résolu | HACCP : traçabilité, températures produit et dossier PDF livrés en v0.22.0 | — |
| K-063 | Info | Traçabilité : pas de lecture automatique du lot ou de la DLC sur la photo (saisie à la main), pas d'impression d'étiquettes de production ; le dossier PDF ne contient pas les photos (consultables dans ALTAIR) | Lecture de la photo et étiquettes imprimables plus tard |
| K-064 | Info | Températures produit et tâches : pas encore de rappel par notification ou e-mail à l'échéance (la page HACCP, la page Tâches et les Alertes le signalent) | Notifications plus tard |
| K-065 | Info | Maintenance : pas de contrats de maintenance ni de pièces détachées ; le coût des interventions n'est pas encore repris dans le résultat estimé (les factures d'entretien passent par Achats/Charges) | Plus tard |
| K-066 | Info | Compte Cuisine : créé depuis une fiche salarié (e-mail obligatoire) ; pas encore de compte partagé « tablette de cuisine » sans e-mail | Plus tard si besoin |
| K-067 | Info | Plan de salle : pas encore de fusion de tables ni de sélection multiple ; le zoom au pincement passe par le zoom du navigateur (boutons − / + dans l'éditeur) ; une table retirée puis remise reçoit un nouvel identifiant | Étapes suivantes du lot 6 |
| K-068 | Info | Réservations : pas encore de réservation en ligne par les clients, d'acompte ou d'empreinte bancaire, de SMS ni de rappel la veille ; TheFork/OpenTable/Digichef non connectés (accès partenaire à vérifier) | Plus tard, avec l'accord du porteur pour tout prestataire payant |
| K-069 | Info | La capacité compte les couverts par créneau d'arrivée et par service, pas l'occupation réelle des tables ; seule l'attribution de tables empêche le chevauchement (le service en direct montre l'occupation réelle) | Plus tard : capacité calculée sur les tables |
| K-070 | Info | Service en direct : mise à jour toutes les 30 s (pas de temps réel instantané) ; un client installé qui reste plus longtemps que prévu ne bloque pas automatiquement la réservation suivante sur la même table (la table apparaît « Occupée », à déplacer à la main) | Plus tard |
| K-085 | Info | Réputation : avis non lus automatiquement (Google, Tripadvisor, TheFork) tant que les accès API ne sont pas accordés ; réponse non publiée par ALTAIR ; pas encore d'analyse des thèmes (service, attente, prix) ni de réponse rédigée par l'assistant IA | Lecture Google après accord de l'API ; thèmes et IA plus tard |
| K-084 | Info | Automatisations : prévenir seulement (pas encore d'action automatique comme une commande ou un message client), pas de condition composée (ET/OU), pas de déclencheur sur un événement précis (devis accepté, réservation annulée) ni de notification push sur téléphone | Actions validées et événements avec l'étape suivante |
| K-083 | Info | Investissements : pas encore de reprise automatique du CA et de l'EBE d'un établissement ALTAIR, ni de différé d'amortissement, d'assurance emprunteur, de plusieurs prêts ou d'impôt sur les bénéfices ; comparaison des variantes dans la liste seulement | Reprise des chiffres et prêts multiples plus tard |
| K-082 | Info | Commercial : pas encore de formulaire public de demande (site, QR), pas de rappel par e-mail des relances, pas de vue en colonnes (kanban) ; la demande n'est pas créée automatiquement depuis un e-mail reçu | Formulaire public et rappels avec les automatisations |
| K-080 | Info | Pointeuse : code PIN seulement (pas encore de badge, de QR ni de photo à l'arrivée) ; hors ligne, la borne ne vérifie pas le code (pointage « à valider ») ; un salarié pointe dans son établissement de rattachement seulement ; report dans le planning limité à un shift par jour et par salarié ; pas encore d'export de paie | Badge/QR et export de paie plus tard |
| K-079 | Moyen | Assistant : aucun appel réel tant qu'aucune clé n'est ajoutée (accès depuis le serveur non vérifié) ; réponse affichée d'un bloc après le calcul (pas de défilement mot à mot) ; quatre outils seulement (pas de stocks, d'équipe ni d'achats) ; coût estimé au tarif public du modèle principal, à rapprocher de la facture Anthropic | Premier essai réel avec la clé du porteur, puis outils supplémentaires |
| K-078 | Info | Marketing : e-mails en texte simple (pas de mise en page ni d'image) ; pas d'en-tête `List-Unsubscribe` (lien dans le message) ; envoi par la boîte Gmail limité à 400 destinataires par campagne et 450 par jour ; pas de mesure d'ouverture ni de clic ; résultats = réservations des destinataires, pas de chiffre d'affaires par client ; SMS non disponibles (prestataire payant) | Prestataire d'e-mailing ou de SMS avec l'accord du porteur |
| K-077 | Info | Rapports : rapport au format PDF et CSV (pas de fichier .xlsx natif) ; lien de l'e-mail sans pièce jointe ; trésorerie seulement pour un établissement à la fois ; heure d'envoi approximative (passe toutes les 15 minutes à partir de 7 h) | Pièce jointe PDF et rappels d'échéance par e-mail plus tard |
| K-076 | Info | Documents : pas de lecture automatique du document (OCR) pour remplir l'échéance ; rappel dans les alertes seulement (pas encore d'e-mail de rappel) ; un fichier par document | OCR avec le lot IA, rappel par e-mail avec les rapports |
| K-075 | Info | Devis : pas de facture d'acompte ni de facture finale (Pennylane reste l'outil de facturation officiel) ; acompte noté à la main (pas de paiement en ligne) ; pas de modèles enregistrés (la duplication en tient lieu) | Paiement en ligne avec le prestataire choisi plus tard |
| K-074 | Moyen | Pennylane : chemins `/supplier_invoices`, `/customer_invoices`, `/transactions` et noms des champs déduits de la documentation, pas encore confirmés par un appel réel ; nom du fournisseur souvent absent des listes v2 (seul le libellé est affiché) ; lecture manuelle (bouton), pas de lecture automatique planifiée ; 5 000 pièces au plus par liste | Confirmer au premier jeton du Soleil d'Or, puis lecture quotidienne |
| K-072 | Info | Banque : pas de connexion directe à la banque (relevés à importer à la main) ; une opération importée ne se supprime pas (l'empreinte évite les doublons) ; les factures fournisseurs saisies avant le premier compte bancaire (plus de 120 jours avant son ouverture) ne comptent pas dans la prévision | Agrégateur bancaire plus tard, avec l'accord du porteur |
| K-073 | Info | Prévision : les salaires, l'URSSAF et la TVA ne sont pas encore calculés depuis le planning et les ventes (à saisir en flux prévus) ; les encaissements estimés reposent sur les opérations classées « ventes » | Plus tard |
| K-071 | Info | Fiches clients : pas de fusion de deux fiches en double (même client avec deux numéros), pas encore de tags ni de campagnes ; les consentements sont saisis par l'équipe (pas de formulaire client en ligne) | Fusion plus tard, campagnes avec le lot marketing |
| K-062 | Info | Check-lists et nettoyage : pas d'horaire imposé (ex. ouverture avant 10 h) ni de rappel ; « à faire » = pas encore faite aujourd'hui | Horaires et rappels avec les tâches planifiées (étape 4) |
| K-086 | Info | Boîte à idées propre à chaque organisation : la feuille de route est interne (pas de page publique ni de vote entre restaurants, faute d'inscription publique) ; la micro-question se souvient du « plus tard » dans le navigateur (un autre appareil peut la reposer une fois) | Quand ALTAIR ouvrira à d'autres restaurants |
| K-081 | Info | Notifications : pas de notification push sur téléphone, seulement la cloche et l'e-mail | À prévoir avec l'application installée |
