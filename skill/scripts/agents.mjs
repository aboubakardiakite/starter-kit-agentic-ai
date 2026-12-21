// Agents sur mesure : lecture des définitions, liens avec le projet réel, essai et empreinte.
// Une définition peut venir d'un dépôt cloné : tailles bornées, aucun contenu de source lu, rien hors du projet.
import fs from 'node:fs';
import path from 'node:path';
import { Erreur } from './erreur.mjs';
import { cible, ecrire, joli, lireJson, sha } from './fichiers.mjs';
import { nomSecret, relatif } from './garde/chemins.mjs';
import { visible } from './garde/affichage.mjs';

export const AGENTS = '.agentkit/agents';
export const ACCES = ['lecture', 'edition', 'complet'];
export const ETATS = ['reussi', 'echoue', 'non_fait'];
const NOM = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const DEFINITION_MAX = 300_000; // octets
const INSTRUCTIONS_MAX = 100_000; // caractères
const SOURCES_MAX = 100;
const COMMANDES_MAX = 100;
const CHEMIN_MAX = 500;
const CHEMINS_CITES_MAX = 200;
const RESUME_MAX = 500;

const liste = (v) => (v === undefined ? [] : v);

export function chargerAgent(racine, f) {
  const rel = `${AGENTS}/${f}`;
  if (fs.statSync(cible(racine, rel)).size > DEFINITION_MAX) throw new Erreur(`Agent ${f} : définition trop longue (${DEFINITION_MAX} octets au maximum)`);
  const a = lireJson(racine, rel);
  const ko = (m) => { throw new Erreur(`Agent ${f} : ${m}`); };
  if (a === null || typeof a !== 'object' || Array.isArray(a)) ko('une définition est un objet JSON');
  if (!NOM.test(a.nom ?? '')) ko('nom invalide (minuscules, chiffres et tirets)');
  if (`${a.nom}.json` !== f) ko('le nom doit correspondre au fichier');
  if (typeof a.description !== 'string' || !a.description.trim()) ko('description manquante');
  if (typeof a.instructions !== 'string' || !a.instructions.trim()) ko('instructions manquantes');
  if (!ACCES.includes(a.acces)) ko(`acces doit valoir ${ACCES.join(', ')}`);
  for (const cle of ['sources', 'commandes']) {
    if (a[cle] !== undefined && !(Array.isArray(a[cle]) && a[cle].every((x) => typeof x === 'string'))) ko(`${cle} doit être une liste de textes`);
  }
  if (a.essai !== undefined) {
    const e = a.essai;
    if (e === null || typeof e !== 'object' || Array.isArray(e) || !ETATS.includes(e.etat)) ko(`essai.etat doit valoir ${ETATS.join(', ')}`);
    if ((e.resume !== undefined && (typeof e.resume !== 'string' || e.resume.length > RESUME_MAX)) || (e.empreinte !== undefined && typeof e.empreinte !== 'string')) ko(`essai.resume est un texte de ${RESUME_MAX} caractères au plus, essai.empreinte un texte`);
  }
  return a;
}

export function chargerAgents(racine) {
  const d = cible(racine, AGENTS);
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter((f) => f.endsWith('.json')).sort().map((f) => chargerAgent(racine, f));
}

// --- Empreinte et état de l'essai ---

const canonique = (v) => (Array.isArray(v) ? v.map(canonique) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonique(v[k])])) : v);
// SHA-256 de la définition sans `essai`, indépendante de l'ordre des clés et de la mise en forme.
export function empreinte(agent) {
  const { essai: _essai, ...definition } = agent;
  return sha(JSON.stringify(canonique(definition)));
}

// Un essai ne vaut que pour la définition essayée : une empreinte qui ne correspond plus le ramène à non_fait, même après un échec.
export function etatEssai(agent) {
  const e = agent.essai;
  if (!e || e.etat === 'non_fait') return { etat: 'non_fait' };
  if (e.empreinte !== empreinte(agent)) return { etat: 'non_fait', perime: true, declare: e.etat };
  return { etat: e.etat, resume: e.resume ?? '' };
}

const DECLARATION = { reussi: 'réussi', echoue: 'échoué' };
// Une déclaration de l'IA, jamais une preuve.
export function lignesEssais(etats) {
  return Object.entries(etats).map(([nom, e]) => {
    if (e.perime) return `${nom} : Essai périmé, l'agent a changé depuis l'essai déclaré ${DECLARATION[e.declare]} : à refaire`;
    if (e.etat === 'non_fait') return `${nom} : Essai non fait`;
    return `${nom} : Essai déclaré ${DECLARATION[e.etat]} par l'IA : ${e.resume}`;
  });
}

// --- Chemins du projet ---

