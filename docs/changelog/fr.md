# Journal des modifications

Ce qui a changé dans chaque version de Mira Task. Le contenu est celui de [CHANGELOG.md](../../CHANGELOG.md) ; **Administration → Mise à jour** affiche ce fichier quand la page est en français. À partir de 0.2.10.

## [Unreleased]

## [0.2.57] - 2026-12-31

- Quand vous demandez quelque chose que Mira Task n'a pas, **Mira** dit désormais que Mira Task ne l'a pas et indique ce qu'il faut utiliser à la place, avec les pages du manuel correspondantes. Il s'agit de fonctions comme une application mobile, la visioconférence, l'approbation électronique, la copie d'une carte, un réglage de la taille du texte ou une offre payante. Auparavant, Mira pouvait montrer la page du manuel la plus proche et répondre comme si Mira Task avait la fonction. Ces fonctions sont listées dans un tableau sur une nouvelle page des questions fréquentes du manuel, et Mira répond d'après ce tableau.
- Si vous demandez sous un nom que le tableau n'emploie pas, comme « Comment dupliquer une carte ? », **Mira** choisit la fonction dans le tableau, et le serveur vérifie par le sens qu'elle est la plus proche avant que Mira dise que Mira Task ne l'a pas. Après deux questions de ce genre, Mira apprend le mot comme un autre nom de cette fonction et répond ensuite d'après ce seul mot. Ces mots apparaissent aussi sous **Mots appris par Mira** dans **Administration → Paramètres IA**, avec le nom de la fonction, et se suppriment comme les autres.

## [0.2.56] - 2026-12-31

- **Mira** apprend désormais aussi des mots absents du manuel, comme un autre nom que votre entreprise donne à une fonction. Quand deux questions emploient un tel mot, que Mira est chaque fois sûre de la page du manuel dont il s'agit et que la recherche dans le manuel trouve la même page, Mira apprend le mot comme un mot de cette page ; ensuite, la recherche trouve la page par ce mot même sans l'IA. Un super administrateur voit ces mots sous **Mots appris par Mira** dans **Administration → Paramètres IA** et peut **Supprimer** un mot mal appris ; un mot supprimé n'est plus jamais appris.

## [0.2.55] - 2026-12-30

- Quand on demande si la personne qui a une carte est connectée, comme « La personne qui a la carte de recherche dont j’ai parlé hier est-elle connectée ? », **Mira** nomme maintenant qui a cette carte et dit si elle est connectée. Avant, elle pouvait nommer quelqu’un d’autre qui était connecté.
- Quand on demande ce qu’on a à son agenda un jour donné, comme « Qu’est-ce que j’ai demain ? », **Mira** répond maintenant toujours à partir de **Mon calendrier**. Avant, elle répondait parfois avec la page du manuel sur le calendrier, faisait clignoter un bouton et ajoutait des pages du manuel sous la réponse. Quand on demande comment faire quelque chose dans le calendrier, elle répond toujours à partir du manuel.

## [0.2.54] - 2026-12-30

- **Mira** répond maintenant aux questions sur votre agenda, comme « Qu’est-ce que j’ai aujourd’hui ? », « J’ai une réunion demain ? » ou « Quels sont les jours fériés ce mois-ci ? ». Elle lit ce que **Mon calendrier** vous montre : vos propres événements, les calendriers connectés, les dates de début et d’échéance de vos cartes, et les jours de congé. Elle ne lit que le calendrier de la personne qui demande et ne révèle celui de personne d’autre, pas même à un administrateur. Une question sur l’agenda et le tableau à la fois reçoit les deux réponses.
- Quand on lui demande ce qu’on a dit aujourd’hui, **Mira** liste maintenant toutes les conversations du jour dans l’ordre, pas seulement celles où figure le mot « aujourd’hui ». Quand on lui demande de résumer ce qu’on fait, elle nomme vos propres cartes au lieu de celles de tout le monde.

## [0.2.53] - 2026-12-30

