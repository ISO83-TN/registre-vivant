// Essais du serveur Registre Vivant, à lancer contre le serveur local :
//   npx wrangler dev --port 8787      (avec un fichier .dev.vars : DEV_AUTH=1 et ADMIN_EMAILS=admin@nt-ing.fr)
//   node cloud/essais.mjs
import { createHash, generateKeyPairSync, createSign } from "node:crypto";
import { verifierJeton } from "./worker.js";

const B = process.env.RV_URL || "http://127.0.0.1:8787";
const ADMIN = "admin@nt-ing.fr", CLIENT = "gerant@hotel-essai.fr", LECTEUR = "veilleur@hotel-essai.fr", INCONNU = "curieux@ailleurs.fr";
const ID = "essai-" + Date.now().toString(36);
let ok = 0, ko = 0;
const vu = (nom, cond, detail) => { if (cond) { ok++; console.log("  ok  " + nom); } else { ko++; console.log("  KO  " + nom + (detail ? " → " + detail : "")); } };
async function appel(methode, chemin, { qui, corps, type, origine = B, brut } = {}) {
  const h = {};
  if (qui) h["x-dev-email"] = qui;
  if (origine && methode !== "GET") h.origin = origine;
  let body;
  if (brut) { body = brut; h["content-type"] = type; }
  else if (corps !== undefined) { body = JSON.stringify(corps); h["content-type"] = type || "application/json"; }
  const r = await fetch(B + chemin, { method: methode, headers: h, body, redirect: "manual" });
  let d = null; const t = r.headers.get("content-type") || "";
  if (t.includes("json")) d = await r.json(); else d = Buffer.from(await r.arrayBuffer());
  return { s: r.status, d, h: r.headers };
}
const site = (nom) => ({ format: "registre-vivant-site", version: 1, id: "autre", ref: "ESS", demo: true, name: nom, H: 3, size: [10, 8], levels: [{ id: "RDC", name: "Rez-de-chaussée", short: "RDC", z: 0 }], rooms: [["RDC", "Hall", 0, 0, 10, 8]],
  eq: [{ id: "TGBT", rep: "TGBT", name: "Tableau général", lot: "ELEC", ifc: "IfcElectricDistributionBoard", level: "RDC", room: "Hall", parts: [{ b: [1, 1, 0, 2, 1.4, 2] }], props: {}, obs: [] }], reports: [], maint: {}, power: {}, read: {}, contracts: [] });
const etat = (plus = {}) => Object.assign({ app: "registre-vivant", version: 1, releve: { added: [{ id: "REL-BAES-R01", rep: "BAES-R01", name: "Bloc de secours", lot: "ELEC", ifc: "IfcLamp", level: "RDC", room: "Hall", b: [3, 3, 0, 3.6, 3.4, 1.2], props: {} }], edits: { TGBT: { rep: "TGBT-A", name: "Tableau général basse tension", props: {} } }, obs: [] }, observations: {}, maintenance: {}, abonnements: [], devis: {}, photos: {}, fonds: {} }, plus);
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("photo d'essai " + ID)]);
const sha = (b) => createHash("sha256").update(b).digest("hex");

console.log("Serveur : " + B + " · site d'essai : " + ID);

console.log("Connexion et droits");
let r = await appel("GET", "/api/public/etat"); vu("le serveur public répond", r.s === 200 && r.d.enLigne === true);
r = await appel("GET", "/api/moi"); vu("sans connexion : refus", r.s === 401);
r = await appel("GET", "/api/moi", { qui: ADMIN }); vu("administrateur reconnu", r.s === 200 && r.d.admin === true);
r = await appel("GET", "/api/moi", { qui: CLIENT }); vu("client : aucun site au départ", r.s === 200 && r.d.admin === false && r.d.sites.length === 0);
r = await appel("GET", "/api/connexion?retour=" + encodeURIComponent("/?site=x#TGBT"), { qui: ADMIN }); vu("retour après connexion", r.s === 302 && r.h.get("location") === "/?site=x#TGBT");
r = await appel("GET", "/api/connexion?retour=" + encodeURIComponent("//pirate.example/"), { qui: ADMIN }); vu("retour vers un autre domaine refusé", r.s === 302 && r.h.get("location") === "/");
r = await appel("GET", "/api/connexion?retour=" + encodeURIComponent("/\\pirate.example/"), { qui: ADMIN }); vu("retour avec barre inversée refusé", r.s === 302 && r.h.get("location") === "/");

