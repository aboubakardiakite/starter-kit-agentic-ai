// Agents sur mesure : lecture des définitions, liens avec le projet réel, essai et empreinte.
// Une définition peut venir d'un dépôt cloné : tailles bornées, aucun contenu de source lu, rien hors du projet.
import fs from 'node:fs';
import path from 'node:path';
import { Erreur } from './erreur.mjs';
import { cible, ecrire, joli, lireJson, sha } from './fichiers.mjs';
import { dossierRegenerable, nomSecret, relatif } from './garde/chemins.mjs';
import { visible } from './garde/affichage.mjs';

export const AGENTS = '.agentkit/agents';
export const ACCES = ['lecture', 'edition', 'complet'];
export const ETATS = ['reussi', 'echoue', 'non_fait'];
const NOM = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const CLES = ['nom', 'description', 'acces', 'instructions', 'sources', 'commandes', 'essai'];
const CLES_ESSAI = ['etat', 'resume', 'empreinte'];
const DEFINITION_MAX = 300_000; // octets
const INSTRUCTIONS_MAX = 100_000; // caractères
const SOURCES_MAX = 100;
const COMMANDES_MAX = 100;
const CHEMIN_MAX = 500;
const CHEMINS_CITES_MAX = 200;
const RESUME_MAX = 500;
const ENTREES_MAX = 50_000; // parcours du projet pour retrouver un chemin cité depuis un sous-dossier
const PROFONDEUR_MAX = 30;

const liste = (v) => (v === undefined ? [] : v);

// Un nom de commande s'affiche tel quel s'il est fait de lettres, chiffres et _ . : / @ - ; tout autre nom passe par code().
const NOM_SIMPLE = /^[\p{L}\p{N}_.:/@-]+$/u;
const NOM_AFFICHE_MAX = 200;
export const nomAffiche = (n) => (n.length <= NOM_AFFICHE_MAX && NOM_SIMPLE.test(n) ? n : code(n.length > NOM_AFFICHE_MAX ? `${n.slice(0, NOM_AFFICHE_MAX)}…` : n));

// Texte de projet en code Markdown, sur une ligne : le délimiteur est plus long que toute suite d'accents graves du texte.
export function code(texte) {
  const v = visible(String(texte)).replace(/[\n\t]+/g, ' ');
  let max = 0; let n = 0;
  for (const c of v) { n = c === '`' ? n + 1 : 0; if (n > max) max = n; }
  const d = '`'.repeat(max + 1);
  return v.startsWith('`') || v.endsWith('`') ? `${d} ${v} ${d}` : `${d}${v}${d}`;
}

export function chargerAgent(racine, f) {
  const rel = `${AGENTS}/${f}`;
  if (fs.statSync(cible(racine, rel)).size > DEFINITION_MAX) throw new Erreur(`Agent ${f} : définition trop longue (${DEFINITION_MAX} octets au maximum)`);
  const a = lireJson(racine, rel);
  const ko = (m) => { throw new Erreur(`Agent ${f} : ${m}`); };
  if (a === null || typeof a !== 'object' || Array.isArray(a)) ko('une définition est un objet JSON');
  const inconnues = Object.keys(a).filter((k) => !CLES.includes(k));
  if (inconnues.length) ko(`clé inconnue : ${inconnues.slice(0, 5).join(', ')} (clés admises : ${CLES.join(', ')})`);
  if (typeof a.nom !== 'string' || !NOM.test(a.nom)) ko('nom invalide (minuscules, chiffres et tirets)');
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
    if (Object.keys(e).some((k) => !CLES_ESSAI.includes(k)) || CLES_ESSAI.slice(1).some((k) => e[k] !== undefined && (typeof e[k] !== 'string' || e[k].length > (k === 'resume' ? RESUME_MAX : 100)))) ko(`essai : seuls etat, resume (${RESUME_MAX} caractères au plus) et empreinte (texte) sont admis`);
  }
  return a;
}