- Quand on demande où est la **Corbeille**, **Mira** fait maintenant clignoter la corbeille en bas de la bande du milieu, comme le dit sa réponse, au lieu du **Menu du tableau**. Quand on demande comment récupérer ce qui a été supprimé, c’est toujours le **Menu du tableau** qui clignote.

## [0.2.52] - 2026-12-30

- Quand une question ne nomme aucune carte, comme « À quoi dois-je faire attention ? » ou « Résume ce tableau », **Mira** lit d’abord les cartes qui ont bougé récemment : celles modifiées ou commentées ces sept derniers jours, et celles sur lesquelles vous avez interrogé Mira avant aujourd’hui. Sur un tableau de nombreuses cartes, elle nomme ainsi les quelques cartes actives au lieu de toutes les énumérer. Si l’on demande s’il y a des cartes en retard, sans personne assignée ou urgentes, et comment les changer, elle répond aux deux.
- Avec la **Mémoire de Mira** activée, poser de nouveau la même question affiche aussitôt la réponse d’avant si rien de ce que Mira a regardé n’a changé (cartes, personnes, historique). Si quelque chose a changé, Mira regarde à nouveau et répond à neuf.

## [0.2.51] - 2026-12-30

- **Mira** regarde maintenant partout dans Mira Task avant de répondre : le tableau ouvert, le mode d’emploi, l’équipe, ce qui a été fait récemment et vos conversations passées avec Mira. Une question sur deux choses à la fois reçoit donc une réponse complète, comme « Qui a la carte du paiement, et comment changer la personne assignée ? » ou « La personne qui a cette carte est-elle en ligne ? ». Quand on demande comment faire une chose que le mode d’emploi ne couvre pas, elle répond toujours à partir du mode d’emploi seulement.

## [0.2.50] - 2026-12-30

- **Mémoire de Mira** : Mira garde maintenant ce que vous lui avez demandé et ce qu’elle a répondu, pour que vous puissiez reprendre une conversation passée, comme « Qu’ai-je demandé hier ? » ou « Qui a maintenant la carte dont j’ai parlé ? ». Elle répond avec ce qu’elle a dit alors, l’état actuel de la carte et ce qui a changé depuis, et laisse de côté les conversations sur des tableaux ou des cartes que vous ne pouvez plus voir. Vos conversations ne sont visibles que par vous, pas même par un administrateur. Désactivez-la, ou supprimez une conversation ou toutes, dans **Mon compte** → **Paramètres du compte** → **Mira** ; un Super administrateur peut la désactiver pour toute l’équipe dans **Paramètres IA**.

## [0.2.49] - 2026-12-30

- Mira Task enregistre maintenant chaque changement d’une carte au moment où il se produit : qui l’a déplacée dans une autre colonne ou vers Terminé, qui a changé son titre, son échéance, la personne assignée, sa priorité ou ses étiquettes, de quoi à quoi, et qui a ajouté ou retiré quelqu’un d’un tableau. **Mira** répond à partir de cet historique : quand on demande qui a déplacé une carte vers Terminé, elle nomme la personne qui l’a fait, et non la personne assignée. L’historique commence avec cette mise à jour ; des changements d’avant, Mira dit qu’ils ne sont pas connus.

## [0.2.48] - 2026-12-30

- **Mira** répond maintenant aux questions sur l’équipe, comme qui est en ligne, qui est Super administrateur ou combien de personnes il y a, à partir de ce que sait le serveur : seulement les personnes que vous pouvez voir, avec leur rôle, et qui a Mira Task ouvert, comme le montre le point vert près d’une photo. Elle dit qu’elle ne peut pas savoir ce que fait une personne en ligne, ni quand quelqu’un est venu pour la dernière fois.
- **Mira** répond maintenant sur ce qui a été fait récemment, comme « Que s’est-il passé hier ? » ou « Quelles cartes ont reçu des commentaires ? », à partir de l’historique de tous les tableaux que vous voyez : qui a créé, commenté, réécrit ou supprimé une carte et quand, quelles cartes ont été terminées, et celles qui ont le plus de commentaires. Les jours sont ceux de la question, sinon les 7 derniers, ou les 30 derniers s’il n’y avait rien. Qui a déplacé une carte dans une autre colonne n’est pas enregistré, et Mira le dit.
- Quand on demande sur un tableau qui a déplacé une carte vers Terminé, **Mira** dit maintenant que ce n’est pas enregistré au lieu de nommer la personne assignée ; quand on demande qui a commenté vos cartes, elle lit les commentaires des cartes qui vous sont assignées.