console.log("Mise en ligne d'un site");
r = await appel("PUT", "/api/sites/" + ID, { qui: CLIENT, corps: { site: site("Hôtel d'essai"), etat: etat(), base: 0 } }); vu("un client ne peut pas créer un site", r.s === 403);
r = await appel("PUT", "/api/sites/" + ID, { qui: ADMIN, corps: { site: site("Hôtel d'essai"), etat: etat(), base: 0 }, origine: "https://pirate.example" }); vu("envoi depuis une autre page refusé", r.s === 403);
r = await appel("PUT", "/api/sites/" + ID, { qui: ADMIN, corps: { site: { format: "autre" }, etat: etat(), base: 0 } }); vu("fichier qui n'est pas un site refusé", r.s === 400);
r = await appel("PUT", "/api/sites/" + ID, { qui: ADMIN, corps: { site: site("Hôtel d'essai"), etat: etat(), base: 0 } }); vu("l'administrateur crée le site", r.s === 201 && r.d.version === 1 && /^[a-z0-9]{16}$/.test(r.d.cle), JSON.stringify(r.d));
const CLE = r.d.cle;
r = await appel("PUT", "/api/sites/" + ID, { qui: ADMIN, corps: { site: site("Hôtel d'essai"), etat: etat(), base: 0 } }); vu("création en double : conflit", r.s === 409);
r = await appel("GET", "/api/sites/" + ID, { qui: ADMIN }); vu("relecture : identifiant imposé, plus de mention démonstration", r.s === 200 && r.d.site.id === ID && r.d.site.demo === false && r.d.version === 1 && r.d.role === "admin");
r = await appel("GET", "/api/sites/" + ID, { qui: CLIENT }); vu("client sans accès : site invisible", r.s === 404);
r = await appel("GET", "/api/sites/" + ID + "/version", { qui: INCONNU }); vu("inconnu : version invisible", r.s === 404);

console.log("Accès");
r = await appel("PUT", "/api/sites/" + ID + "/acces", { qui: CLIENT, corps: { email: CLIENT, role: "gestion" } }); vu("un client ne peut pas se donner un accès", r.s === 403);
r = await appel("PUT", "/api/sites/" + ID + "/acces", { qui: ADMIN, corps: { email: "pas une adresse", role: "gestion" } }); vu("adresse incorrecte refusée", r.s === 400);
r = await appel("PUT", "/api/sites/" + ID + "/acces", { qui: ADMIN, corps: { email: " Gerant@Hotel-Essai.fr ", role: "gestion" } }); vu("accès gestion donné", r.s === 200 && r.d.acces.some((a) => a.email === CLIENT && a.role === "gestion"));
r = await appel("PUT", "/api/sites/" + ID + "/acces", { qui: ADMIN, corps: { email: LECTEUR, role: "lecture" } }); vu("accès lecture donné", r.s === 200 && r.d.acces.length === 2);
r = await appel("GET", "/api/moi", { qui: CLIENT }); vu("le client voit son site", r.s === 200 && r.d.sites.length === 1 && r.d.sites[0].id === ID && r.d.sites[0].role === "gestion");

console.log("Envois et conflits");
r = await appel("PUT", "/api/sites/" + ID, { qui: LECTEUR, corps: { site: site("Hôtel d'essai"), etat: etat(), base: 1 } }); vu("lecture seule : envoi refusé", r.s === 403);
r = await appel("PUT", "/api/sites/" + ID, { qui: CLIENT, corps: { site: site("Hôtel d'essai (client)"), etat: etat(), base: 1 } }); vu("le client envoie la version 2", r.s === 200 && r.d.version === 2);
r = await appel("PUT", "/api/sites/" + ID, { qui: ADMIN, corps: { site: site("Hôtel d'essai (admin)"), etat: etat(), base: 1 } }); vu("envoi sur une version dépassée : conflit signalé", r.s === 409 && r.d.version === 2 && r.d.par === CLIENT, JSON.stringify(r.d));
r = await appel("GET", "/api/sites/" + ID, { qui: LECTEUR }); vu("rien n'a été écrasé", r.s === 200 && r.d.site.name === "Hôtel d'essai (client)" && r.d.role === "lecture");
const deux = await Promise.all([1, 2].map((i) => appel("PUT", "/api/sites/" + ID, { qui: i === 1 ? ADMIN : CLIENT, corps: { site: site("Envoi simultané " + i), etat: etat(), base: 2 } })));
vu("deux envois simultanés : un seul passe", deux.map((x) => x.s).sort().join() === "200,409", deux.map((x) => x.s).join());
r = await appel("PUT", "/api/sites/" + ID, { qui: ADMIN, corps: { site: site("x"), etat: etat({ gros: "x".repeat(1600000) }), base: 3 } }); vu("relevé trop volumineux refusé", r.s === 413);