// Les définitions lisibles, et un message par définition qui ne l'est pas : une seule ne doit pas masquer les autres.
export function chargerTous(racine) {
  const d = cible(racine, AGENTS);
  if (!fs.existsSync(d)) return { agents: [], erreurs: [], casses: [] };
  const agents = []; const erreurs = []; const casses = [];
  let noms; try { noms = fs.readdirSync(d); } catch (e) { throw new Erreur(`${AGENTS} ${e.code === 'ENOTDIR' ? 'n\'est pas un dossier' : 'est illisible, vérifier ses droits'}`); }
  for (const f of noms.filter((x) => x.endsWith('.json')).sort()) {
    try { agents.push(chargerAgent(racine, f)); } catch (e) {
      erreurs.push(e instanceof Erreur ? (e.message.startsWith('Agent ') ? e.message : `Agent ${f} : ${e.message}`) : `Agent ${f} : illisible (${e.code ?? 'erreur'})`);
      casses.push(f.slice(0, -5));
    }
  }
  return { agents, erreurs, casses };
}

export function chargerAgents(racine) {
  const { agents, erreurs } = chargerTous(racine);
  if (erreurs.length) throw new Erreur(erreurs[0]);
  return agents;
}

// --- Empreinte et état de l'essai ---

const canonique = (v) => (Array.isArray(v) ? v.map(canonique) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonique(v[k])])) : v);
// SHA-256 de ce que l'agent reçoit : sa définition sans `essai`, plus le texte et le dossier de chaque commande citée.
// Indépendante de l'ordre des clés et de la mise en forme.
export function empreinte(agent, config) {
  const { essai: _essai, ...definition } = agent;
  const commandes = liste(agent.commandes).map((n) => {
    const c = Object.hasOwn(config?.commandes ?? {}, n) ? config.commandes[n] : null;
    return [n, c ? { commande: c.commande, dossier: c.dossier } : null];
  });
  return sha(JSON.stringify(canonique({ definition, commandes })));
}

// Un essai ne vaut que pour ce que l'agent reçoit : une empreinte différente le ramène à non_fait, même après un échec.
// Sans empreinte, un échec bloque quand même ; une réussite ne prouve rien.
export function etatEssai(agent, config) {
  const e = agent.essai;
  if (!e || e.etat === 'non_fait') return { etat: 'non_fait' };
  if (e.empreinte === undefined) return e.etat === 'echoue' ? { etat: 'echoue', resume: e.resume ?? '' } : { etat: 'non_fait', sansEmpreinte: true, declare: e.etat };
  if (e.empreinte !== empreinte(agent, config)) return { etat: 'non_fait', perime: true, declare: e.etat };
  return { etat: e.etat, resume: e.resume ?? '' };
}

const DECLARATION = { reussi: 'réussi', echoue: 'échoué' };
// Une déclaration de l'IA, jamais une preuve.
export function lignesEssais(etats) {
  return Object.entries(etats).map(([nom, e]) => {
    if (e.perime) return `${nom} : Essai périmé, l'agent a changé depuis l'essai déclaré ${DECLARATION[e.declare]} : à refaire`;
    if (e.sansEmpreinte) return `${nom} : Essai déclaré ${DECLARATION[e.declare]} sans empreinte : à refaire`;
    if (e.etat === 'non_fait') return `${nom} : Essai non fait`;
    return `${nom} : Essai déclaré ${DECLARATION[e.etat]} par l'IA : ${e.resume}`;
  });
}

// L'existence d'un chemin du projet : true, false (absent, nom impossible), ou null si le système n'a pas pu répondre (droits, boucle de liens…).
function presence(abs) {
  if (abs.includes('\0')) return false;
  try { return fs.lstatSync(abs, { throwIfNoEntry: false }) !== undefined; } catch (e) { return ['ENAMETOOLONG', 'ENOENT', 'ENOTDIR'].includes(e.code) ? false : null; }
}

// --- Sources : fichiers ou dossiers ordinaires du projet ---