## [0.2.47] - 2026-12-30

- Une carte terminée sans aucune étiquette en reçoit maintenant une de l’IA. Les cartes passées en terminé moins d’une minute après leur création n’en recevaient jamais. Celles terminées ces deux dernières semaines en reçoivent d’elles-mêmes, les plus anciennes quand un Super administrateur appuie sur **Réattribuer les étiquettes** sous **Étiquettes IA**. Les cartes terminées qui ont des étiquettes les gardent.

## [0.2.46] - 2026-12-30

- Quand on demande à **Mira** comment créer un **Tableau de documents**, elle répond à partir de la page du manuel sur la création de tableaux et fait clignoter **Nouveau tableau de documents** dans la liste des tableaux, et non plus **Nouvelle page**. Cette page dit maintenant qu’elle sert à créer un tableau Kanban, un tableau de documents ou un processus.

## [0.2.45] - 2026-12-30

- L’endroit que **Mira** fait clignoter se voit d’un coup d’œil : un cadre plus épais d’où part une onde, l’endroit lui-même éclairé en vert, le reste de l’écran assombri un instant, et une flèche plus grande, qui pointe de côté dans la bande du milieu et dans les menus pour ne pas cacher l’élément suivant.

## [0.2.44] - 2026-12-30

- Quand on demande ce qui se fait sur un autre écran, **Mira Task** le dit lui-même au-dessus de la réponse, comme « Ce n’est pas sur cet écran. Cela se fait sur un tableau Kanban. », et l’IA n’écrit que les étapes. L’endroit où commencer n’est plus deviné par l’IA : il vient de la page du manuel trouvée par Mira, par une table qui relie chaque page à son endroit à l’écran.
- Sur la page du manuel **화면 지도** (carte des écrans), chaque endroit renvoie aux pages dont les étapes commencent là.
- Le bouton **Ouvrir … et me montrer** disparaît dès que l’endroit clignote sur l’écran ouvert.
- Avec la discussion ouverte, le menu **Mon compte** s’ouvre par-dessus et n’est plus caché derrière.

## [0.2.43] - 2026-12-30

- **Mira** connaît la carte des écrans : sur quel écran se trouve chaque endroit et comment y aller. Quand on demande ce qui se fait sur un autre écran, comme créer une carte alors qu’un **Tableau de documents** est ouvert, elle le dit et propose un bouton qui ouvre un tableau du type voulu et y fait clignoter l’endroit, la conversation restant ouverte. Pour ce qui se fait sur une carte, un tableau qui a des cartes est choisi.
- Le manuel a une nouvelle page, **화면 지도** (carte des écrans) : chaque écran, comment y aller et ce qu’il contient, écrite à partir de la même carte que celle de Mira.

## [0.2.42] - 2026-12-30

- **Mira** montre aussi où cliquer pour restaurer des pages supprimées : le menu du tableau clignote, puis **Pages supprimées** dedans. Quand les étapes d’une page du manuel commencent dans le menu du tableau, l’élément nommé clignote après le menu, comme **Exporter en CSV** ou **Guide du tableau**, et non le menu seul.

## [0.2.41] - 2026-12-30