console.log("Photos");
const S = sha(jpeg);
r = await appel("PUT", "/api/sites/" + ID, { qui: CLIENT, corps: { site: site("Avec photo"), etat: etat({ photos: { TGBT: { d: "blob:" + S, dt: "31/12/2026", cap: "Vue d'ensemble" } } }), base: 3 } }); vu("relevé citant une photo non envoyée : refus", r.s === 422 && r.d.manquants[0] === S);
r = await appel("POST", "/api/sites/" + ID + "/fichiers/manquants", { qui: CLIENT, corps: { shas: [S, "pas-un-sha"] } }); vu("liste des photos manquantes", r.s === 200 && r.d.manquants.join() === S);
r = await appel("PUT", "/api/sites/" + ID + "/fichiers/" + S, { qui: LECTEUR, brut: jpeg, type: "image/jpeg" }); vu("lecture seule : dépôt de photo refusé", r.s === 403);
r = await appel("PUT", "/api/sites/" + ID + "/fichiers/" + S, { qui: CLIENT, brut: Buffer.from("<script>alert(1)</script>"), type: "text/html" }); vu("fichier qui n'est pas une image refusé", r.s === 415);
r = await appel("PUT", "/api/sites/" + ID + "/fichiers/" + S, { qui: CLIENT, brut: Buffer.from("<svg onload=alert(1)>"), type: "image/jpeg" }); vu("fausse image refusée", r.s === 415);
r = await appel("PUT", "/api/sites/" + ID + "/fichiers/" + sha(Buffer.from("autre")), { qui: CLIENT, brut: jpeg, type: "image/jpeg" }); vu("empreinte qui ne correspond pas refusée", r.s === 400);
r = await appel("PUT", "/api/sites/" + ID + "/fichiers/" + S, { qui: CLIENT, brut: jpeg, type: "image/jpeg" }); vu("photo déposée", r.s === 201);
r = await appel("PUT", "/api/sites/" + ID + "/fichiers/" + S, { qui: CLIENT, brut: jpeg, type: "image/jpeg" }); vu("même photo déposée deux fois : sans effet", r.s === 201);
r = await appel("GET", "/api/sites/" + ID + "/fichiers/" + S, { qui: LECTEUR }); vu("photo relue à l'identique", r.s === 200 && Buffer.compare(r.d, jpeg) === 0 && r.h.get("content-type") === "image/jpeg");
r = await appel("GET", "/api/sites/" + ID + "/fichiers/" + S, { qui: INCONNU }); vu("photo invisible sans accès", r.s === 404);
r = await appel("PUT", "/api/sites/" + ID, { qui: CLIENT, corps: { site: site("Avec photo"), etat: etat({ photos: { TGBT: { d: "blob:" + S, dt: "31/12/2026", cap: "Vue d'ensemble" } } }), base: 3 } }); vu("relevé avec photo accepté", r.s === 200 && r.d.version === 4);
r = await appel("PUT", "/api/sites/essai-jamais-cree/fichiers/" + S, { qui: CLIENT, brut: jpeg, type: "image/jpeg" }); vu("pas de dépôt sur un site inexistant", r.s === 404);

console.log("Signalement par QR code, sans connexion");
r = await appel("GET", "/api/public/sites/" + ID + "/equipements/TGBT?k=" + CLE); vu("fiche minimale, avec le repère corrigé au relevé", r.s === 200 && r.d.site === "Avec photo" && r.d.eq.rep === "TGBT-A" && r.d.eq.niveau === "Rez-de-chaussée" && Object.keys(r.d.eq).sort().join() === "id,local,name,niveau,rep", JSON.stringify(r.d));
r = await appel("GET", "/api/public/sites/" + ID + "/equipements/REL-BAES-R01?k=" + CLE); vu("équipement ajouté au relevé visible", r.s === 200 && r.d.eq.rep === "BAES-R01");
r = await appel("GET", "/api/public/sites/" + ID + "/equipements/TGBT?k=mauvaisecle"); const a = r;
r = await appel("GET", "/api/public/sites/site-inexistant/equipements/TGBT?k=" + CLE); vu("mauvaise clé et site inconnu : même refus", a.s === 404 && r.s === 404 && a.d.erreur === r.d.erreur);
r = await appel("GET", "/api/public/sites/" + ID + "/equipements/TGBT"); vu("sans clé : refus", r.s === 404);
r = await appel("POST", "/api/public/signalements", { corps: { site: ID, k: "mauvaisecle", eq: "TGBT", texte: "Le disjoncteur saute" } }); vu("signalement avec une mauvaise clé refusé", r.s === 404);
r = await appel("POST", "/api/public/signalements", { corps: { site: ID, k: CLE, eq: "INCONNU", texte: "Le disjoncteur saute" } }); vu("signalement sur un équipement inconnu refusé", r.s === 404);
r = await appel("POST", "/api/public/signalements", { corps: { site: ID, k: CLE, eq: "TGBT", texte: " " } }); vu("signalement vide refusé", r.s === 400);
r = await appel("POST", "/api/public/signalements", { corps: { site: ID, k: CLE, eq: "TGBT", texte: "Le disjoncteur de la cuisine saute <b>souvent</b>", nom: "Réception" }, origine: "" }); vu("signalement enregistré", r.s === 201 && /^SIG-[A-Z0-9]+$/.test(r.d.ref), JSON.stringify(r.d));
const REF = r.d.ref;
r = await appel("GET", "/api/sites/" + ID + "/signalements", { qui: CLIENT }); vu("le gestionnaire le retrouve, texte intact", r.s === 200 && r.d.signalements.length === 1 && r.d.signalements[0].id === REF && r.d.signalements[0].texte.includes("<b>souvent</b>") && r.d.signalements[0].auteur === "Réception");
r = await appel("GET", "/api/sites/" + ID + "/signalements", { qui: INCONNU }); vu("signalements invisibles sans accès", r.s === 404);
let codes = []; for (let i = 0; i < 6; i++) codes.push((await appel("POST", "/api/public/signalements", { corps: { site: ID, k: CLE, eq: "TGBT", texte: "Signalement en rafale " + i } })).s);
vu("rafale : 6 par heure au plus depuis la même connexion", codes.join() === "201,201,201,201,201,429", codes.join());