const estGlob = (t) => t.includes('*');
const avecExtension = (s) => { const i = s.lastIndexOf('.'); return i > 0 && i < s.length - 1; };

// Pourquoi `texte` n'est pas un fichier ou un dossier ordinaire du projet, ou null s'il en est un. Rien n'est ouvert.
function probleme(racine, config, texte) {
  if (typeof texte !== 'string' || !texte.trim()) return 'est vide';
  if (/\p{Cc}/u.test(texte)) return 'contient un caractère de contrôle';
  if (texte.length > CHEMIN_MAX) return `est trop long (${CHEMIN_MAX} caractères au maximum)`;
  const t = texte.replace(/\\/g, '/');
  if (path.isAbsolute(t) || /^([A-Za-z]:|~)/.test(t)) return 'n\'est pas relatif au projet (chemin absolu, hors du projet)';
  const abs = path.resolve(racine, t);
  const rel = relatif(racine, abs);
  if (rel === null) return 'est hors du projet';
  const ignores = new Set(config.secretsIgnores ?? []);
  const secret = (r) => !ignores.has(r) && (r.split('/').some(nomSecret) || nomSecret(r));
  const interne = (r) => /^\.git$/i.test(r.split('/')[0]);
  if (interne(rel)) return 'est le dossier interne de Git, pas une source';
  if (secret(rel)) return 'est un fichier de secrets, qu\'un agent ne doit pas lire';
  let reel;
  try { reel = fs.realpathSync(abs); } catch { return 'n\'existe pas'; }
  let fin;
  try { fin = relatif(fs.realpathSync(racine), reel); } catch { return 'n\'existe pas'; }
  if (fin === null) return 'est hors du projet (lien symbolique)';
  if (interne(fin) || secret(fin)) return 'mène à un fichier de secrets ou interne, qu\'un agent ne doit pas lire';
  const etat = fs.statSync(reel, { throwIfNoEntry: false });
  if (!etat || !(etat.isFile() || etat.isDirectory())) return 'n\'est ni un fichier ni un dossier ordinaire';
  return null;
}

// Ce qui, entre accents graves, désigne un chemin du projet, d'après une forme simple. Sans expression régulière qui puisse boucler.
function chemin(racine, span) {
  if (!span || span.length > CHEMIN_MAX || /\s/.test(span) || span.includes('://') || /[()\\]/.test(span)) return null;
  if (/^([@/~]|[A-Za-z]:)/.test(span)) return null;
  let t = span;
  const i = t.lastIndexOf(':');
  if (i > 0 && i < t.length - 1 && /^\d+$/.test(t.slice(i + 1))) t = t.slice(0, i);
  if (!t.includes('/')) return null;
  const segments = t.split('/').filter(Boolean);
  if (!segments.length) return null;
  const [premier] = segments; const dernier = segments.at(-1);
  const existe = premier !== '..' && fs.lstatSync(path.join(racine, premier), { throwIfNoEntry: false }) !== undefined;
  return existe || avecExtension(dernier) ? t : null;
}

function cites(racine, texte) {
  const trouves = new Map(); let i = 0;
  for (;;) {
    const d = texte.indexOf('`', i); if (d === -1) break;
    const f = texte.indexOf('`', d + 1); if (f === -1) break;
    i = f + 1;
    const span = texte.slice(d + 1, f);
    const t = chemin(racine, span);
    if (t !== null) trouves.set(span, t);
    if (trouves.size > CHEMINS_CITES_MAX) break;
  }
  return trouves;
}

// --- Contrôles ---