- **Mira** est désormais la conversation en haut de la **Discussion** de la bande centrale, toujours là, au lieu d’un visage et d’une fenêtre à elle. Sans autre discussion, le bouton l’ouvre aussitôt ; sa conversation ne demande pas d’invitation, n’expire pas et reste dans le navigateur. Ses réponses ressemblent à une discussion avec une personne, et les pages du manuel trouvées sont des liens, comme une page partagée dans la discussion : elles s’ouvrent derrière, la conversation restant. Une personne nouvelle la voit s’ouvrir d’elle-même une fois, à sa première connexion.
- **Mira** montre presque partout à l’écran où cliquer : les endroits de l’écran sont donnés à l’IA comme un monde à part, et un endroit dans un menu, une boîte de dialogue ou un onglet fait d’abord clignoter le menu, puis l’endroit suivant au clic, avec une flèche qui le désigne. Interrogée sur le travail du tableau ouvert, comme ce qui est en retard, elle répond à partir de ses cartes ; la question à côté du résumé est réunie en elle.
- Le **tutoriel** est supprimé : Mira montre où cliquer. À la mise à jour, les tableaux « Commencer » du tutoriel, avec ce qui y a été créé pour s’exercer, sont supprimés.

## [0.2.40] - 2026-12-30

- **Mira** remplace l'**Aide** : son visage regarde, à moitié caché derrière le bord de la bande au-dessus de la corbeille, du côté pressé en dernier, le tableau ou la partie droite, et montre ainsi où l'on se trouve. Pressée, elle sort avec le tutoriel et les questions sur Mira Task ; la zone de saisie reste en bas et seule la conversation défile. Le bouton Aide de la barre du haut a disparu : le manuel se lit sur son tableau, et sa page sur l'écran donne maintenant les raccourcis.
- **Mira** montre où cliquer : dites-lui ce que vous voulez faire, comme créer un tableau, et elle fait clignoter l'endroit où commencer, comme le tutoriel, en disant de cliquer là. Si seuls les administrateurs le font, rien ne clignote et elle dit à qui demander.

## [0.2.39] - 2026-12-30

- **Aide** dit quand Mira Task n’a pas une fonction, au lieu de répondre avec une fonction voisine : interrogée sur la copie d’une carte, Slack ou la visioconférence, elle dit qu’il n’y en a pas, puis indique ce qui s’en approche le plus, comme les webhooks. L’IA juge si les pages trouvées font exactement ce qui est demandé ; si le titre d’une page le nomme, elle le tient pour présent.

## [0.2.38] - 2026-12-30

- **Aide** sait ce que la personne qui demande peut faire : le serveur dit à l’IA, selon les rôles du manuel, lesquelles des choses demandées elle peut faire. Un membre qui ne peut pas créer de tableau apprend que ce sont les administrateurs qui le font, et l’IA n’invente plus de règles comme celle où seul le propriétaire d’un tableau en crée ; elle ne devine pas qui est propriétaire d’un tableau, car cela change d’un tableau à l’autre.

## [0.2.37] - 2026-12-29

- **Aide** lit chaque question pour elle-même : une question nouvelle après une autre, comme savoir s’il y a un chat après avoir demandé le rapport hebdomadaire, n’est plus prise pour la précédente, et la réponse dit comment la nouvelle a été comprise. Une question qui renvoie à la précédente, comme qui peut le faire, est toujours lue avec elle. Elle trouve aussi plus souvent la bonne page, car elle ne s’arrête plus à un chapitre du manuel.

## [0.2.36] - 2026-12-29

- **Aide** comprend les questions qui nomment les choses autrement que le manuel : interrogée sur les messages privés, une messagerie ou Slack, elle trouve le chat en tête-à-tête ou les webhooks. L’IA lit d’abord ce que la personne veut faire et quelles pages du sommaire du manuel le font ; la réponse vient toujours de ces seules pages. Quand elle a lu la question ainsi, la réponse dit comment elle l’a comprise. Si rien dans le manuel ne fait ce qui est demandé, l’aide le dit sans interroger l’IA. L’indication de à qui demander n’apparaît que pour ce dont la question parle clairement.

## [0.2.35] - 2026-12-29