console.log("Retrait d'un accès");
r = await appel("DELETE", "/api/sites/" + ID + "/acces?email=" + encodeURIComponent(CLIENT), { qui: ADMIN }); vu("accès retiré", r.s === 200 && r.d.acces.length === 1);
r = await appel("GET", "/api/sites/" + ID, { qui: CLIENT }); vu("le site redevient invisible pour ce client", r.s === 404);

console.log("Jeton Cloudflare Access (vérification de la signature)");
{
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const autre = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = Object.assign(publicKey.export({ format: "jwk" }), { kid: "cle-1", alg: "RS256", use: "sig" });
  const env = { ACCESS_TEAM: "nt-essai", ACCESS_AUD: "aud-registre" };
  const vrai = globalThis.fetch; let appels = 0;
  globalThis.fetch = async (u) => { appels++; return new Response(JSON.stringify({ keys: String(u) === "https://nt-essai.cloudflareaccess.com/cdn-cgi/access/certs" ? [jwk] : [] }), { headers: { "content-type": "application/json" } }); };
  const u = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const t = Math.floor(Date.now() / 1000);
  const jeton = (corps, cle = privateKey, tete = { alg: "RS256", kid: "cle-1" }) => { const d = u(tete) + "." + u(corps); return d + "." + createSign("RSA-SHA256").update(d).sign(cle).toString("base64url"); };
  const bon = { iss: "https://nt-essai.cloudflareaccess.com", aud: ["aud-registre"], exp: t + 600, nbf: t - 5, email: "Oussama@NT-ing.fr" };
  vu("jeton valide accepté, adresse en minuscules", (await verifierJeton(jeton(bon), env)) === "oussama@nt-ing.fr");
  vu("jeton signé par une autre clé refusé", (await verifierJeton(jeton(bon, autre.privateKey), env)) === null);
  vu("jeton expiré refusé", (await verifierJeton(jeton({ ...bon, exp: t - 1 }), env)) === null);
  vu("jeton d'une autre application refusé", (await verifierJeton(jeton({ ...bon, aud: ["autre-appli"] }), env)) === null);
  vu("jeton d'une autre équipe refusé", (await verifierJeton(jeton({ ...bon, iss: "https://pirate.cloudflareaccess.com" }), env)) === null);
  vu("jeton sans adresse refusé", (await verifierJeton(jeton({ ...bon, email: undefined }), env)) === null);
  vu("jeton « sans signature » refusé", (await verifierJeton(u({ alg: "none", kid: "cle-1" }) + "." + u(bon) + ".", env)) === null);
  const m = jeton(bon).split("."); m[1] = u({ ...bon, email: "pirate@ailleurs.fr" });
  vu("jeton modifié après signature refusé", (await verifierJeton(m.join("."), env)) === null);
  vu("jeton absent refusé", (await verifierJeton(null, env)) === null);
  vu("sans réglage Access : tout est refusé", (await verifierJeton(jeton(bon), {})) === null);
  vu("les clés publiques ne sont demandées qu'une fois", appels === 1, String(appels));
  globalThis.fetch = vrai;
}

console.log("\n" + ok + " essais réussis, " + ko + " en échec.");
process.exit(ko ? 1 : 0);