function controlerAgent(racine, config, a) {
  const erreurs = []; const alertes = [];
  const ko = (m) => erreurs.push(`Agent ${a.nom} : ${m}`);
  const sources = liste(a.sources); const commandes = liste(a.commandes);
  if (sources.length > SOURCES_MAX) ko(`trop de sources (${sources.length}, ${SOURCES_MAX} au maximum)`);
  else {
    for (const s of sources) {
      if (estGlob(s) && !/\p{Cc}/u.test(s)) { ko(`source \`${s}\` est un motif, pas une source : citer le fichier ou le dossier`); continue; }
      const p = probleme(racine, config, s);
      if (p) ko(`source \`${s}\` ${p}`);
    }
  }
  if (commandes.length > COMMANDES_MAX) ko(`trop de commandes (${commandes.length}, ${COMMANDES_MAX} au maximum)`);
  else {
    for (const nom of commandes) {
      const c = Object.hasOwn(config.commandes ?? {}, nom) ? config.commandes[nom] : null;
      if (!c) ko(`commande \`${nom}\` absente de la configuration`);
      else if (c.statut !== 'valide') ko(`commande \`${nom}\` pas validée dans la configuration (statut : ${c.statut})`);
    }
  }
  if (a.instructions.length > INSTRUCTIONS_MAX) ko(`instructions trop longues (${INSTRUCTIONS_MAX} caractères au maximum)`);
  else {
    const vus = cites(racine, a.instructions);
    if (vus.size > CHEMINS_CITES_MAX) ko(`trop de chemins entre accents graves dans les instructions (${CHEMINS_CITES_MAX} au maximum)`);
    else {
      for (const [span, t] of vus) {
        // Un motif ne demande que son dossier fixe.
        const avant = t.slice(0, t.indexOf('*'));
        const fixe = estGlob(t) ? avant.slice(0, avant.lastIndexOf('/') + 1) || '.' : t;
        const p = probleme(racine, config, fixe);
        if (p) ko(`instructions : \`${span}\` ${estGlob(t) ? `(dossier \`${fixe}\`) ` : ''}${p}. Un chemin que l'agent doit créer s'écrit sans accents graves.`);
      }
    }
  }
  if (!sources.length) alertes.push(`Agent ${a.nom} : sources non déclarées, rien ne le lie aux fichiers du projet`);
  return { erreurs, alertes };
}

// Tous les problèmes, de tous les agents, ensemble. bloquants : ce qui interdit appliquer sans empêcher de montrer le brouillon.
export function controlerAgents(racine, config, agents) {
  const erreurs = []; const alertes = []; const bloquants = []; const etats = {};
  for (const a of agents) {
    const r = controlerAgent(racine, config, a);
    erreurs.push(...r.erreurs); alertes.push(...r.alertes);
    const e = etatEssai(a); etats[a.nom] = e;
    if (e.etat === 'echoue') bloquants.push(`Agent ${a.nom} : essai déclaré échoué par l'IA (${e.resume}). Corriger l'agent, puis refaire l'essai`);
    else if (e.perime) alertes.push(`Agent ${a.nom} : essai périmé, l'agent a été modifié depuis l'essai déclaré ${DECLARATION[e.declare]}`);
    else if (e.etat === 'non_fait') alertes.push(`Agent ${a.nom} : essai non fait`);
  }
  return { erreurs, alertes, bloquants, etats };
}

export function exiger(liste, debut) {
  if (liste.length) throw new Erreur(`${debut}\n${liste.map((l) => `- ${l}`).join('\n')}`);
}

// --- Essai ---

export function essai(racine, config, nom, { etat, resume }) {
  if (!NOM.test(nom ?? '')) throw new Erreur('Nom invalide : minuscules, chiffres et tirets, ex. relecteur-migrations');
  if (!['reussi', 'echoue'].includes(etat)) throw new Erreur('--etat doit valoir reussi ou echoue');
  const texte = typeof resume === 'string' ? resume.replace(/[\p{Cc}\s]+/gu, ' ').trim() : '';
  if (!texte) throw new Erreur('--resume manquant : une ligne sur ce que l\'essai a montré');
  if (texte.length > RESUME_MAX) throw new Erreur(`--resume trop long (${texte.length} caractères, ${RESUME_MAX} au maximum) : une ligne suffit`);
  const rel = `${AGENTS}/${nom}.json`;
  if (!fs.existsSync(cible(racine, rel))) throw new Erreur(`${rel} n'existe pas`);
  const a = chargerAgent(racine, `${nom}.json`);
  exiger(controlerAgents(racine, config, [a]).erreurs, 'Essai non enregistré : la définition de l\'agent a des problèmes.');
  ecrire(cible(racine, rel), joli({ ...a, essai: { etat, resume: texte, empreinte: empreinte(a) } }));
  return rel;
}

// --- Repères du projet, ajoutés aux instructions de chaque IA ---

const code = (t) => { const v = visible(t).replaceAll('\n', ' '); return v.includes('`') ? `\`\` ${v} \`\`` : `\`${v}\``; };

export function reperes(a, config) {
  const sources = liste(a.sources);
  const commandes = liste(a.commandes).filter((n) => Object.hasOwn(config.commandes ?? {}, n) && config.commandes[n].statut === 'valide');
  if (!sources.length && !commandes.length) return '';
  const l = ['## Repères du projet'];
  if (sources.length) l.push('', 'Sources :', ...sources.map((s) => `- ${code(s)}`));
  if (commandes.length) {
    l.push('', 'Commandes :');
    for (const n of commandes) { const v = config.commandes[n]; l.push(`- ${n} : ${code(v.commande)}${v.dossier && v.dossier !== '.' ? ` (depuis ${code(v.dossier)})` : ''}`); }
  }
  return l.join('\n');
}

// Instructions de l'agent suivies de ses repères : la même pour les trois IA.
export function instructionsCompletes(a, config) {
  const r = reperes(a, config);
  return r ? `${a.instructions.trim()}\n\n${r}` : a.instructions.trim();
}
