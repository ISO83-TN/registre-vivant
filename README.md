# Registre Vivant — démonstration

Démonstration publique de Registre Vivant (NT Ingénierie) : maquette d'exploitation 3D d'un bâtiment existant, unifilaires, QR codes et suivi des vérifications périodiques.

Tous les sites de ce dépôt sont **fictifs**. Ce dépôt est public : **aucune donnée d'un client réel ne doit y être déposée.**

Contact : be-tce@nt-ing.fr · 01 89 16 87 90 · https://nt-ing.fr

## Sites

L'application est la même pour tous les sites. Chaque bâtiment est décrit par un fichier de données.

| Adresse | Ce qui s'ouvre |
|---|---|
| `…/registre-vivant/` | Groupe scolaire Les Tilleuls (site par défaut, liens et QR codes existants inchangés) |
| `…/registre-vivant/?sites` | Liste « Mes sites » |
| `…/registre-vivant/?site=atelier-berthier` | Un site par son identifiant |
| `…/registre-vivant/?site=atelier-berthier#TD-AT` | Un équipement précis (lien des QR codes) |

- **Sites de démonstration** : `sites/<identifiant>.json`, listés dans `sites/index.json`.
- **Sites sur l'appareil** : depuis « Mes sites », « Créer un site » part des dimensions du bâtiment (un local par niveau, à diviser ensuite depuis l'onglet Relevé), et « Ouvrir un fichier de site » garde le fichier dans le navigateur de l'appareil. Rien n'est envoyé sur internet. C'est la voie à utiliser pour un site réel tant qu'il n'y a pas d'hébergement privé.
- **Catalogue et devis** : le catalogue de prestations et ses prix restent dans le navigateur de l'appareil ; ils ne sont jamais dans ce dépôt.
- **Visite guidée** : `…/registre-vivant/#visite` lance le parcours de démonstration.
- **Relevé** : les ajouts, corrections, signalements, abonnements saisis et photos restent dans le navigateur, site par site. « Exporter le site complet » réunit la maquette et le relevé dans un seul fichier à rouvrir depuis « Mes sites ».

## Hébergement privé (branche `cloudflare`)

Pour les sites réels, un serveur Cloudflare (dossier `cloud/`) ajoute la connexion, l'envoi et la récupération des sites, les photos en ligne et le signalement par QR code sans connexion. Les données des sites réels vont dans la base de ce serveur, jamais dans ce dépôt. Sur la démonstration publique, ces fonctions restent invisibles. Marche à suivre : `cloud/MISE-EN-SERVICE.md`.

## Format d'un fichier de site

`sites/modele.json` est un modèle minimal. Cotes en mètres : `x` sur la longueur, `y` sur la profondeur, `z` en hauteur.

| Champ | Contenu |
|---|---|
| `format`, `version` | `"registre-vivant-site"`, `1` |
| `id`, `ref` | Identifiant du site (lettres minuscules, chiffres, tirets) et préfixe court des références de documents |
| `name`, `eyebrow`, `sub`, `address`, `category`, `operator` | Textes d'en-tête et de cartouche des documents |
| `alertEmail` | Adresse du mainteneur : un signalement fait depuis une fiche ouvre un courriel prérempli vers cette adresse. Vide : le signalement reste sur l'appareil |
| `demo` | `true` pour un site fictif (mentions « démonstration ») |
| `today` | Date figée `AAAA-MM-JJ` pour une démonstration. Absent : date du jour |
| `H`, `size` | Hauteur d'étage, et `[longueur, profondeur]` de l'emprise |
| `levels` | `[{id, name, short, z}]`. Un niveau sans local est traité comme une toiture |
| `rooms` | `[niveau, nom, x0, y0, x1, y1]` par local |
| `eq` | Équipements : `id`, `rep`, `name`, `lot` (`ELEC`, `CFA`, `SSI`, `PLB`, `CVC`), `ifc`, `level`, `room`, `parts` (`[{b:[x0,y0,z0,x1,y1,z1]}]`), `props`, `obs`. Facultatifs : `circuits` (départs d'un tableau : repère, appareil, calibre, courbe, câble, destination), `icc`, `kind`, `parent` et `kids` (ensemble et objets unitaires) |
| `obs` (dans un équipement) | `ref`, `g` (`warn` ou `crit`), `t` (constat), `a` (action), `s` (`open`, `prog`, `done`), `rap` (identifiant du rapport d'origine, ou vide) |
| `reports` | Contrôles réglementaires : `id`, `t`, `ref`, `per`, `date`, `next`, `org`, `num`, `mes`, et `scope` (`{lot}` ou `{ids:[…]}`) |
| `maint` | Par identifiant d'équipement : `per`, `by`, `next`, `log` (`[date, nature, compte rendu]`) |
| `contracts` | Abonnements des concessionnaires : `id`, `type` (`elec`, `eau`, `gaz`, `telecom`, `autre`), `label`, `supplier`, `network`, `ref`, `offer`, `kva`, `end` (échéance `AAAA-MM-JJ`), `cost`, `contact`, `eq` (équipement rattaché), `note` |
| `power` | Alimentation d'un équipement : `"TABLEAU / DÉPART"` |
| `read` | Relevés périodiques (courbe sur 12 mois ou tableau) |
| `ssi`, `start`, `welcome`, `sldNote` | Facultatifs : synoptique SSI, équipement ouvert au démarrage, raccourcis d'accueil, mention sous les unifilaires |

Un fichier est contrôlé à l'ouverture. S'il est incomplet, l'application indique le premier champ en cause.

## Crédits

Bibliothèques : three.js r128 (MIT), qrcodejs (MIT). Polices : Archivo, IBM Plex Sans, IBM Plex Mono (SIL Open Font License).