- **Le manuel de Mira Task** est livré avec le serveur : un tableau de documents en lecture seule, **Mira Task 사용법**, qui présente chaque fonction en 115 pages courtes avec des images des écrans, en coréen pour l’instant. Le serveur l’écrit au démarrage, puis de nouveau après une mise à jour qui le change. Les pages gardent leur numéro, les liens vers elles restent valables. Personne ne le modifie, pas même un super administrateur, et la recherche de l’équipe le laisse de côté.
- **Aide** répond aux questions sur Mira Task à partir de ce manuel, avec sous la réponse les liens des pages trouvées. Pour ce que seuls les administrateurs font, elle dit à qui demander ; si le manuel ne le dit pas, elle le dit. Elle s’active et se désactive avec **Questions sur le tableau** dans **Administration → Paramètres IA**. Quand l’IA est désactivée, l’aide montre le sommaire du manuel et trouve les pages par leur titre.

## [0.2.34] - 2026-12-29

- **Envoyer vers un autre serveur** dans le menu du tableau : un propriétaire du tableau qui est administrateur met ce tableau, avec ses pages ou cartes, commentaires, historique des versions, pièces jointes et images, dans un fichier verrouillé par une phrase secrète, et un administrateur d’un autre Mira Task l’importe dans **Administration → Importer**, en voyant d’abord son contenu et à qui ses personnes correspondent (même e-mail, ou la personne choisie). Les liens vers le tableau mènent au nouveau tableau. Envoyé de nouveau, il ne remplace que le contenu de ce tableau et garde qui peut le voir et y travailler : un tableau comme un manuel reste ainsi à jour sur un autre serveur.
- **Effacer les paramètres IA** dans **Administration → Paramètres IA** : supprime d’un coup le serveur IA, le jeton, le modèle et le modèle d’embedding choisis, et revient à `.env`, même si ce serveur ne répond pas ou si l’IA est désactivée.

## [0.2.33] - 2026-12-29

- Quand **E-mail (SMTP)** ne peut pas utiliser un serveur de messagerie, il dit ce qui n’a pas marché au lieu de faire tout vérifier : pas de réponse, quand un pare-feu ou un cloud bloque le port ; un chiffrement qui ne correspond pas au port ; un port qui n’accepte pas de connexion ; une adresse introuvable ; le compte ou le mot de passe refusé ; un certificat qui n’est pas fiable. L’e-mail de test dit la même chose.

## [0.2.32] - 2026-12-29

- Le bouton **Mise à jour** n’accepte une version que si son tag est signé par une clé de `release-signers`, tel que la version en cours possède ce fichier ; la clé est gardée hors de GitHub. Une version publiée par quelqu’un qui se serait introduit dans le dépôt GitHub est refusée, avec la raison, et le code en cours reste. Les versions sont signées à partir de celle-ci.

## [0.2.31] - 2026-12-29

- Dans le réseau d’une entreprise qui inspecte le HTTPS, `./install.sh` ne s’arrête plus sur « self-signed certificate in certificate chain ». Sous WSL, il cherche parmi les certificats racines auxquels Windows fait confiance celui qui garantit le certificat présenté par le réseau, l’affiche et, après confirmation, l’ajoute à Linux avec sudo ; ailleurs, il indique quel certificat racine obtenir et comment l’ajouter. Si le système lui fait confiance mais pas Node.js, Node.js reçoit les certificats du système, pour les paquets, le serveur et le bouton **Mise à jour**. La vérification n’est jamais désactivée.

## [0.2.30] - 2026-12-29

- Sous macOS et Linux, `./install.sh` récupère Node.js 24 sur nodejs.org quand l’ordinateur n’a pas Node.js 24 ou plus récent, le vérifie avec les sommes de contrôle publiées et le garde dans `.node` du dossier de Mira Task. Il n’a pas besoin de sudo, donc un compte sans droits d’administrateur l’obtient aussi, et le service et le bouton **Mise à jour** l’utilisent.

## [0.2.29] - 2026-12-29

