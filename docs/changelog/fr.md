# Journal des modifications

Ce qui a changé dans chaque version de Mira Task. Le contenu est celui de [CHANGELOG.md](../../CHANGELOG.md) ; **Administration → Mise à jour** affiche ce fichier quand la page est en français. À partir de 0.2.10.

## [Unreleased]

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
