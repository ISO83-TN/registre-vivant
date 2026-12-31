-- Registre Vivant : base D1 (à créer avec la juridiction « eu »).
-- Le serveur crée ces tables tout seul au premier appel ; ce fichier sert de référence.

-- Un site : la maquette (fichier de site) et son relevé, dans deux documents JSON.
CREATE TABLE IF NOT EXISTS sites (
  id TEXT PRIMARY KEY,
  nom TEXT NOT NULL,
  site TEXT NOT NULL,          -- fichier de site (format registre-vivant-site)
  etat TEXT NOT NULL,          -- relevé : ajouts, corrections, observations, interventions, abonnements, devis, photos (par référence)
  version INTEGER NOT NULL,
  maj TEXT NOT NULL,           -- date de la dernière mise à jour (ISO)
  par TEXT NOT NULL,           -- adresse de la personne qui a envoyé cette version
  cle TEXT NOT NULL            -- clé imprimée dans les QR codes : ouvre le signalement sans connexion
);

-- Qui a le droit d'ouvrir quel site. Rôles : gestion (lecture et écriture), lecture.
CREATE TABLE IF NOT EXISTS acces (
  site_id TEXT NOT NULL,
  email TEXT NOT NULL,
  role TEXT NOT NULL,
  PRIMARY KEY (site_id, email)
);

-- Les dix dernières versions de chaque site, pour revenir en arrière après une erreur.
CREATE TABLE IF NOT EXISTS historique (
  site_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  site TEXT NOT NULL,
  etat TEXT NOT NULL,
  maj TEXT NOT NULL,
  par TEXT NOT NULL,
  PRIMARY KEY (site_id, version)
);

-- Signalements déposés depuis un QR code, sans connexion.
CREATE TABLE IF NOT EXISTS signalements (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  eq TEXT NOT NULL,
  texte TEXT NOT NULL,
  auteur TEXT NOT NULL,
  cree TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS signalements_site ON signalements (site_id, cree);

-- Photos et fonds de plan rangés dans R2 : la base garde seulement la liste.
CREATE TABLE IF NOT EXISTS fichiers (
  site_id TEXT NOT NULL,
  sha TEXT NOT NULL,
  type TEXT NOT NULL,
  taille INTEGER NOT NULL,
  PRIMARY KEY (site_id, sha)
);

-- Compteurs anti-abus du signalement public (aucune adresse IP gardée en clair).
CREATE TABLE IF NOT EXISTS debits (
  cle TEXT PRIMARY KEY,
  n INTEGER NOT NULL,
  fin INTEGER NOT NULL
);