- Sous Linux, `./install-https.sh` ouvre Mira Task en HTTPS dans le réseau d’une entreprise : il installe Caddy depuis ses propres paquets (apt, dnf ou yum), vérifie les fichiers de certificat de l’entreprise ou un fichier .pfx, ou en fait émettre un automatiquement, et place Mira Task derrière. `./install.sh` le propose à la fin, et le relancer avec un nouveau certificat le renouvelle. Le README explique où et comment Mira Task fonctionne : sur Internet avec un tunnel Cloudflare, dans le réseau d’une entreprise derrière son proxy, avec Caddy ou simplement en HTTP.
- Derrière Caddy ou nginx, sur cet ordinateur ou sur un autre indiqué dans le nouveau réglage `TRUSTED_PROXIES`, les limites de connexion et la liste des sessions suivent l’adresse propre de chacun, tirée de `X-Forwarded-For`, et ne comptent plus tout le monde comme le proxy.

## [0.2.28] - 2026-12-29

- Sur un serveur ouvert sans HTTPS, par exemple par son adresse dans le réseau de l'entreprise, l'écriture à plusieurs d'une page de document et l'envoi de messages de discussion fonctionnent de nouveau, et copier un lien le copie ; le réglage des notifications du navigateur, que celui-ci n'autorise qu'en HTTPS, n'y est pas affiché.

## [0.2.27] - 2026-12-29

- Un navigateur n'ouvre plus depuis son cache la page de la version d'avant une mise à jour, qui demandait ensuite d'être rechargée comme si une nouvelle version était sortie : la page est demandée au serveur à chaque ouverture.

## [0.2.26] - 2026-12-29

- Le serveur est plus rapide sous charge : il prépare chaque requête de base de données une seule fois et la réutilise, si bien qu'il traite environ 10 à 25 % de requêtes en plus quand beaucoup de personnes l'utilisent, surtout quand de nombreuses pages sont ouvertes.

## [0.2.25] - 2026-12-29

- `npm run perf` mesure la rapidité de Mira Task sur votre ordinateur : il lance son propre serveur avec une équipe, des tableaux, des cartes et des commentaires, envoie des requêtes une à une puis par beaucoup de personnes à la fois, et supprime tout à la fin. Lancez d'abord `npm run build`.

## [0.2.24] - 2026-12-29

- Une sauvegarde peut être restaurée depuis la page : dans Administration → Sauvegarde → Restaurer une sauvegarde, le super administrateur en choisit une et confirme avec son mot de passe. Les données actuelles sont d'abord sauvegardées, puis le serveur redémarre pour mettre la sauvegarde en place.

## [0.2.23] - 2026-12-29

- Un commentaire ne peut plus être retiré sur un tableau fermé, ni par son auteur dès qu’il ne voit plus sa carte.

## [0.2.22] - 2026-12-29

- Une importation n’atteint que les cartes encore sur son tableau : une carte déplacée depuis vers un autre tableau n’est plus modifiée en poursuivant l’importation, comme par ses pièces jointes.
- Le processus d’un tableau fermé ne peut plus être modifié, pas même par ses propriétaires.
- Une requête à l’IA dit toujours à quelle partie de l’IA elle s’adresse, pour qu’une partie désactivée ne soit jamais sollicitée.
- Un lecteur d’un tableau, et personne sur un tableau fermé, ne peut plus modifier ni supprimer ses étiquettes.
- Activer la double authentification met fin aux autres connexions du compte, faites avec le seul mot de passe : là où les administrateurs doivent l’utiliser, ils auraient sinon pu faire un travail d’administration.
- Le tableau personnel de quelqu’un d’autre ne s’ouvre qu’à qui s’y est vu confier quelque chose ; pour les autres il n’est pas là, pas même à qui il est.
- Une connexion qui attend le code de l’application ou un nouveau mot de passe, et un mot de passe envoyé par mail pour une connexion, prennent fin quand le mot de passe, la double authentification ou le compte change.
- Un fichier encore en cours d’envoi quand sa connexion prend fin, comme quand le compte est désactivé, n’est pas gardé.

## [0.2.21] - 2026-12-29

- Un compte repris par une connexion SSO perd aussi les autres connexions qui lui étaient liées : seule reste liée la connexion de la personne à qui appartient l’adresse.
- Une connexion dont le mot de passe était en cours de vérification pendant que le compte était repris, ou son mot de passe changé, est refusée, tout comme un nouveau mot de passe défini pendant ce temps.
- Les mises à jour en direct d’une connexion expirée s’arrêtent avant la mise à jour suivante, qui ne lui est pas envoyée.

