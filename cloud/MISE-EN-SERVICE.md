# Registre Vivant : mise en service de l'hébergement privé (Cloudflare)

Cette branche ajoute un serveur pour les **sites réels** : connexion, base partagée, photos, signalement par QR code sans connexion. La démonstration publique (GitHub Pages) ne change pas : hors de Cloudflare, ces fonctions restent invisibles.

## Ce que fait le serveur

| Fonction | Détail |
|---|---|
| Sites hébergés | La maquette et le relevé d'un site sont gardés en ligne, avec un numéro de version. |
| Envoi et récupération | Depuis l'onglet Relevé : « Envoyer en ligne », « Récupérer la version en ligne ». Un envoi fait sur une version dépassée est refusé, rien n'est écrasé sans accord. |
| Historique | Les dix dernières versions de chaque site restent dans la base. |
| Photos et fonds de plan | Rangés dans R2, envoyés une seule fois chacun. |
| Accès | Administrateurs NT (tous les sites), et par site : « Gestion » ou « Lecture seule ». Réglage depuis « Mes sites », bouton « Accès ». |
| Signalement par QR code | Sans connexion. La personne voit seulement le nom du site, le repère, la désignation et le local de l'équipement. Six signalements par heure et par connexion au plus. |

## Ce que tu fais dans Cloudflare (une fois)

Le plus simple : tu fais les étapes 1 à 4, tu me donnes les quatre valeurs de l'étape 5, et je règle le reste.

1. **Compte et domaine.** Crée le compte Cloudflare, puis ajoute un nom de domaine (acheté chez Cloudflare ou transféré). Exemple d'adresse : `registre.ton-domaine.fr`.
2. **Base D1.** Stockage et bases de données → D1 → Créer. Nom : `registre-vivant`. Emplacement : **Spécifier une juridiction → Union européenne**. Ce choix est définitif. Note l'identifiant de la base.
3. **Compartiment R2.** R2 → Créer un compartiment. Nom : `registre-vivant`. Juridiction : **Union européenne**. R2 demande une carte bancaire, même pour la tranche gratuite.
4. **Connexion (Zero Trust → Access).** Choisis un nom d'équipe (ex. `nt-ing`). Crée deux applications « Self-hosted » :
   - `registre.ton-domaine.fr/api` : règle **Allow**, avec la liste des adresses e-mail autorisées (la tienne, puis celle de chaque client). Connexion par code à usage unique envoyé par e-mail. Note l'étiquette **AUD** de cette application.
   - `registre.ton-domaine.fr/api/public` : règle **Bypass**, tout le monde. C'est ce qui laisse passer le signalement par QR code.
5. **Valeurs à reporter dans `wrangler.jsonc`** : identifiant de la base (`database_id`), nom d'équipe (`ACCESS_TEAM`), étiquette AUD (`ACCESS_AUD`), adresses des administrateurs (`ADMIN_EMAILS`).
6. **Publication.** Workers et Pages → Créer → Importer un dépôt → `ISO83-TN/registre-vivant`, branche `cloudflare`. Commande de déploiement : `npx wrangler deploy`. Puis rattache le domaine `registre.ton-domaine.fr` au Worker.

Tant que `ACCESS_TEAM` et `ACCESS_AUD` sont vides, le serveur refuse toute connexion : rien n'est ouvert par défaut.

## Donner l'accès à un client

L'adresse du client se saisit à deux endroits : dans la règle Allow de Cloudflare Access (étape 4), et dans « Mes sites » → « Accès » du site concerné. La première l'autorise à se connecter, la seconde lui ouvre son site et seulement le sien.

## Premier site réel

1. Ouvre l'application à l'adresse Cloudflare, connecte-toi.
2. « Mes sites » → ouvre ou crée le site sur ton appareil.
3. Onglet Relevé → « Mettre ce site en ligne ».
4. Réimprime les étiquettes QR : leurs liens portent maintenant la clé de signalement.

## Limites connues

- **Un envoi remplace la version en ligne en entier.** Deux personnes qui modifient le même site en même temps ne sont pas fusionnées : la seconde est prévenue et choisit entre récupérer ou envoyer quand même.
- **Pas d'alerte par e-mail** à l'arrivée d'un signalement : il apparaît à l'ouverture du site par un gestionnaire.
- **Pas d'écran pour restaurer une ancienne version** ni pour supprimer un site hébergé : cela se fait dans la console D1.
- **Le catalogue de prix reste sur l'appareil**, il n'est pas envoyé.
- **Photos** : elles restent aussi dans le navigateur de chaque appareil, dont la place est limitée. Un appareil qui n'a pas pu toutes les charger ne peut plus envoyer, pour ne pas les effacer en ligne.
- **Cloudflare est une société américaine.** Les données sont cantonnées à l'Union européenne, pas à la France. Pour un client public ou sensible, prévoir une migration (la base est du SQLite standard).
- Rien n'a encore tourné sur un vrai compte Cloudflare : les essais ont été faits sur l'émulateur local de Cloudflare.

## Essais

```
npx wrangler dev --port 8787        # avec .dev.vars : DEV_AUTH=1 et ADMIN_EMAILS=admin@nt-ing.fr
node cloud/essais.mjs               # 62 essais du serveur
```

Le mode `DEV_AUTH` ne fonctionne que sur `localhost` : il est sans effet sur un vrai nom de domaine.
