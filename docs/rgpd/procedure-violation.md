# Procédure en cas de violation de données (RGPD art. 33 et 34)

À appliquer par AJM (ALTAIR). Une violation = destruction, perte, modification, divulgation ou accès non autorisé à des
données personnelles, même par erreur (exemples : base copiée, sauvegarde perdue, mauvais destinataire d'un export,
compte d'un restaurant ouvert par une autre personne).

## Heure 0 : dès qu'un doute existe

1. Noter l'heure, ce qui a été vu et par qui (le délai de 72 h court à partir du moment où l'on sait).
2. Contenir : couper l'accès concerné (désactiver le compte, révoquer les sessions, changer la clé exposée, couper le
   service si besoin). Ne rien effacer : garder les journaux (journal d'audit chaîné, journaux Nginx et Docker).
3. Prévenir Jonas si ce n'est pas lui qui a vu le problème.

## Avant 24 h : évaluer

- Quels restaurants, quelles personnes, quelles données (identité, paie, NIR, IBAN, santé, mots de passe) ?
- Combien de personnes ? Les données étaient-elles chiffrées et la clé est-elle sûre ?
- Risque pour les personnes : faible, réel ou élevé.

## Avant 48 h : prévenir chaque restaurant concerné

Engagement du contrat de sous-traitance (`/sous-traitance`) : au plus tard 48 h après en avoir eu connaissance, par
e-mail au propriétaire du compte, avec la nature de la violation, les catégories et le nombre approximatif de personnes
et d'enregistrements, les conséquences probables et les mesures prises.

## Avant 72 h : CNIL

- Le **restaurant** (responsable de traitement) notifie la CNIL s'il y a un risque pour les personnes ; ALTAIR l'aide
  avec les éléments ci-dessus. Pour les comptes ALTAIR eux-mêmes (e-mails, mots de passe), **AJM** notifie la CNIL.
- Téléservice : notifications.cnil.fr. Une notification incomplète est possible puis complétée.
- Risque élevé : les personnes concernées sont aussi informées (art. 34), en mots simples.

## Après

- Inscrire l'incident au registre des violations (même sans notification) : date, faits, effets, mesures.
- Corriger la cause, puis faire relire la correction (test, audit).

## Registre des violations

| Date | Faits | Personnes et données | Notifié CNIL / restaurants | Mesures |
|---|---|---|---|---|
| (aucune à ce jour) | | | | |