## [0.2.20] - 2026-12-29

- Se déconnecter affiche aussitôt l’écran de connexion, et non une page vide le temps que la page se recharge.
- L’écran ne devient plus blanc quand un message s’affiche au moment où une fenêtre se ferme, comme juste après la création d’un processus.

## [0.2.19] - 2026-12-29

- Une personne de l’extérieur, invitée dans un seul tableau, ne voit plus la liste des processus ; les autres voient les modèles, mais des processus en cours seulement ceux des tableaux qu’ils voient.
- Les mises à jour en direct d’une connexion s’arrêtent dès que la connexion prend fin : déconnectée depuis un autre navigateur, expirée, son jeton d’API supprimé ou le compte désactivé.
- Un compte inscrit, mail désactivé, avec une adresse qu’aucun code n’a jamais confirmée est repris par la première connexion SSO avec cette adresse : son mot de passe, sa double authentification, ses connexions, ses jetons d’API, ses liens de réinitialisation du mot de passe et les connexions en attente d’un code disparaissent, la personne qui l’a créé ne peut plus entrer, et **Administration → Sécurité et journal d’audit** le note. Le compte garde son rôle, ses tableaux et ce qui y a été écrit. Les comptes antérieurs à cette version comptent comme confirmés.
- Un jeton d’API, qui ne peut pas toucher aux webhooks, ne peut plus les atteindre en écrivant autrement le numéro du tableau, comme `+1` ou `0x1` : un numéro dans une adresse n’est accepté qu’écrit en chiffres.
- Une mise à jour automatique n’est plus repoussée que par ce qu’une personne connectée a modifié : les requêtes qui échouent, celles d’une personne non connectée et celles qui ne modifient rien, comme une connexion, une déconnexion ou des notifications lues, ne la repoussent plus.
- Les mauvais mots de passe sont comptés avant la vérification, si bien que beaucoup envoyés à la fois ne dépassent plus la limite ; deux mots de passe au plus sont calculés à la fois et cent attendent, au-delà le serveur demande de réessayer un peu plus tard. Configurer un serveur déjà configuré est refusé aussitôt.
- Les envois en cours réservent la place dont ils ont besoin sur le disque, pour que plusieurs à la fois ne le remplissent plus au-delà de l’espace gardé libre ; un envoi qui ne donne pas sa taille réserve la taille maximale d’un fichier, et un envoi qui dépasse la taille annoncée est arrêté. Ce qu’un envoi échoué réservait est rendu.
- `WEBHOOK_LOCAL=on` dans `.env` permet à nouveau aux webhooks d’aller vers l’ordinateur même du serveur, comme vers un n8n qui y tourne, ce que 0.2.18 avait fermé ; l’adresse des métadonnées d’une machine cloud reste fermée.

## [0.2.18] - 2026-12-29

- Dans **Administration → Sécurité et journal d’audit**, l’heure d’une entrée plus ancienne, écrite en date complète, ne déborde plus sur le texte voisin.
- L’adresse des liens des mails, comme les mails de notification, n’est plus prise qu’à la connexion d’un super administrateur : une autre personne qui peut se connecter ne peut plus les diriger vers son propre site par l’adresse qu’envoie son navigateur.
- Un webhook ne peut plus aller vers l’ordinateur du serveur lui-même, comme localhost, ni vers l’adresse des métadonnées d’une machine cloud, qu’elle soit écrite ainsi ou trouvée ainsi ; le réseau de l’entreprise reste ouvert.

## [0.2.17] - 2026-12-29