const estGlob = (t) => t.includes('*');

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
  const inconnu = (e) => (['ENAMETOOLONG', 'ENOENT', 'ENOTDIR'].includes(e.code) ? 'n\'existe pas' : { incertain: `n'a pas pu être vérifié (${e.code ?? 'erreur'})` });
  try { reel = fs.realpathSync(abs); } catch (e) { return inconnu(e); }
  let fin;
  try { fin = relatif(fs.realpathSync(racine), reel); } catch (e) { return inconnu(e); }
  if (fin === null) return 'est hors du projet (lien symbolique)';
  if (interne(fin) || secret(fin)) return 'mène à un fichier de secrets ou interne, qu\'un agent ne doit pas lire';
  let etat;
  try { etat = fs.statSync(reel, { throwIfNoEntry: false }); } catch (e) { return inconnu(e); }
  if (!etat || !(etat.isFile() || etat.isDirectory())) return 'n\'est ni un fichier ni un dossier ordinaire';
  return null;
}

// --- Chemins cités entre accents graves dans les instructions ---

const nfc = (s) => s.normalize('NFC');
// Extension : 1 à 8 lettres ou chiffres, dont au moins une lettre.
function avecExtension(s) {
  const i = s.lastIndexOf('.'); if (i <= 0) return false;
  const e = s.slice(i + 1);
  return e.length >= 1 && e.length <= 8 && /^[A-Za-z0-9]+$/.test(e) && /[A-Za-z]/.test(e);
}
// `src/a.js:12`, `:12-20`, `:12:5`, `#L12`, `#L12-L20`.
function sansLigne(texte) {
  let t = texte;
  const h = t.lastIndexOf('#');
  if (h > 0 && /^L\d+(-L?\d+)?$/.test(t.slice(h + 1))) t = t.slice(0, h);
  for (;;) {
    const i = t.lastIndexOf(':');
    if (i <= 0 || !/^\d+(-\d+)?$/.test(t.slice(i + 1))) break;
    t = t.slice(0, i);
  }
  return t;
}
// `src/a.py::test_x`, `app/main.py:app`, `docs/a.md#titre` : seule la partie avant ::, : ou # compte quand le fichier a une extension.
function avantReference(t) {
  const i = t.search(/[:#]/);
  if (i <= 0) return t;
  const tete = t.slice(0, i);
  return avecExtension(tete.slice(tete.lastIndexOf('/') + 1)) ? tete : t;
}
const JOKERS = new Set(['*', '<', '{', '[', '…', '$']);

// Le chemin que désigne un passage entre accents graves, ou null si ce n'en est pas un : { complet, fixe } (fixe : dossier avant le premier joker).
function candidat(racine, span) {
  if (!span || span.length > CHEMIN_MAX || /\s/.test(span) || span.includes('://') || /[()\\|]/.test(span)) return null;
  if (/^([@/~]|[A-Za-z]:)/.test(span)) return null;
  const t = nfc(avantReference(sansLigne(span)));
  if (!t.includes('/')) return null;
  const segments = t.split('/').filter((s) => s && s !== '.');
  if (!segments.length || segments.includes('..')) return null; // hors du projet : pas contrôlé ici
  if (dossierRegenerable(segments.join('/'))) return null; // régénérable : peut ne pas exister
  const [premier] = segments;
  const existe = !JOKERS.has(premier[0]) && presence(path.join(racine, premier)) !== false;
  if (!existe && !avecExtension(segments.at(-1))) return null;
  let i = 0; while (i < t.length && !JOKERS.has(t[i])) i += 1;
  const fixe = i === t.length ? t : t.slice(0, i).slice(0, t.slice(0, i).lastIndexOf('/') + 1);
  return { complet: t, fixe: fixe.split('/').filter((s) => s && s !== '.').join('/') };
}

// Passages entre accents graves : les suites de même longueur s'apparient, un accent isolé ne désactive donc pas le contrôle.
function passages(texte) {
  const sortie = []; const ouverts = new Map(); let i = 0;
  while (i < texte.length) {
    if (texte[i] !== '`') { i += 1; continue; }
    let f = i; while (texte[f] === '`') f += 1;
    const n = f - i;
    if (ouverts.has(n)) { sortie.push(texte.slice(ouverts.get(n), i)); ouverts.delete(n); } else ouverts.set(n, f);
    i = f;
  }
  return sortie;
}

// Tous les chemins du projet par suites de segments, pour retrouver `com/acme/X.java` cité depuis la racine d'un module. Noms seuls, aucun contenu.
function indexer(racine) {
  const suffixes = new Set(); let complet = true; let n = 0;
  const pile = [''];
  while (pile.length && n <= ENTREES_MAX) {
    const rel = pile.pop();
    let entrees;
    try { entrees = fs.readdirSync(path.join(racine, rel), { withFileTypes: true }); } catch { complet = false; continue; } // un dossier illisible n'arrête pas le reste
    for (const e of entrees) {
      if (++n > ENTREES_MAX) { complet = false; break; }
      if (e.name === '.git') continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      const segments = nfc(r).split('/');
      for (let k = 0; k < segments.length; k += 1) suffixes.add(segments.slice(k).join('/'));
      if (!e.isDirectory()) continue;
      if (segments.length >= PROFONDEUR_MAX) { complet = false; continue; }
      if (!dossierRegenerable(r)) pile.push(r);
    }
  }
  return { suffixes, complet };
}

// --- Contrôles ---

function controlerAgent(racine, config, a, contexte) {
  const erreurs = []; const alertes = [];
  const ko = (m) => erreurs.push(`Agent ${a.nom} : ${m}`);
  // Un agent de la version 1 n'a pas de clé `sources` et n'a jamais été contrôlé : un chemin disparu ne doit pas bloquer la mise à jour.
  const absent = (m) => (a.sources === undefined ? alertes.push(`Agent ${a.nom} : ${m}`) : ko(m));
  const sources = liste(a.sources); const commandes = liste(a.commandes);
  if (sources.length > SOURCES_MAX) ko(`trop de sources (${sources.length}, ${SOURCES_MAX} au maximum)`);
  else {
    for (const s of sources) {
      if (estGlob(s) && !/\p{Cc}/u.test(s)) { ko(`source \`${s}\` est un motif, pas une source : citer le fichier ou le dossier`); continue; }
      const p = probleme(racine, config, s);
      if (p?.incertain) alertes.push(`Agent ${a.nom} : source \`${s}\` ${p.incertain}`);
      else if (p) ko(`source \`${s}\` ${p}`);
    }
  }
  if (commandes.length > COMMANDES_MAX) ko(`trop de commandes (${commandes.length}, ${COMMANDES_MAX} au maximum)`);
  else {
    for (const nom of commandes) {
      const c = Object.hasOwn(config.commandes ?? {}, nom) ? config.commandes[nom] : null;
      if (!c) ko(`commande \`${nom}\` absente de la configuration`);
      else if (c.statut !== 'valide') ko(`commande \`${nom}\` pas validée dans la configuration (statut : ${c.statut})`);
      else if (typeof c.commande !== 'string' || !c.commande.trim()) ko(`commande \`${nom}\` sans texte de commande dans la configuration`);
    }
    if (commandes.length && a.acces !== 'complet') alertes.push(`Agent ${a.nom} : des commandes sont déclarées, mais l'accès ${a.acces} ne permet pas de les lancer : passer l'accès à complet, ou retirer les commandes`);
  }
  if (a.instructions.length > INSTRUCTIONS_MAX) ko(`instructions trop longues (${INSTRUCTIONS_MAX} caractères au maximum)`);
  else {
    const vus = new Map();
    for (const span of passages(a.instructions)) { const c = candidat(racine, span); if (c) vus.set(span, c); if (vus.size > CHEMINS_CITES_MAX) break; }
    if (vus.size > CHEMINS_CITES_MAX) ko(`trop de chemins entre accents graves dans les instructions (${CHEMINS_CITES_MAX} au maximum)`);
    else {
      for (const [span, c] of vus) {
        // Un chemin se retrouve depuis la racine, ou par la fin de son chemin ailleurs dans le projet. Un motif ne demande que son dossier fixe.
        const cherche = c.fixe;
        if (!cherche) continue;
        const sur = presence(path.join(racine, cherche));
        if (sur === true) continue;
        if (sur === null) { alertes.push(`Agent ${a.nom} : instructions : \`${span}\` n'a pas pu être vérifié`); continue; }
        contexte.index ??= indexer(racine);
        if (contexte.index.suffixes.has(cherche)) continue;
        if (!contexte.index.complet) alertes.push(`Agent ${a.nom} : instructions : \`${span}\` introuvable, mais le projet n'a pas été parcouru en entier`);
        else absent(`instructions : \`${span}\` n'existe pas dans le projet. S'il doit être créé, ou si ce n'est pas un chemin, l'écrire sans accents graves.`);
      }
    }
  }
  if (!sources.length) alertes.push(`Agent ${a.nom} : sources non déclarées, rien ne le lie aux fichiers du projet`);
  return { erreurs, alertes };
}

// Tous les problèmes, de tous les agents, ensemble. bloquants : ce qui interdit appliquer sans empêcher de montrer le brouillon.
// alertesEssai : celles que le brouillon dit déjà par l'état de l'essai.
export function controlerAgents(racine, config, agents, chargement = []) {
  const erreurs = [...chargement]; const alertes = []; const alertesEssai = []; const bloquants = []; const etats = {};
  const contexte = {};
  for (const a of agents) {
    const r = controlerAgent(racine, config, a, contexte);
    erreurs.push(...r.erreurs); alertes.push(...r.alertes);
    const e = etatEssai(a, config); etats[a.nom] = e;
    let m = null;
    if (e.etat === 'echoue') bloquants.push(`Agent ${a.nom} : essai déclaré échoué par l'IA (${e.resume}). Corriger l'agent, puis refaire l'essai`);
    else if (e.perime) m = `Agent ${a.nom} : essai périmé, l'agent a été modifié depuis l'essai déclaré ${DECLARATION[e.declare]}`;
    else if (e.sansEmpreinte) m = `Agent ${a.nom} : essai déclaré ${DECLARATION[e.declare]} sans empreinte, il ne prouve rien sur la définition actuelle`;
    else if (e.etat === 'non_fait') m = `Agent ${a.nom} : essai non fait`;
    if (m) { alertes.push(m); alertesEssai.push(m); }
  }
  return { erreurs, alertes, alertesEssai, bloquants, etats, liste: agents };
}

export function exiger(liste, debut) {
  if (liste.length) throw new Erreur(`${debut}\n${liste.map((l) => `- ${l.replaceAll('\n', '<U+000A>')}`).join('\n')}`);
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
  ecrire(cible(racine, rel), joli({ ...a, essai: { etat, resume: texte, empreinte: empreinte(a, config) } }));
  return rel;
}

// --- Repères du projet, ajoutés aux instructions de chaque IA ---

export function reperes(a, config) {
  const sources = liste(a.sources);
  const commandes = liste(a.commandes).filter((n) => Object.hasOwn(config.commandes ?? {}, n) && config.commandes[n].statut === 'valide' && typeof config.commandes[n].commande === 'string');
  if (!sources.length && !commandes.length) return '';
  const l = ['## Repères du projet'];
  if (sources.length) l.push('', 'Sources :', ...sources.map((s) => `- ${code(s)}`));
  if (commandes.length) {
    l.push('', 'Commandes :');
    for (const n of commandes) { const v = config.commandes[n]; l.push(`- ${nomAffiche(n)} : ${code(v.commande)}${v.dossier && v.dossier !== '.' ? ` (depuis ${code(v.dossier)})` : ''}`); }
  }
  return l.join('\n');
}

// Instructions de l'agent suivies de ses repères : la même pour les trois IA.
export function instructionsCompletes(a, config) {
  const r = reperes(a, config);
  return r ? `${a.instructions.trim()}\n\n${r}` : a.instructions.trim();
}
