/**
 * Questions déjà comprises, rangées par sujet : une question inconnue est comparée à cette liste (`ressemblance.ts`).
 * Une phrase mal comprise s'ajoute ici, sous le bon sujet, sans accents ni ponctuation. « rien » : hors d'ALTAIR.
 * Phrases écrites pour ce besoin : aucune question d'un client n'est reprise.
 */
import type { IntentionId } from "./intentions";

export const PHRASES: Partial<Record<IntentionId | "rien", string>> = {
  compte_rendu: `
    comment s est passe samedi
    comment on s en est sorti hier
    en gros ca va le resto
    mets moi au courant
    j etais absent hier il s est passe quoi
    raconte la soiree d hier
    quels sont les chiffres a connaitre ce matin
    ou en est le restaurant
    la semaine a ete bonne
    dis moi tout sur hier
    fais moi un topo du mois
    fais moi le compte rendu de la semaine derniere
    raconte moi ma semaine
    est ce que l affaire tourne bien
    le resto a tourne comment hier
    comment s est passee la semaine
    est ce que novembre etait un bon mois
    compte rendu de la semaine
    bilan du mois dernier
    resume moi la semaine
    fais un point sur novembre
    la journee d hier c etait bien
    est ce que tout va bien
    fais le point
    prepare un rapport pour mon associe
    bilan de novembre
    dis moi si la semaine a ete bonne
    donne moi les chiffres importants
    un resume pour mon comptable
    comment se porte mon restaurant
    on a bien bosse cette semaine
    fais moi un topo
    les infos a retenir de la semaine
    raconte moi la journee d hier
    etat du restaurant
    recapitulatif de decembre
    bilan du week end
    quoi de neuf ce matin
    resume moi novembre
    fais le point sur la semaine
    comment se porte le resto
    les points importants du jour
    donne moi un apercu de la semaine
    dis moi comment s est passe hier
    le resume de la journee
    les infos cles de la semaine
    les chiffres essentiels du mois
    un petit bilan rapide
    fais le bilan de l annee
    que s est il passe hier
    que faut il savoir sur la semaine
    les points a retenir du mois
    comment ca se passe au restaurant
    comment on s en sort
    est ce que ca va le restaurant
    tout savoir sur la semaine derniere
    vue d ensemble du mois
    la journee s est bien passee
    le mois a ete bon
  `,
  anomalies: `
    des ventes anormales
    des mouvements anormaux
    un chiffre ne colle pas
    quel chiffre est faux
    qu est ce qui a derape
    quelque chose d etonnant cette semaine
    y a un probleme avec mes marges
    je dois m inquieter de quelque chose
    y a t il des ecarts suspects
    qu est ce qui devrait m inquieter
    il se passe un truc anormal
    y a t il des anomalies dans mes chiffres
    est ce que tout va bien dans mes chiffres
    qu est ce que je dois surveiller
    y a t il des anomalies
    quelque chose qui cloche
    un probleme dans mes comptes
    un truc bizarre dans les chiffres
    quelque chose cloche
    est ce que je dois m inquieter
    des ecarts de caisse
    y a un probleme quelque part
    un chiffre qui sort de l ordinaire
    quelque chose d anormal
    qu est ce qui cloche en ce moment
    des choses a surveiller
    y a un truc bizarre dans les chiffres
    quelque chose m echappe
    pourquoi le benefice baisse
    quelque chose cloche dans les chiffres
    est ce que tout est normal
    quelque chose ne tourne pas rond
    quelque chose doit m alerter
    des signaux d alerte
    des valeurs etranges dans les comptes
    un chiffre te semble faux
    rien d inquietant
    y a t il un souci dans les ventes
    de quoi dois je me mefier
    quels sont les ecarts inhabituels
    quels points sont a verifier
    est ce qu il y a des erreurs quelque part
  `,
  rentabilite: `
    qu est ce qui me tire vers le bas
    je gaspille de l argent ou
    quelles sont tes idees pour gagner de l argent
    aide moi a depenser moins
    comment redresser la barre
    ou faire des economies
    quoi changer pour etre plus rentable
    mes depenses sont trop hautes que faire
    donne moi des pistes pour gagner en marge
    comment ameliorer ma rentabilite
    que me conseilles tu pour gagner plus
    comment baisser mes charges
    comment ameliorer ma marge
    comment gagner plus d argent
    donne des conseils pour reduire mes couts
    comment gagner plus
    ou est ce que je peux economiser
    donne moi des conseils pour ameliorer le restaurant
    comment reduire mes couts
    ou je perds de l argent
    quoi ameliorer en priorite
    donne moi 3 idees pour gagner plus
    comment faire mieux
    ou est ce que je perds de l argent
    qu est ce que je peux couper comme depenses
    que ferais tu pour ameliorer les marges
    sur quoi je peux economiser
    comment gagner de l argent
    ou part l argent perdu
    quelles depenses puis je couper
    quelles depenses peut on reduire
    comment baisser mes depenses
    comment faire baisser la facture
    des idees pour ameliorer les resultats
    que peut on ameliorer
    qu est ce qui plombe ma marge
    comment augmenter mes benefices
    quels sont mes leviers
    aide moi a etre plus rentable
    sur quel poste faire des economies
    que me conseilles tu pour gagner davantage
    quoi optimiser en premier
    on depense trop comment reduire
  `,
  prevision_ca: `
    le ca probable du mois
    le chiffre probable de demain
    quel ca esperer pour le 31
    combien de reservations et de chiffre demain
    tu penses qu on fera combien en janvier
    ca s annonce comment ce week end
    est ce que demain sera charge
    prevois moi la fin du mois
    le week end prochain va donner quoi
    on attend combien de chiffre pour noel
    quel ca est prevu la semaine prochaine
    prevois mes ventes de janvier
    quel chiffre esperer pour le nouvel an
    ca va donner quoi la semaine prochaine
    estime le chiffre de samedi
    quel ca prevu demain
    prevision de la semaine prochaine
    a combien dois je m attendre samedi
    t as une idee du ca qu on va faire a la saint valentin
    prevision pour le 31 decembre
    combien on fera ce week end
    demain ca va etre plein
    y aura du monde samedi
    a quoi m attendre pour les fetes
    je peux esperer combien en janvier
    combien on aura fait a la fin du mois
    noel ca va donner quoi
    la semaine prochaine sera chargee
    le mois de janvier s annonce comment
    combien de couverts prevus demain
    on va faire combien samedi
    faut il s attendre a du monde demain
    estimation des recettes de janvier
    combien on devrait faire dimanche
    la semaine prochaine sera bonne
    tu prevois combien de clients vendredi
    combien va t on faire demain
    combien on devrait encaisser samedi
    combien devrait on faire la semaine prochaine
    quel chiffre attendre pour le week end
    il y aura du monde vendredi
    est ce que ca va etre plein samedi
    est ce que la soiree sera calme
    le mois prochain s annonce bien
    estimation du chiffre de janvier
    estimation des ventes de la semaine
    a quoi m attendre ce week end
    tu vois combien pour dimanche
    combien de clients attendus demain
    affluence prevue ce week end
    on finira le mois a combien
    le chiffre attendu fin decembre
    les fetes vont donner combien
    la semaine prochaine sera calme
  `,
  objectif: `
    combien de chiffre par jour pour tenir l objectif
    il reste combien a vendre pour le but
    on est dans les temps pour l objectif
    objectif de decembre atteint
    il me manque combien pour l objectif
    ou en est mon objectif du mois
    objectif du mois
    est ce que je vais atteindre mon objectif
    je vais atteindre mon objectif
    il me manque combien pour l objectif du mois
    on est en avance sur l objectif
    le but du mois est atteint
    ou j en suis de mon objectif
    est ce que je vais y arriver ce mois ci
    combien pour atteindre le budget
    on est loin de l objectif
    combien il manque pour atteindre le but du mois
    on va y arriver ce mois ci
    je suis a combien de pour cent de mon objectif
    ou en est on de l objectif
    on va atteindre l objectif
    l objectif est il tenu
    reste combien a faire pour l objectif
    suis je en retard sur mon objectif
    on a rempli l objectif du mois
    la cible du mois est elle atteinte
    est ce qu on tient le budget
    quel est mon but ce mois ci
    pourcentage de l objectif realise
    on est a combien du but
  `,
  seuil: `
    a quel chiffre je couvre tout
    combien par jour pour ne pas perdre
    a combien de couverts je suis a l equilibre
    quel chiffre minimum pour tenir
    quel est mon seuil de rentabilite
    a partir de combien je gagne de l argent
    seuil de rentabilite
    combien faut il que je fasse par jour pour etre rentable
    a partir de combien de couverts je gagne ma vie
    combien je dois vendre pour couvrir mes frais
    il faut faire combien par jour pour ne pas perdre d argent
    mon point mort
    combien de clients il me faut pour etre rentable
    seuil mensuel
    combien de tables je dois faire pour ne pas perdre d argent
    il faut vendre combien pour couvrir les frais
    quand est ce que je rentre dans mes frais
    combien dois je faire pour etre a l equilibre
    combien dois je encaisser pour ne rien perdre
    quel chiffre pour couvrir mes charges
    quand vais je rentrer dans mes frais
    a quel moment je commence a gagner de l argent
    le minimum a vendre par jour
    combien de clients pour etre rentable
    quel ca minimum par mois
    mon point d equilibre
    combien il faut faire par jour pour payer les charges
  `,
  ca: `
    vendredi 13 on a fait combien
    on a depasse les 5000 hier
    les recettes sont en hausse ou pas
    le ca de cette annee contre celle d avant
    total ventes 14 decembre
    ca a encaisse fort dimanche
    j ai fait quoi comme chiffre avant hier
    evolution des ventes sur trois mois
    donne moi les chiffres de la veille
    qu est ce que ca donne depuis lundi
    la recette de dimanche soir
    combien de rentrees d argent depuis debut decembre
    on a pris combien jeudi midi
    est ce que decembre demarre mieux que l an passe
    la caisse d hier donne quoi
    le chiffre de lundi dernier
    on a tourne a combien ce week end
    combien avons nous fait hier
    quel est mon ca ce mois ci
    combien le restaurant a rapporte en octobre
    combien d argent est rentre cette semaine
    on a fait combien samedi soir
    c est quoi le chiffre d hier
    montre moi les ventes de la semaine
    recettes du week end
    combien on a encaisse lundi
    mon ca par rapport a l annee derniere
    ca de noel
    compare novembre et octobre
    c est mieux que l an dernier
    j ai fait combien de chiffre depuis lundi
    mes ventes baissent ou montent
    est ce qu on fait mieux que le mois dernier
    quel est le total encaisse vendredi
    ca marche mieux que d habitude
    chiffre du mois en cours
    le ca est bon ce mois
    on fait combien en moyenne par jour
    total des ventes du 12 decembre
    hier on a bosse pour combien
    c etait calme lundi
    on est en avance sur l an dernier
    donne le chiffre de ce midi
    recettes de la semaine
    ca a donne quoi samedi
    combien est rentre dans la caisse aujourd hui
    on a fait mieux que mardi dernier
    les ventes baissent elles
    compare juin et juillet
    les ventes en terrasse
    ca a marche hier soir
    combien on a encaisse la semaine passee
    le chiffre du mois en cours stp
    on fait moins que l annee passee ou pas
    montant des ventes entre le 1er et le 15
    le service de midi a fait combien
    les ventes uber eats
    combien a t on encaisse hier
    quel montant de ventes ce mois ci
    on en est a combien aujourd hui
    combien on a fait depuis le debut du mois
    montre le chiffre du week end
    les ventes de cette semaine contre la semaine derniere
    on a fait plus que l annee derniere
    est ce qu on vend moins qu avant
    est ce que les ventes progressent
    on est au dessus de l an dernier
    quel total pour la journee
    combien ca a rapporte vendredi soir
    on a gagne combien en caisse hier
    notre recette du jour
    le chiffre hors taxe de novembre
    difference de chiffre entre octobre et novembre
    ca monte ou ca descend les ventes
    on a bien vendu hier
    combien de chiffre par semaine
    combien de chiffre en moyenne
    hier on a travaille pour combien
    on tourne a combien par jour
    combien sont rentres hier soir
    notre plus gros chiffre
  `,
  couverts: `
    ca fait combien par personne
    la moyenne par client
    nos clients consomment pour combien
    combien on a servi de clients a midi
    combien de personnes sont passees cette semaine
    le ticket moyen a chute
    un client laisse combien en moyenne
    il y a eu combien de tables dimanche
    on a eu du monde samedi midi
    combien de couverts jeudi
    quel est mon ticket moyen ce mois ci
    combien d additions hier soir
    depense par client
    les gens depensent combien en moyenne
    combien de monde dimanche dernier
    quel est mon ticket moyen
    j ai vendu combien de couverts en octobre
    panier moyen de la semaine derniere
    nombre de clients hier
    le ticket moyen du soir
    combien de clients par service
    on a servi combien d assiettes samedi
    combien de personnes sont venues manger hier
    frequentation du mois
    panier moyen en baisse
    le nombre de tables servies hier
    combien de clients on perd
    addition moyenne
    combien de personnes ont mange hier
    nombre d assiettes servies dimanche
    combien depense un client
    le ticket par personne monte ou baisse
    combien de repas ce week end
    la salle etait pleine vendredi
    les gens depensent combien chez nous
    panier moyen du soir
    combien de gens sont venus samedi
    combien de personnes ont dine hier
    combien de clients avons nous servis
    combien de repas servis ce mois
    combien de repas avons nous fait
    la salle etait remplie hier
    le restaurant etait plein samedi
    on a rempli la salle vendredi
    combien de tables on a faites
    combien par tete en moyenne
    depense moyenne d une table
    combien met un client chez nous
    le ticket moyen est en baisse
    l addition moyenne du midi
    moins de clients que le mois dernier
    la frequentation baisse
    est ce qu il y avait du monde dimanche
    combien de clients par jour
  `,
  ventes_detail: `
    quelle part du chiffre vient de la livraison
    livraisons deliveroo
    livraisons uber eats hier
    commandes uber eats du mois
    combien on fait avec deliveroo
    qui est mon meilleur vendeur
    le chiffre du bar par rapport a la salle
    vers quelle heure c est le coup de feu
    quels sont nos jours forts
    le dimanche soir vaut le coup
    part des plats a emporter
    quel jour je devrais fermer
    les heures creuses c est quand
    entre midi et le soir c est lequel le plus fort
    quel service marche le mieux
    quelle est la part du midi et du soir
    c est quand qu on vend le plus
    le soir ca represente combien
    a quelle heure on a le plus de monde
    ventes midi et soir
    est ce qu on fait plus le midi ou le soir
    quel jour marche le mieux
    vente a emporter ce mois
    quel est le meilleur jour de la semaine
    le lundi ca vaut le coup d ouvrir
    combien de temps mort en semaine
    heure de pointe
    part des boissons dans les ventes
    quel soir est le plus faible
    la vente a emporter ca represente combien
    est ce que le midi est rentable
    le dimanche rapporte plus que le lundi
    la terrasse fait combien
    quand est ce qu on est le plus charge
    quel est mon meilleur jour
    ventes par categorie
    le midi rapporte plus que le soir
    les desserts marchent bien
    combien par serveur
    quel jour est le plus faible
    notre plus grosse journee du mois
    a quelle heure ca se remplit
    combien rapporte chaque serveur
    quelle journee est la plus forte
    quel est notre pire jour
    quelle est la plus grosse journee du mois
    la meilleure journee de la semaine
    les jours ou on fait le moins
    a quelle heure arrive le gros des clients
    quand est ce que la salle se remplit
    le creneau le plus calme
    le service du soir est il meilleur que le midi
    le midi rapporte t il autant que le soir
    qui vend le plus parmi les serveurs
    chiffre par serveur
    ventes de chaque serveur
    quel serveur fait le plus de ventes
    combien rapporte la terrasse
    part de la livraison dans les ventes
    combien viennent d uber eats
    vente sur place ou a emporter
    est ce rentable d ouvrir le dimanche
    vaut il mieux fermer le lundi
    quel mois est le plus fort
    repartition des ventes entre plats et boissons
    les boissons font combien des ventes
    c etait tranquille mardi
  `,
  meilleures_ventes: `
    le tiramisu se vend bien
    la tarte part bien
    le vin rouge se vend mieux que le blanc
    combien de burgers j ai sortis
    ce que les clients ne commandent jamais
    quel est le plat numero un
    combien de desserts partis hier
    qu est ce qui ne se vend pas
    les clients prennent quoi en dessert
    quel vin on vend le plus
    les plats stars du mois
    quels sont les produits les plus vendus
    quels cocktails se vendent bien
    classement des plats
    on vend combien de pizzas
    le dessert le plus vendu
    qu est ce que les clients commandent le plus
    top 5 des ventes
    quel plat se vend le mieux
    les plats les moins vendus
    flop des ventes
    le dessert le plus demande
    on vend plus de vin ou de biere
    qu est ce qui se vend le moins
    mes 5 best sellers
    les cocktails se vendent bien
    quel vin part le mieux
    les plats que personne ne prend
    top 10 des plats
    on a vendu combien de tartares
    qu est ce qui se vend le mieux
    quel plat ne sort jamais
    combien de bouteilles de vin vendues
    classement des plats vendus
    les entrees les plus demandees
    quelle boisson part le plus
    combien de pizzas ce mois
    combien de menus enfants vendus
    quel plat plait le plus
    quel plat est le plus commande
    qu est ce qui part le mieux en ce moment
    qu est ce qui part le moins
    les plats qui ne se vendent pas
    nos produits vedettes
    que mangent les clients
    que boivent les clients
    quelle biere se vend le plus
    quel cocktail est le plus demande
    liste des plats les plus vendus
    les entrees qui marchent
    le plat prefere des clients
    combien de pizzas vendues
    combien de verres de vin vendus
    nombre de cafes vendus
    quantite de burgers vendus
    le numero un des ventes
    les invendus de la carte
  `,
  tva: `
    tva sur l alcool
    combien je dois mettre de cote pour la tva
    tva du trimestre
    combien de tva collectee le mois dernier
    combien de tva je dois
    combien de tva j ai collecte
    combien de tva je vais devoir
    montant de la tva a reverser
    la tva du trimestre
    tva collectee
    combien de tva je dois ce mois
    taxe collectee en novembre
    tva a payer ce trimestre
    quel montant de taxe sur les ventes
    combien je reverse a l etat en tva
    taxe sur la valeur ajoutee du mois
    tva a 10 et a 20
    detail de la tva par taux
    tva facturee aux clients
  `,
  paiements: `
    combien d american express
    titres resto du mois dernier
    combien de liquide dans les ventes
    les paiements par telephone
    total carte bancaire de la semaine
    qui paie encore en liquide
    combien en cheques vacances
    combien en cheque
    combien par cheque
    combien en cheque le 12 decembre
    quelle part de paiements par carte ce mois ci
    part des cartes bleues
    part de la carte bancaire
    tickets restaurant du mois
    combien en especes hier
    paiements
    part des paiements en carte
    combien en ticket resto
    les clients paient surtout comment
    combien de cheques ce mois
    part du liquide
    combien par carte aujourd hui
    la part de la carte bleue
    pourboires du mois
    combien de ticket restaurant encaisses
    les clients paient comment
    combien de reglements en liquide
    combien paye en carte
    les tickets resto representent combien
    total des especes de la semaine
    montant des cheques vacances
    comment les gens reglent
    part du sans contact
    quel moyen de paiement est le plus utilise
    combien en titres restaurant
    combien de pourboires
  `,
  personnel: `
    combien coute une journee de travail de l equipe
    le staff me prend quelle part
    mes serveurs coutent combien par mois
    trop d heures ce mois
    la main d oeuvre me revient a combien
    j ai paye combien de salaires
    quel pourcentage du ca part dans les salaires
    mon personnel est il productif
    la paie de novembre a coute combien
    ca me coute combien les salaires
    analyse ma masse salariale du mois
    les charges salariales sont trop hautes
    cout de mes serveurs
    mon equipe me coute combien
    masse salariale du mois dernier
    combien je paye mes employes
    cout des salaires en novembre
    est ce que j ai trop de personnel
    mes salaries me coutent combien
    ratio salaires sur chiffre d affaires
    heures sup de l equipe
    productivite de la salle
    masse salariale de decembre
    combien coute une heure de travail
    cout de la salle vs la cuisine
    combien d heures ont fait mes serveurs
    je depense trop en salaires
    cout de l equipe en decembre
    qui a fait des heures en trop
    combien me coute l equipe
    les salaires pesent combien
    trop de personnel par rapport aux ventes
    combien d heures sup ce mois
    combien j ai verse aux salaries
    le personnel coute trop cher
    taux de masse salariale de novembre
    combien d heures travaillees cette semaine
    charges sociales du mois
    combien me coutent mes salaries
    combien je verse a mes employes
    combien je paie mes salaries par mois
    total des salaires verses
    l equipe pese combien sur les ventes
    part des salaires dans le chiffre
    les salaires sont ils trop eleves
    cout de l equipe la semaine derniere
    cout du travail
    combien d heures payees
    combien d heures supplementaires faites
    les heures sup coutent combien
    ai je trop de personnel
    productivite de l equipe
    chiffre par heure travaillee
    cotisations du mois
    montant de la paie
  `,
  matiere: `
    part de la viande dans les couts
    la viande pese combien dans les couts
    ratio de bouffe
    je depense trop en produits
    mes ingredients coutent trop
    ratio matiere de la semaine
    quel est mon cout matiere
    est ce que je depense trop en marchandise
    la bouffe me coute combien
    food cost du mois
    cout des marchandises
    mon cout matiere est il trop eleve
    le cout matiere est trop haut
    food cost de novembre
    ratio matiere
    cout des ingredients
    je suis a combien de food cost
    ratio nourriture
    mon ratio matiere est bon
    la nourriture me coute combien
    mon food cost derape
    pourcentage de matiere premiere
    part de la matiere dans les ventes
    la marchandise coute combien
    cout des produits
    cout de la nourriture
    mon food cost est il bon
    le cout matiere a augmente
    ratio des achats sur les ventes
    ratio boissons
    trop de depenses en marchandise
    combien de matiere premiere consommee
    pourcentage de nourriture
  `,
  prime_cost: `
    total personnel et marchandises
    salaires et marchandises sur le ca
    matiere et personnel reunis
    mon prime cost est correct
    quel est mon prime cost ce mois ci
    quel est mon prime cost
    prime cost
    matiere plus salaires ca fait combien
    addition salaires et matiere
    salaires et matiere ensemble
    salaires plus matiere
    somme des salaires et de la marchandise
    cout matiere et personnel cumule
    cumul personnel et matieres
    total matiere plus main d oeuvre
  `,
  marge: `
    quel pourcentage je garde sur les ventes
    je marge a combien
    marge brute en pourcentage
    quelle est ma marge brute
    marge brute de novembre
    je veux connaitre ma marge
    marge sur le vin
    taux de marge brute
    ma marge s est degradee
    quelle marge je fais
    ma marge brute
    la marge du mois dernier
    marge nette du mois
    il me reste combien apres avoir paye la marchandise
    ma marge brute de novembre
    ma marge est elle correcte
    que reste t il apres les achats
    que reste t il apres la marchandise
    combien je garde apres avoir paye les produits
    taux de marge du mois
    marge globale du restaurant
    la marge a baisse
  `,
  resultat: `
    le restaurant est il en perte
    est ce que je suis en perte ce mois ci
    suis je en perte
    on a fini dans le vert
    novembre etait rentable
    a la fin il me reste combien dans la poche
    on a fait du benefice en octobre
    le mois est il positif
    est ce que je gagne ma vie avec ce resto
    combien gagne le restaurant
    combien gagne le restaurant ce mois ci
    quel est mon resultat estime ce mois ci
    je suis dans le rouge
    j ai gagne combien en vrai
    est ce que je suis rentable
    combien j ai gagne le mois dernier
    benefice de novembre
    on est dans le rouge ce mois ci
    est ce que je perds de l argent
    benefice net de l annee
    il me reste quoi a la fin
    je gagne combien par mois en vrai
    mon restaurant est il rentable
    combien je perds
    combien il reste une fois tout paye
    est ce que je suis beneficiaire
    resultat net novembre
    on a perdu de l argent en novembre
    rentabilite du restaurant
    benefice par jour
    je gagne combien vraiment
    on est dans le rouge
    suis je beneficiaire
    combien je me fais par mois
    le restaurant est il rentable
    on perd de l argent
    benefice net d octobre
    est ce que je gagne de l argent
    combien je gagne au final
    combien il me reste a la fin du mois
    combien il reste une fois les charges payees
    combien reste t il quand tout est paye
    est ce que l affaire est rentable
    on gagne ou on perd
    le mois est il beneficiaire
    le mois est il dans le positif
    on a perdu de l argent ce mois ci
    combien on se fait par mois
    mon gain net
    quel benefice ce mois
    est ce qu on est dans le vert
    combien d impots je vais payer
  `,
  charges: `
    prix du gaz ce mois
    prix de l electricite
    internet et telephone par mois
    quel poste me coute le plus
    le loyer c est combien
    quelles depenses reviennent tous les mois
    total des charges de novembre
    quelles sont mes plus grosses charges
    mes depenses du mois
    ou part mon argent
    quel est le loyer
    qu est ce qui me coute le plus
    loyer et electricite ca fait combien
    facture d electricite en hausse
    mes frais fixes
    combien me coute le gaz
    combien me coutent les abonnements
    le loyer pese combien
    combien je paye d electricite
    le total des charges fixes
    depenses d energie
    a combien s elevent le loyer et l electricite
    mes abonnements coutent combien
    combien de frais fixes
    combien je paie d electricite
    combien je paie de loyer
    combien coute le gaz
    facture d electricite
    facture d eau
    combien partent en frais
    liste des depenses fixes
    depenses de fonctionnement
    mes plus grosses depenses
    qu est ce qui coute le plus
    combien d abonnements
    frais bancaires du mois
    combien coute l assurance
    combien coute le comptable
    total des frais du mois
    depenses qui reviennent chaque mois
  `,
  tresorerie: `
    combien de liquidites devant moi
    combien de cash
    quand est ce que je n aurai plus d argent
    je peux acheter un four sans etre a decouvert
    il y a combien a la banque ce matin
    argent sur le compte pro
    je peux tenir combien de temps
    ou en est la banque
    combien ai je en banque
    je peux payer les salaires ce mois ci
    aurai je assez de treso fin du mois
    solde en banque
    combien il me reste sur le compte
    est ce que je vais etre a decouvert
    est ce que je pourrai payer les salaires a la fin du mois
    combien j ai en banque
    on tient jusqu a quand avec l argent qu on a
    solde du compte
    j ai de quoi finir le mois
    ma tresorerie dans un mois
    est ce que la banque est a zero
    argent disponible
    combien sur le compte
    j ai assez pour payer les salaires
    argent disponible en banque
    combien j ai a la banque
    quel est mon solde
    combien d argent il me reste
    combien d argent disponible
    est ce que j ai de quoi payer
    vais je finir a decouvert
    la banque est dans le rouge
    combien de temps je peux tenir
    combien de mois d avance
    l argent va manquer
    combien sur le compte bancaire
    prevision de tresorerie
    aurai je assez en fin de mois
    est ce que je peux investir
  `,
  a_payer: `
    total que je dois aux fournisseurs
    montant du aux fournisseurs
    j ai des retards de paiement
    liste des factures a payer avant la fin de l annee
    qui me reclame de l argent
    prochaine facture a regler
    les fournisseurs que je n ai pas payes
    combien je dois sortir d ici la fin du mois
    quelles factures dois je payer cette semaine
    quels fournisseurs je n ai pas encore payes
    qu est ce que je dois regler vendredi
    a qui je dois de l argent
    quelles factures dois je payer
    quelles factures sont en retard
    echeances de la semaine
    combien je dois aux fournisseurs
    je dois combien a metro
    y a t il des factures que j ai oublie de payer
    qu est ce que je dois regler cette semaine
    je suis en retard sur des paiements
    ce que je dois aux fournisseurs
    prochaine facture a payer
    mes impayes
    quelles factures arrivent a echeance
    je dois de l argent a qui
    des factures en retard
    prochaines echeances de paiement
    ce que je dois a metro
    factures pas encore reglees
    combien je dois a metro
    que dois je payer
    qui dois je payer
    quelles factures restent a regler
    les factures non payees
    les factures non reglees
    ce qu il reste a payer
    quels paiements arrivent
    quelle facture arrive a echeance
    des factures oubliees
    ai je paye tous mes fournisseurs
    montant des dettes
    qui attend son reglement
  `,
  hausses: `
    la viande est devenue chere
    les fournisseurs abusent sur les prix
    quel produit a pris 10
    metro a augmente
    quels produits coutent plus cher qu avant
    quels prix fournisseurs ont augmente
    tarifs qui ont bouge
    quels prix ont augmente
    qu est ce qui a augmente
    le beurre a t il augmente
    quel fournisseur a augmente ses tarifs
    quels produits sont devenus plus chers
    je paie trop cher mes fournisseurs
    qui a monte ses prix
    les produits en hausse
    le beurre a encore augmente
    quel fournisseur a monte ses tarifs
    pourquoi mes achats coutent plus cher
    le prix du saumon a bouge
    les prix qui flambent
    qu est ce qui a augmente chez mes fournisseurs
    quels produits ont pris de l augmentation
    quel fournisseur devient plus cher
    les tarifs qui grimpent
    qu est ce qui a flambe
    qui a augmente ses prix
    est ce que la viande a augmente
    le beurre coute plus cher
    inflation sur mes produits
    les augmentations du mois
    quels articles sont plus chers qu avant
  `,
  livraisons: `
    que nous apporte le fournisseur demain
    qu est ce que metro m apporte demain
    j attends encore quelle marchandise
    livraison de ce matin complete
    le poisson arrive quand
    quelles commandes je n ai pas recues
    le livreur passe a quelle heure
    quelles livraisons sont attendues aujourd hui
    livraisons du jour
    quelles commandes sont en retard
    qu est ce qui arrive demain comme livraison
    qu est ce qu on recoit demain
    la livraison de ce matin etait complete
    quand arrive la commande de legumes
    il manquait des choses dans la livraison d hier
    on attend quelles livraisons
    le camion passe quand
    receptions du jour
    le livreur est en retard
    qu est ce qui arrive demain comme marchandise
    metro livre quand
    ma commande de poisson est passee
    j attends quoi comme livraison
    la commande de demain est bien partie
    qu est ce que je recois demain
    qu est ce qui doit arriver
    qu est ce qui est livre aujourd hui
    quand arrive la commande
    quand passe le livreur
    a quelle heure vient le camion
    quels fournisseurs livrent demain
    quelles commandes sont en route
    la commande est elle arrivee
    la commande est elle bien partie
    des livraisons en retard
    des commandes pas recues
    ce que j attends des fournisseurs
  `,
  avoirs: `
    combien doit me rendre le fournisseur
    metro doit me rendre combien
    quel fournisseur ne m a pas rembourse
    des avoirs a reclamer
    quels avoirs fournisseurs sont en attente
    avoirs en attente
    qui me doit un avoir
    le fournisseur m a rembourse
    mes avoirs en attente
    un fournisseur me doit de l argent
    avoirs non recus
    remboursements en attente des fournisseurs
    des avoirs pas encore recus
    quel fournisseur doit me rembourser
    quels remboursements j attends
    remboursement attendu d un fournisseur
    montant des avoirs
    produits manquants a me rembourser
    litige sur une livraison
    les credits fournisseurs
  `,
  stock: `
    ou en sont les stocks de vin
    ou en est la reserve
    je n ai plus de quoi
    que faut il acheter pour demain
    il y a encore du champagne
    faire le point sur les stocks
    on va manquer de quoi ce week end
    il me reste assez de farine
    quels produits sont en rupture
    quels produits sont presque finis
    qu est ce qui va manquer
    j ai encore des tomates
    est ce qu il reste du lait
    rupture de stock
    il manque quoi en stock
    qu est ce que je dois commander
    valeur de mon stock
    il me reste du saumon
    qu est ce qu il faut commander
    je gaspille beaucoup
    j ai assez de vin pour le week end
    qu est ce qui est en rupture
    combien de bouteilles de rouge en cave
    je vais manquer de quoi
    dernier inventaire
    combien il reste de cafe
    produits a recommander
    il reste du beurre
    qu est ce qu il faut recommander
    il manque quoi en reserve
    je suis en rupture de quoi
    les produits a commander
    combien de farine il reste
    ai je encore du vin
    est ce qu il reste des oeufs
    de quoi je vais manquer
    quels produits manquent
    qu est ce qui est presque fini
    qu est ce qui est epuise
    que faut il racheter
    quoi racheter
    qu est ce que j ai en reserve
    qu est ce que j ai en cave
    combien vaut mon stock
    etat des stocks
    les produits qui se perdent
    combien on jette
    combien de pertes
    stock de boissons
  `,
  prix_produit: `
    le cafe me revient a combien
    combien le kilo de saumon
    le moins cher pour les oeufs c est qui
    combien vaut le kilo de boeuf
    quel est le prix du saumon
    combien me coute la viande
    le saumon est a combien
    combien je paye le poulet
    combien coute le beurre
    prix de la tomate
    le prix du beurre a bouge
    le prix de la viande
    combien coute un kilo de tomates
    le saumon a pris combien
    le prix de l huile d olive
    le cafe est a combien chez mon fournisseur
    tarif du poulet
    chez qui la farine est la moins chere
    combien coute le kilo de tomates
    le cout du cafe
    a combien je touche l huile d olive
    prix d achat du boeuf
    prix du kilo de boeuf
    combien je paie le beurre
    combien je paie la farine
    a combien est le saumon
    combien vaut le litre de lait
    combien vaut la caisse de tomates
    qui vend le beurre le moins cher
    ou acheter les tomates moins cher
    le meilleur tarif pour le poulet
    comparer le prix du cafe
    cout du cafe
    cout du kilo de pommes de terre
    le dernier prix du poisson
  `,
  achats: `
    j achete trop chez pomona
    liste des achats de boissons
    combien de commandes passees chez transgourmet
    combien ai je achete ce mois ci, et chez qui
    depenses fournisseurs d octobre
    combien j ai achete de viande
    combien j ai depense chez metro
    mes achats de la semaine
    mon plus gros fournisseur
    total des achats de novembre
    qui sont mes principaux fournisseurs
    qu ai je achete cette semaine
    montant des factures fournisseurs de novembre
    mes depenses chez transgourmet
    combien de commandes passees cette semaine
    combien j achete de viande par mois
    depense totale en boissons
    chez quel fournisseur je depense le plus
    j ai achete pour combien chez metro
    total achete en novembre
    mes plus gros fournisseurs
    combien j ai depense en legumes
    combien j ai achete ce mois ci
    combien j ai depense en viande
    combien j ai commande cette semaine
    total des achats
    montant des achats par fournisseur
    quel fournisseur me coute le plus
    chez qui j achete le plus
    liste de mes fournisseurs
    depenses en poisson
    budget legumes du mois
    commandes passees cette semaine
  `,
  plats: `
    combien rapporte le menu du midi
    le tartare je le vends assez cher
    quels plats me font perdre de l argent
    quel dessert a la meilleure marge
    combien me coute une entrecote frites
    la carte est elle bien equilibree
    quels plats rapportent le plus
    la rentabilite de ma carte
    je devrais retirer quel plat
    combien me rapporte l entrecote
    quels plats sont les plus rentables
    marge du burger
    quels plats retirer de la carte
    quel plat me rapporte le plus
    mon burger est il rentable
    a quel prix vendre ma pizza
    l entrecote je gagne combien dessus
    faut il augmenter le prix du tiramisu
    cout d une portion de lasagnes
    le steak me coute combien a faire
    mes recettes les moins rentables
    quel plat supprimer
    ma carte est elle trop longue
    marge du magret
    quel plat est mal vendu
    le burger est il rentable
    quels plats enlever de la carte
    je devrais augmenter le prix de quel plat
    combien coute a faire une blanquette
    marge sur la formule midi
    quels plats sont rentables
    quel plat gagne le plus
    quel plat rapporte le moins
    quels plats enlever
    quels plats changer de prix
    faut il augmenter mes prix
    faut il augmenter le prix du burger
    combien je gagne sur une pizza
    combien me coute un burger
    combien me revient une salade
    cout de revient des plats
    marge sur les desserts
    marge du plat du jour
    la carte est elle rentable
    mon menu du midi est il rentable
    a combien vendre la blanquette
    la fiche technique du burger
    les plats trop chers a faire
  `,
  planning_propose: `
    prepare la semaine de l equipe
    monte moi l equipe de samedi
    je mets combien de serveurs dimanche midi
    faut il embaucher un extra pour le 31
    on sera assez en cuisine demain
    prevoir l equipe pour samedi
    propose un planning pour la semaine prochaine
    il faut combien de personnes en salle vendredi
    fais moi un planning
    combien de serveurs samedi
    combien de serveurs pour vendredi soir
    il faut combien de cuisiniers dimanche
    je dois prendre un extra pour samedi
    j ai assez de monde pour samedi soir
    combien de personnes mettre en salle vendredi
    il me faut du renfort
    je suis en sous effectif
    combien de serveurs il me faut samedi
    suis je assez nombreux ce soir
    il faut combien de monde en salle dimanche
    je peux renvoyer quelqu un ce soir
    combien de personnes me faut il samedi
    combien de monde en cuisine demain
    combien de serveurs prevoir
    ai je assez de monde ce soir
    sommes nous assez ce soir
    suis je en sous effectif
    est ce qu on est trop nombreux ce soir
    trop de monde au planning
    puis je liberer quelqu un ce soir
    puis je renvoyer un serveur
    faut il un extra samedi
    faut il renforcer l equipe
    faut il quelqu un de plus vendredi
    prepare le planning
    aide moi a faire le planning
    organiser l equipe de la semaine prochaine
    quel effectif pour dimanche
  `,
  equipe_jour: `
    qui etait la hier
    donne les horaires de la semaine
    ines commence a quelle heure
    qui j ai en cuisine ce soir
    qui commence a 10h
    lea est la demain
    c est qui en salle ce midi
    qui travaille demain
    qui fait la fermeture ce soir
    il y a qui ce soir
    qui bosse ce soir
    qui est en cuisine demain
    planning de vendredi
    qui bosse samedi
    il me manque quelqu un demain
    quels employes sont en retard ce matin
    qui est de service ce soir
    a quelle heure arrive lea
    qui n a pas pointe
    l equipe de demain midi
    qui ouvre demain
    paul travaille quand
    planning de lea
    qui est la
    a quelle heure arrive le chef
    qui fait la fermeture
    qui est de service midi
    planning de demain
    paul travaille demain
    qui est la ce soir
    qui est la demain
    qui travaille samedi
    qui est en cuisine
    qui est en salle
    qui est au bar ce soir
    qui commence a neuf heures
    qui finit tard
    qui ferme ce soir
    qui ouvre le restaurant
    est ce que lea travaille demain
    est ce que marc est la ce soir
    ines est elle la samedi
    tom bosse demain
    le chef arrive a quelle heure
    les horaires de demain
    le planning du jour
    l equipe de ce soir
    qui est de service
    qui est en retard ce matin
  `,
  absences: `
    qui a pose des jours de conge
    qui a pose des jours
    un salarie est en arret
    qui prend ses vacances en fevrier
    qui manque aujourd hui
    combien de conges poses en janvier
    qui est absent ce mois ci
    qui est absent
    qui est en vacances
    conges de marie
    y a t il des malades
    qui est en conge la semaine prochaine
    qui est malade aujourd hui
    des arrets maladie en cours
    qui part en vacances en janvier
    quelqu un est absent
    demandes de conges a valider
    conges de noel
    qui est malade
    qui est absent demain
    demandes de vacances en attente
    qui n est pas la demain
    qui manque ce matin
    qui est en arret
    qui a pris des conges
    qui part en conge
    les conges de la semaine
    les conges a valider
    conges demandes
    conges poses
    combien d absents
    des arrets maladie
  `,
  retards: `
    qui est en retard aujourd hui
    qui est arrive en retard cette semaine
    qui n a pas pointe ce matin
    qui a oublie de pointer
    les retards de l equipe ce mois ci
    mes serveurs arrivent ils en retard
    y a t il eu des retards au travail hier
  `,
  reservations: `
    combien de reservations samedi
    combien de reservations ce soir
    on a des reservations demain midi
    combien de clients ont reserve pour ce soir
    combien de tables reservees demain
    qui a reserve ce soir
    combien de couverts reserves samedi
  `,
  haccp: `
    si l inspecteur vient demain on est pret
    qu est ce qui n a pas ete nettoye
    les temperatures du matin sont notees
    un frigo est en panne ou trop chaud
    l hygiene c est bon
    que reste t il a faire en haccp aujourd hui
    taches hygiene en retard
    ou en est la chaine du froid
    releves de temperature oublies
    nettoyage fait hier
    les temperatures des frigos sont bonnes
    est ce que le menage a ete fait
    on est prets pour un controle d hygiene
    quels produits periment bientot
    le frigo est a la bonne temperature
    les releves sont a jour
    qu est ce qui va perimer
    la plonge a ete nettoyee
    il y a un rappel de produit
    est ce que l hygiene est au point
    taches de nettoyage pas faites
    la chambre froide a eu un souci
    etiquettes dlc depassees
    alertes temperature
    les controles haccp du jour
    les frigos sont ils a la bonne temperature
    les temperatures ont ete faites
    le nettoyage est fait
    tout est en regle cote hygiene
    des releves oublies
    la chambre froide a un souci
    les controles d hygiene sont ils faits
    les releves sont ils faits
    on a oublie des releves
    les frigos vont bien
    temperature du congelateur
    un frigo est trop chaud
    la chambre froide est en panne
    est on en regle cote hygiene
    l hygiene est elle en ordre
    le menage est il fait
    la cuisine est elle propre
    nettoyage a faire
    l huile de friture est a changer
    des produits perimes
    des dates depassees
    les etiquettes sont elles faites
    pret pour un controle sanitaire
  `,
  avis: `
    qu est ce que les clients nous reprochent
    qu est ce qui deplait aux clients
    un client s est plaint
    on a combien sur google
    on a eu des nouvelles etoiles
    que disent mes derniers avis clients
    quels sont mes avis google
    que disent les clients de nous
    ma note google
    on a combien d etoiles sur google
    les gens se plaignent de quoi
    dernier commentaire negatif
    on a de bons avis en ce moment
    des clients mecontents cette semaine
    ma note a baisse
    ils disent quoi de nous sur internet
    avis auxquels je n ai pas repondu
    note google
    mauvais avis recents
    ma reputation en ligne
    les clients sont contents
    qu est ce qu on dit de nous sur google
    j ai recu de mauvais commentaires
    quelle est notre note
    des clients mecontents
    les derniers avis
    notre note google
    combien d etoiles
    combien d avis recus
    que pensent les clients
    que disent les gens
    on parle de nous sur internet
    de nouveaux avis
    de nouvelles etoiles
    des commentaires negatifs
    des clients pas contents
    des plaintes de clients
    avis sans reponse
    la reputation du restaurant
  `,
  documents: `
    le bail se termine quand
    quel contrat dois je refaire
    quel document vient a expiration
    quels documents administratifs sont a renouveler
    suis je pret pour un controle
    quels contrats expirent
    assurance a renouveler
    quels contrats se terminent bientot
    l assurance est a renouveler quand
    des papiers a renouveler
    mon bail finit quand
    mes documents qui expirent
    il manque des papiers pour un salarie
    echeance du bail
    visites medicales a prevoir
    des contrats qui se terminent bientot
    mon assurance est a jour
    quel papier expire
    mes contrats a renouveler
    date de fin de mon bail
    documents perimes
    quels papiers expirent
    quels papiers refaire
    quand finit mon bail
    quand se termine le contrat
    quand expire mon assurance
    quel contrat arrive a la fin
    document a renouveler
    documents manquants
    licence a jour
    extincteurs a verifier
    visite medicale a prevoir
    mes papiers sont ils en regle
    echeances administratives
  `,
  a_faire: `
    je commence ma journee par quoi
    quoi faire en priorite ce matin
    qu est ce que je dois faire aujourd hui
    que dois je faire aujourd hui
    quoi de neuf
    qu est ce qui est urgent
    par quoi je commence ce matin
    qu est ce que j ai a faire aujourd hui
    quelles sont les urgences
    je fais quoi maintenant
    il me reste quoi a faire
    ma to do du jour
    la priorite du jour
    par quoi je commence
    c est quoi le plus urgent
    ma liste du jour
    qu est ce qui m attend
    que faire aujourd hui
    que dois je faire ce matin
    quoi faire en premier
    mes taches du jour
    ma liste de taches
    ma liste
    ce qui m attend aujourd hui
    quelles sont mes priorites
    qu est ce qui presse
    qu est ce que j ai oublie
    quoi de prevu aujourd hui
  `,
  capacites: `
    que sais tu faire
    tu peux faire quoi
    tu es une intelligence artificielle
    qu est ce que tu sais faire
    tu es connecte a chatgpt
    comment tu marches
    t es un robot
    tu sais faire quoi
    a quoi tu sers
    aide moi
    que peux tu faire
    que sais tu
    comment t utiliser
    tu reponds a quoi
    quelles questions je peux poser
    j ai besoin d aide
    comment ca marche ici
  `,
  politesse: `
    bonjour
    merci
    merci beaucoup
    salut
    ok merci
    coucou
    super merci
    ok super
    merci bien
    tres bien merci
    bonne journee
    a demain
  `,
  meteo: `
    est ce qu il va neiger
    quelle est la meteo ce week end
    meteo demain
    il va faire beau demain
    quel temps fera t il samedi
    il pleut demain
    donne moi la meteo
    quel temps fait il
    faut il sortir la terrasse demain
    quelles temperatures dehors cette semaine
  `,
  quartier: `
    un evenement dans le quartier
    des concerts pres du restaurant
    il se passe quoi autour de nous ce week end
    quels evenements a cote samedi
  `,
  echeances: `
    quand payer la tva
    c est quand l urssaf
    combien on doit a l urssaf
    calendrier fiscal de l annee
    prochaine echeance d impots
    jusqu a quand pour declarer la tva
  `,
  caisse: `
    combien de tickets hier
    nombre d additions ce midi
    combien d articles vendus hier
    combien de remises ce mois ci
    annulations en caisse
    combien d offerts cette semaine
    on a fait beaucoup de gestes commerciaux
  `,
  rien: `
    calcule la surface d un cercle
    explique moi la gravite
    quel medicament prendre
    mon ordinateur ne marche pas
    comment installer windows
    comment demander un passeport
    trouve moi un avocat
    quel cadeau pour ma femme
    comment enlever une tache de vin
    comment faire une vinaigrette
    donne moi un numero de loto
    quel est le sens de la vie
    es tu amoureux
    as tu des amis
    tu habites ou
    quel est ton prenom
    comment s appelle ta mere
    ou se trouve l australie
    quelle est la capitale de l espagne
    combien de kilometres jusqu a marseille
    combien mesure la tour
    qui est le plus riche du monde
    qui a invente le telephone
    qui a ecrit ce livre
    que penses tu de la politique
    pour qui voter
    c est quand le prochain match
    c est quand la fete des meres
    combien de jours avant les vacances
    raconte moi une histoire drole
    chante une chanson
    fais moi rire
    quelle serie regarder
    tu connais un bon film
    tu connais une bonne blague
    quelle est la meilleure equipe de foot
    quel est le meilleur joueur du monde
    comment apprendre l anglais
    comment dormir mieux
    quelle voiture choisir
    ou acheter des chaussures
    ou acheter un telephone
    mon chat est perdu
    mon chien est malade
    je veux partir en vacances a la mer
    qui est le president
    donne moi une recette de tarte
    ecris moi un poeme
    qui a gagne la coupe du monde
    raconte moi une blague
    blabla truc
    quelle est la capitale de l italie
    qui a gagne le match
    quelle heure est il
    donne moi une recette de tarte aux pommes
    j ai mal a la tete
    reserve moi un train
    combien font les restaurants du quartier
    conseille moi un bon film
    comment perdre du poids
    appelle un taxi
    comment cuire un steak
    raconte une histoire
    qui est le roi d angleterre
    combien d habitants a paris
    quel age as tu
    tu aimes le chocolat
    ecris un poeme
    traduis cette phrase
    trouve moi un hotel
    reserve un billet de train
    quelle est la distance de la lune
    combien pese un elephant
    je suis fatigue
    tu es marie
    ecris un texte pour instagram
    quel film regarder ce soir
    combien font trois fois quatre
    n importe quoi
  `,
};