- Dans un tableau du corps, la ligne sous une rangée se fait glisser pour la rendre plus haute ou plus basse, jamais plus basse que son contenu ; la hauteur est gardée, et un double clic sur la ligne rend à la rangée sa hauteur propre.
- Jusqu’à trois annonces peuvent être affichées à la fois. Elles s’empilent en haut de l’écran, urgent, attention puis info, et se ferment une à une ; **Administration → Annonce** les liste, chacune modifiable.
- **Administration → Mise à jour** peut afficher à tous, pendant trois jours, les nouveautés d’une nouvelle version en annonce info, une fois celle-ci validée. Ce n’est pas fait si trois annonces de personnes sont affichées, et une nouvelle annonce d’une personne la retire.
- Un serveur mis à jour par le bouton peut se mettre à jour de lui-même aux heures choisies dans **Administration → Mise à jour** : seulement quand personne n’a rien modifié depuis 15 minutes, et une version annulée n’est pas retentée.
- Un serveur qui s’arrête attend jusqu’à dix secondes la fin des requêtes en cours.

## [0.2.16] - 2026-12-29

- Dans un tableau du texte, la ligne entre deux colonnes peut être tirée pour élargir ou rétrécir une colonne, sur les cartes et sur les pages d'un tableau de documents ; la largeur est conservée.

## [0.2.15] - 2026-12-29

- Une IA appelée dans un commentaire et interrogée sur l'état d'une carte dit d'abord si elle n'est pas commencée, en cours ou terminée, puis l'échéance et l'avancement ; une carte terminée n'est pas dite en retard même si son échéance est passée.
- La barre qui invite à recharger n'apparaît plus pendant la surveillance d'une nouvelle version parce qu'une partie de l'ancienne page manquait sur le serveur : là aussi, elle attend que la nouvelle version soit validée. La barre de progression montre l'étape en cours par trois points au lieu d'une lumière mobile.

## [0.2.14] - 2026-12-29

- L'icône d'onglet (favicon) est redessinée d'après le logo actuel de la barre du haut : le tableau flotte plus près au-dessus de la tête de Mira.

## [0.2.13] - 2026-12-29

- **Administration → Annonce** ne s'élargit plus avec une longue annonce, ce qui coupait le bouton calendrier de l'heure de fin.

## [0.2.12] - 2026-12-29

- **Administration → Mise à jour** affiche tout de suite les notes de la version en cours, tirées de la build : même quand le serveur a une version avant que GitHub ne la publie, et sur un serveur qui n'interroge pas GitHub.
- **Administration → Mise à jour** suit une mise à jour avec une seule barre de progression et ses étapes, de l'appui sur le bouton jusqu'au redémarrage et à la première minute surveillée de la nouvelle version, avec le temps écoulé et le temps restant.
- La barre qui invite à recharger la page n'apparaît qu'une fois la nouvelle version validée, au moment même où l'écran de mise à jour annonce la fin ; celui-ci n'a plus son propre bouton de rechargement. Cette barre et les notifications restent cliquables même quand une fenêtre est ouverte.

## [0.2.11] - 2026-12-29

- Les **paramètres du compte** ont un onglet **Son** : une cloche quand quelqu'un demande à discuter ou vous mentionne, et pour les messages si vous le choisissez, avec trois sons et un volume. Il se choisit sur chaque ordinateur et ne sonne qu'une fois pour tous les onglets ouverts.

## [0.2.10] - 2026-12-28

- Après le bouton **Mise à jour**, le premier démarrage de la nouvelle version est surveillé : elle doit répondre comme cette version en moins de trois minutes, puis tourner une minute. Sinon, la version précédente revient d'elle-même, avec son code, sa page et ses paquets, et la base de données si la nouvelle version l'avait modifiée ; **Administration → Mise à jour** en donne la raison.
- `./install.sh` trouve le nom du compte avec `id -un`, car `USER` est vide quand on entre dans le compte autrement que par une connexion, `sudo` ou `su`.
- Les README expliquent pourquoi Mira Task est simple à exploiter : un processus, un fichier SQLite, une seule build, l'IA à part et un dossier de données.
- **Administration → Mise à jour** affiche les notes de version dans la langue de la page. Chaque version les reprend de `docs/changelog` en coréen, japonais, allemand, français et espagnol ; une version sans elles s'affiche en anglais.
- Les README donnent les étapes pour un serveur Linux : un compte dédié, le linger activé pour ce compte, puis `./install.sh` lancé avec ce compte.
