// Registre Vivant : serveur des sites réels (Cloudflare Workers, base D1, fichiers R2).
// L'application (index.html) reste un site statique ; ce fichier ne répond qu'aux adresses /api/…
//
//   /api/public/…   sans connexion : présence du serveur, fiche minimale d'un équipement et signalement par QR code
//   /api/…          avec connexion : Cloudflare Access vérifie l'adresse de la personne, ce serveur vérifie ses droits
//
// Réglages (wrangler.jsonc ou tableau de bord Cloudflare) :
//   ACCESS_TEAM   nom de l'équipe Cloudflare Access (ex. « nt-ing » pour nt-ing.cloudflareaccess.com)
//   ACCESS_AUD    étiquette AUD de l'application Access qui protège /api
//   ADMIN_EMAILS  adresses des administrateurs NT, séparées par des virgules
//   DB            base D1 · FICHIERS : compartiment R2 (photos, fonds de plan)

const SITE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const EQ_ID = /^[A-Za-z0-9][A-Za-z0-9_.+-]{0,59}$/;
const SHA = /^[0-9a-f]{64}$/;
const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/;
const MAX_DOC = 1500000;      // un document JSON (D1 refuse au-delà de 2 Mo par valeur)
const MAX_FICHIER = 2500000;  // une photo ou un fond de plan
const MAX_FICHIERS = 2000;    // par site
const TYPES = { "image/jpeg": [0xff, 0xd8, 0xff], "image/png": [0x89, 0x50, 0x4e, 0x47], "image/webp": [0x52, 0x49, 0x46, 0x46] };
const VERSIONS_GARDEES = 10;

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS sites (id TEXT PRIMARY KEY, nom TEXT NOT NULL, site TEXT NOT NULL, etat TEXT NOT NULL, version INTEGER NOT NULL, maj TEXT NOT NULL, par TEXT NOT NULL, cle TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS acces (site_id TEXT NOT NULL, email TEXT NOT NULL, role TEXT NOT NULL, PRIMARY KEY (site_id, email))",
  "CREATE TABLE IF NOT EXISTS historique (site_id TEXT NOT NULL, version INTEGER NOT NULL, site TEXT NOT NULL, etat TEXT NOT NULL, maj TEXT NOT NULL, par TEXT NOT NULL, PRIMARY KEY (site_id, version))",
  "CREATE TABLE IF NOT EXISTS signalements (id TEXT PRIMARY KEY, site_id TEXT NOT NULL, eq TEXT NOT NULL, texte TEXT NOT NULL, auteur TEXT NOT NULL, cree TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS signalements_site ON signalements (site_id, cree)",
  "CREATE TABLE IF NOT EXISTS fichiers (site_id TEXT NOT NULL, sha TEXT NOT NULL, type TEXT NOT NULL, taille INTEGER NOT NULL, PRIMARY KEY (site_id, sha))",
  "CREATE TABLE IF NOT EXISTS debits (cle TEXT PRIMARY KEY, n INTEGER NOT NULL, fin INTEGER NOT NULL)",
];
let pret = null;
function preparer(env) {
  if (!pret) pret = env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s))).catch((e) => { pret = null; throw e; });
  return pret;
}

class Refus extends Error {
  constructor(code, message, plus) { super(message); this.code = code; this.plus = plus || {}; }
}
const json = (data, code = 200) =>
  new Response(JSON.stringify(data), { status: code, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });

// ---------- Identité : jeton signé par Cloudflare Access ----------
let cles = { quand: 0, par: new Map() };
const b64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
const equipe = (env) => { const t = String(env.ACCESS_TEAM || "").trim().replace(/^https?:\/\//, "").replace(/\/+$/, ""); return t ? "https://" + (t.includes(".") ? t : t + ".cloudflareaccess.com") : ""; };

export async function verifierJeton(jeton, env, maintenant = Date.now()) {
  const emetteur = equipe(env), aud = String(env.ACCESS_AUD || "").trim();
  if (!emetteur || !aud || typeof jeton !== "string") return null;
  const p = jeton.split(".");
  if (p.length !== 3) return null;
  let tete, corps;
  try { tete = JSON.parse(new TextDecoder().decode(b64(p[0]))); corps = JSON.parse(new TextDecoder().decode(b64(p[1]))); } catch (e) { return null; }
  if (!tete || tete.alg !== "RS256" || typeof tete.kid !== "string") return null;
  if (!cles.par.has(tete.kid) || maintenant - cles.quand > 3600000) {
    const r = await fetch(emetteur + "/cdn-cgi/access/certs");
    if (!r.ok) return null;
    const d = await r.json(); const par = new Map();
    for (const k of Array.isArray(d.keys) ? d.keys : []) if (k && k.kid && k.kty === "RSA") par.set(k.kid, k);
    cles = { quand: maintenant, par };
  }
  const jwk = cles.par.get(tete.kid);
  if (!jwk) return null;
  let ok = false;
  try {
    const cle = await crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", cle, b64(p[2]), new TextEncoder().encode(p[0] + "." + p[1]));
  } catch (e) { return null; }
  if (!ok || !corps) return null;
  const t = Math.floor(maintenant / 1000);
  const auds = Array.isArray(corps.aud) ? corps.aud : [corps.aud];
  if (corps.iss !== emetteur || !auds.includes(aud)) return null;
  if (typeof corps.exp !== "number" || corps.exp <= t) return null;
  if (typeof corps.nbf === "number" && corps.nbf > t + 60) return null;
  const email = typeof corps.email === "string" ? corps.email.trim().toLowerCase() : "";
  return EMAIL.test(email) ? email : null;
}

// Retourne l'adresse de la personne connectée, ou lève un refus.
async function identite(request, env, url) {
  if (env.ACCESS_TEAM && env.ACCESS_AUD) {
    const email = await verifierJeton(request.headers.get("cf-access-jwt-assertion"), env);
    if (!email) throw new Refus(401, "Connexion nécessaire.");
    return email;
  }
  // Essais sur un poste de développement uniquement : jamais actif sur un vrai nom de domaine.
  if (env.DEV_AUTH === "1" && (url.hostname === "localhost" || url.hostname === "127.0.0.1")) {
    const email = String(request.headers.get("x-dev-email") || env.DEV_EMAIL || "").trim().toLowerCase();
    if (!EMAIL.test(email)) throw new Refus(401, "Connexion nécessaire.");
    return email;
  }
  throw new Refus(503, "La connexion n'est pas encore configurée sur ce serveur (ACCESS_TEAM et ACCESS_AUD).");
}
const estAdmin = (env, email) => String(env.ADMIN_EMAILS || "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean).includes(email);
async function role(env, email, site) {
  if (estAdmin(env, email)) return "admin";
  const r = await env.DB.prepare("SELECT role FROM acces WHERE site_id=? AND email=?").bind(site, email).first();
  return r ? r.role : null;
}

// ---------- Outils ----------
async function corpsJson(request, max) {
  if (!/^application\/json\b/i.test(request.headers.get("content-type") || "")) throw new Refus(415, "Envoi attendu au format JSON.");
  if (Number(request.headers.get("content-length") || 0) > max) throw new Refus(413, "Envoi trop volumineux.");
  const buf = await request.arrayBuffer();
  if (buf.byteLength > max) throw new Refus(413, "Envoi trop volumineux.");
  try { const d = JSON.parse(new TextDecoder().decode(buf)); if (d && typeof d === "object") return d; } catch (e) {}
  throw new Refus(400, "Envoi illisible.");
}
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (data) => hex(await crypto.subtle.digest("SHA-256", typeof data === "string" ? new TextEncoder().encode(data) : data));
const aleatoire = (n) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return [...a].map((b) => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join(""); };
const texte = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, n);

// Fiche minimale d'un équipement : c'est tout ce que voit une personne non connectée.
function ficheMinimale(site, etat, id) {
  const rel = etat && etat.releve && typeof etat.releve === "object" ? etat.releve : {};
  let e = (Array.isArray(site.eq) ? site.eq : []).find((x) => x && x.id === id);
  if (!e) e = (Array.isArray(rel.added) ? rel.added : []).find((x) => x && x.id === id);
  if (!e || e.kids) return null;
  const c = rel.edits && typeof rel.edits === "object" && rel.edits[id] ? rel.edits[id] : {};
  const nv = (Array.isArray(site.levels) ? site.levels : []).find((l) => l && l.id === e.level);
  return { id, rep: texte(c.rep || e.rep || id, 24), name: texte(c.name || e.name, 160), niveau: texte(nv ? nv.name : "", 60), local: texte(e.room, 80) };
}

// ---------- Routes publiques ----------
async function publicEquipement(env, url, id, eq) {
  const r = await env.DB.prepare("SELECT nom, site, etat, cle FROM sites WHERE id=?").bind(id).first();
  // Même réponse pour un site inconnu et pour une mauvaise clé : rien ne permet de deviner les sites existants.
  if (!r || r.cle !== url.searchParams.get("k")) throw new Refus(404, "Lien de signalement inconnu ou périmé.");
  const f = ficheMinimale(JSON.parse(r.site), JSON.parse(r.etat), eq);
  if (!f) throw new Refus(404, "Équipement introuvable sur ce site.");
  return json({ site: r.nom, eq: f });
}
async function limiter(env, cle, max, maintenant) {
  const fin = Math.floor(maintenant / 3600000) * 3600 + 3600;
  const r = await env.DB.prepare("INSERT INTO debits (cle, n, fin) VALUES (?, 1, ?) ON CONFLICT(cle) DO UPDATE SET n = n + 1 RETURNING n").bind(cle + "|" + fin, fin).first();
  if (r && r.n > max) throw new Refus(429, "Trop de signalements envoyés depuis une heure. Réessaie plus tard, ou préviens directement le mainteneur.");
}
async function publicSignalement(request, env) {
  const d = await corpsJson(request, 4000);
  const id = String(d.site || ""), eq = String(d.eq || "");
  if (!SITE_ID.test(id) || !EQ_ID.test(eq)) throw new Refus(400, "Signalement incomplet.");
  const r = await env.DB.prepare("SELECT site, etat, cle FROM sites WHERE id=?").bind(id).first();
  if (!r || r.cle !== d.k) throw new Refus(404, "Lien de signalement inconnu ou périmé.");
  if (!ficheMinimale(JSON.parse(r.site), JSON.parse(r.etat), eq)) throw new Refus(404, "Équipement introuvable sur ce site.");
  const t = texte(d.texte, 400), auteur = texte(d.nom, 60);
  if (t.length < 3) throw new Refus(400, "Décris le problème en quelques mots.");
  const maintenant = Date.now();
  await env.DB.prepare("DELETE FROM debits WHERE fin < ?").bind(Math.floor(maintenant / 1000)).run();
  const ip = request.headers.get("cf-connecting-ip") || "inconnue";
  await limiter(env, "ip|" + (await sha256(ip + "|" + id)).slice(0, 32), 6, maintenant);
  await limiter(env, "site|" + id, 60, maintenant);
  const ref = "SIG-" + maintenant.toString(36).toUpperCase() + aleatoire(3).toUpperCase();
  await env.DB.prepare("INSERT INTO signalements (id, site_id, eq, texte, auteur, cree) VALUES (?, ?, ?, ?, ?, ?)").bind(ref, id, eq, t, auteur, new Date(maintenant).toISOString()).run();
  return json({ ref }, 201);
}

// ---------- Routes avec connexion ----------
async function moi(env, email) {
  const admin = estAdmin(env, email);
  const q = admin
    ? env.DB.prepare("SELECT id, nom, version, maj, par, 'admin' AS role FROM sites ORDER BY nom")
    : env.DB.prepare("SELECT s.id, s.nom, s.version, s.maj, s.par, a.role FROM sites s JOIN acces a ON a.site_id = s.id WHERE a.email = ? ORDER BY s.nom").bind(email);
  const sites = (await q.all()).results || [];
  return json({ email, admin, sites, photos: !!env.FICHIERS });
}
async function lireSite(env, email, id) {
  const ro = await role(env, email, id);
  const r = ro ? await env.DB.prepare("SELECT site, etat, version, maj, par, cle FROM sites WHERE id=?").bind(id).first() : null;
  if (!r) throw new Refus(404, "Site introuvable, ou tu n'y as pas accès.");
  return json({ site: JSON.parse(r.site), etat: JSON.parse(r.etat), version: r.version, maj: r.maj, par: r.par, cle: r.cle, role: ro });
}
async function versionSite(env, email, id) {
  const ro = await role(env, email, id);
  const r = ro ? await env.DB.prepare("SELECT version, maj, par FROM sites WHERE id=?").bind(id).first() : null;
  if (!r) throw new Refus(404, "Site introuvable, ou tu n'y as pas accès.");
  return json(r);
}
async function ecrireSite(request, env, email, id) {
  const d = await corpsJson(request, 2 * MAX_DOC + 20000);
  const site = d.site, etat = d.etat, base = Number(d.base);
  if (!site || typeof site !== "object" || site.format !== "registre-vivant-site" || !texte(site.name, 200)) throw new Refus(400, "Ce fichier n'est pas un site Registre Vivant.");
  if (!etat || typeof etat !== "object" || etat.app !== "registre-vivant") throw new Refus(400, "Le relevé envoyé est illisible.");
  if (!Number.isInteger(base) || base < 0) throw new Refus(400, "Version de départ absente.");
  site.id = id; site.demo = false;
  const sSite = JSON.stringify(site), sEtat = JSON.stringify(etat);
  if (sSite.length > MAX_DOC) throw new Refus(413, "La maquette de ce site est trop volumineuse pour l'hébergement (1,5 Mo au plus).");
  if (sEtat.length > MAX_DOC) throw new Refus(413, "Le relevé de ce site est trop volumineux pour l'hébergement (1,5 Mo au plus, hors photos).");
  // Toute photo citée par le relevé doit déjà être rangée dans R2.
  const cites = [...new Set([...sEtat.matchAll(/"blob:([0-9a-f]{64})"/g)].map((m) => m[1]))];
  if (cites.length) {
    const eus = new Set(((await env.DB.prepare("SELECT sha FROM fichiers WHERE site_id=?").bind(id).all()).results || []).map((x) => x.sha));
    const manquants = cites.filter((s) => !eus.has(s));
    if (manquants.length) throw new Refus(422, "Des photos n'ont pas été envoyées.", { manquants });
  }
  const ro = await role(env, email, id);
  const actuel = await env.DB.prepare("SELECT version, maj, par, cle FROM sites WHERE id=?").bind(id).first();
  const maj = new Date().toISOString(), nom = texte(site.name, 200);
  if (!actuel) {
    if (ro !== "admin") throw new Refus(403, "Seul un administrateur NT peut mettre un nouveau site en ligne.");
    if (base !== 0) throw new Refus(409, "Ce site n'existe plus en ligne.", { version: 0 });
    const cle = aleatoire(16);
    try {
      await env.DB.batch([
        env.DB.prepare("INSERT INTO sites (id, nom, site, etat, version, maj, par, cle) VALUES (?, ?, ?, ?, 1, ?, ?, ?)").bind(id, nom, sSite, sEtat, maj, email, cle),
        env.DB.prepare("INSERT INTO historique (site_id, version, site, etat, maj, par) VALUES (?, 1, ?, ?, ?, ?)").bind(id, sSite, sEtat, maj, email),
      ]);
    } catch (e) { throw new Refus(409, "Un site portant cet identifiant vient d'être créé en ligne.", { version: 1 }); }
    return json({ version: 1, maj, par: email, cle }, 201);
  }
  if (ro !== "admin" && ro !== "gestion") throw new Refus(403, ro ? "Ton accès à ce site est en lecture seule." : "Tu n'as pas accès à ce site.");
  const conflit = () => new Refus(409, "Ce site a été modifié en ligne depuis ta dernière récupération.", { version: actuel.version, maj: actuel.maj, par: actuel.par });
  if (base !== actuel.version) throw conflit();
  const v = actuel.version + 1;
  const res = await env.DB.batch([
    env.DB.prepare("UPDATE sites SET nom=?, site=?, etat=?, version=?, maj=?, par=? WHERE id=? AND version=?").bind(nom, sSite, sEtat, v, maj, email, id, actuel.version),
    env.DB.prepare("INSERT INTO historique (site_id, version, site, etat, maj, par) SELECT id, version, site, etat, maj, par FROM sites WHERE id=? AND version=?").bind(id, v),
    env.DB.prepare("DELETE FROM historique WHERE site_id=? AND version <= ?").bind(id, v - VERSIONS_GARDEES),
  ]);
  if (!res[0].meta || res[0].meta.changes !== 1) throw conflit();
  return json({ version: v, maj, par: email, cle: actuel.cle });
}

async function droitFichiers(env, email, id, ecriture) {
  const ro = await role(env, email, id);
  const existe = await env.DB.prepare("SELECT 1 AS x FROM sites WHERE id=?").bind(id).first();
  // Avant la première mise en ligne d'un site, seul un administrateur peut y déposer des photos.
  if (!ro || (!existe && ro !== "admin")) throw new Refus(404, "Site introuvable, ou tu n'y as pas accès.");
  if (ecriture && ro === "lecture") throw new Refus(403, "Ton accès à ce site est en lecture seule.");
  if (!env.FICHIERS) throw new Refus(503, "Le rangement des photos (R2) n'est pas encore activé sur ce serveur.");
}
async function fichiersManquants(request, env, email, id) {
  await droitFichiers(env, email, id, true);
  const d = await corpsJson(request, 400000);
  const shas = (Array.isArray(d.shas) ? d.shas : []).filter((s) => SHA.test(s)).slice(0, 5000);
  const eus = new Set(((await env.DB.prepare("SELECT sha FROM fichiers WHERE site_id=?").bind(id).all()).results || []).map((x) => x.sha));
  return json({ manquants: shas.filter((s) => !eus.has(s)) });
}
async function deposerFichier(request, env, email, id, sha) {
  await droitFichiers(env, email, id, true);
  const type = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (!TYPES[type]) throw new Refus(415, "Seules les images JPEG, PNG et WebP sont acceptées.");
  if (Number(request.headers.get("content-length") || 0) > MAX_FICHIER) throw new Refus(413, "Image trop lourde (2,5 Mo au plus).");
  const buf = await request.arrayBuffer();
  if (!buf.byteLength || buf.byteLength > MAX_FICHIER) throw new Refus(413, "Image trop lourde (2,5 Mo au plus).");
  const o = new Uint8Array(buf);
  if (!TYPES[type].every((b, i) => o[i] === b)) throw new Refus(415, "Le contenu ne correspond pas à une image " + type.slice(6).toUpperCase() + ".");
  if ((await sha256(buf)) !== sha) throw new Refus(400, "Image abîmée pendant l'envoi : recommence.");
  const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM fichiers WHERE site_id=?").bind(id).first();
  if (n && n.n >= MAX_FICHIERS) throw new Refus(413, "Ce site a atteint le nombre maximal de photos en ligne.");
  await env.FICHIERS.put("sites/" + id + "/" + sha, buf, { httpMetadata: { contentType: type } });
  await env.DB.prepare("INSERT OR IGNORE INTO fichiers (site_id, sha, type, taille) VALUES (?, ?, ?, ?)").bind(id, sha, type, buf.byteLength).run();
  return json({ ok: true }, 201);
}
async function lireFichier(env, email, id, sha) {
  await droitFichiers(env, email, id, false);
  const f = await env.DB.prepare("SELECT type FROM fichiers WHERE site_id=? AND sha=?").bind(id, sha).first();
  const o = f ? await env.FICHIERS.get("sites/" + id + "/" + sha) : null;
  if (!o) throw new Refus(404, "Photo introuvable.");
  return new Response(o.body, { headers: { "content-type": f.type, "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'" } });
}
async function lireSignalements(env, email, id) {
  if (!(await role(env, email, id))) throw new Refus(404, "Site introuvable, ou tu n'y as pas accès.");
  const r = await env.DB.prepare("SELECT id, eq, texte, auteur, cree FROM signalements WHERE site_id=? ORDER BY cree DESC LIMIT 500").bind(id).all();
  return json({ signalements: r.results || [] });
}
async function acces(request, env, email, id, url) {
  if (!estAdmin(env, email)) throw new Refus(403, "Seul un administrateur NT gère les accès.");
  if (!(await env.DB.prepare("SELECT 1 AS x FROM sites WHERE id=?").bind(id).first())) throw new Refus(404, "Site introuvable.");
  if (request.method === "PUT") {
    const d = await corpsJson(request, 2000);
    const qui = String(d.email || "").trim().toLowerCase(), ro = d.role === "lecture" ? "lecture" : d.role === "gestion" ? "gestion" : "";
    if (!EMAIL.test(qui) || qui.length > 120 || !ro) throw new Refus(400, "Adresse ou rôle incorrect.");
    await env.DB.prepare("INSERT INTO acces (site_id, email, role) VALUES (?, ?, ?) ON CONFLICT(site_id, email) DO UPDATE SET role = excluded.role").bind(id, qui, ro).run();
  } else if (request.method === "DELETE") {
    await env.DB.prepare("DELETE FROM acces WHERE site_id=? AND email=?").bind(id, String(url.searchParams.get("email") || "").trim().toLowerCase()).run();
  } else if (request.method !== "GET") throw new Refus(405, "Méthode non prise en charge.");
  const r = await env.DB.prepare("SELECT email, role FROM acces WHERE site_id=? ORDER BY email").bind(id).all();
  return json({ acces: r.results || [] });
}

// ---------- Aiguillage ----------
async function api(request, env, url) {
  const p = url.pathname.replace(/\/+$/, "").split("/").slice(2); // après /api
  const m = request.method;
  if (p[0] === "public") {
    if (m === "GET" && p[1] === "etat" && p.length === 2) return json({ enLigne: true });
    await preparer(env);
    if (m === "GET" && p[1] === "sites" && p[3] === "equipements" && p.length === 5 && SITE_ID.test(p[2]) && EQ_ID.test(decodeURIComponent(p[4]))) return publicEquipement(env, url, p[2], decodeURIComponent(p[4]));
    if (m === "POST" && p[1] === "signalements" && p.length === 2) return publicSignalement(request, env);
    throw new Refus(404, "Adresse inconnue.");
  }
  const email = await identite(request, env, url);
  // Une écriture doit venir de l'application elle-même, pas d'une autre page ouverte dans le navigateur.
  if (m !== "GET" && m !== "HEAD" && request.headers.get("origin") !== url.origin) throw new Refus(403, "Envoi refusé : il ne vient pas de l'application.");
  if (m === "GET" && p[0] === "connexion" && p.length === 1) {
    const r = url.searchParams.get("retour") || "/";
    return new Response(null, { status: 302, headers: { location: /^\/(?![\/\\])[^\\]*$/.test(r) ? r : "/", "cache-control": "no-store" } });
  }
  await preparer(env);
  if (m === "GET" && p[0] === "moi" && p.length === 1) return moi(env, email);
  if (p[0] === "sites" && SITE_ID.test(p[1] || "")) {
    const id = p[1];
    if (p.length === 2 && m === "GET") return lireSite(env, email, id);
    if (p.length === 2 && m === "PUT") return ecrireSite(request, env, email, id);
    if (p.length === 3 && p[2] === "version" && m === "GET") return versionSite(env, email, id);
    if (p.length === 3 && p[2] === "signalements" && m === "GET") return lireSignalements(env, email, id);
    if (p.length === 3 && p[2] === "acces") return acces(request, env, email, id, url);
    if (p.length === 4 && p[2] === "fichiers" && p[3] === "manquants" && m === "POST") return fichiersManquants(request, env, email, id);
    if (p.length === 4 && p[2] === "fichiers" && SHA.test(p[3]) && m === "PUT") return deposerFichier(request, env, email, id, p[3]);
    if (p.length === 4 && p[2] === "fichiers" && SHA.test(p[3]) && m === "GET") return lireFichier(env, email, id, p[3]);
  }
  throw new Refus(404, "Adresse inconnue.");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/api" && !url.pathname.startsWith("/api/")) return env.ASSETS ? env.ASSETS.fetch(request) : new Response("Introuvable", { status: 404 });
    try {
      if (!env.DB) throw new Refus(503, "La base de données n'est pas encore reliée à ce serveur.");
      return await api(request, env, url);
    } catch (e) {
      if (e instanceof Refus) return json(Object.assign({ erreur: e.message }, e.plus), e.code);
      console.error(e && e.stack ? e.stack : e);
      return json({ erreur: "Erreur du serveur. Réessaie dans un instant." }, 500);
    }
  },
};
