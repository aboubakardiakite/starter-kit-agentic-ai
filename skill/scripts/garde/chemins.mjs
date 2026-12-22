// Où mène un chemin écrit dans une commande, et ce qu'il désigne. Seuls les noms et les liens comptent : aucun fichier n'est ouvert, sauf les .gitignore.
import { isUtf8 } from 'node:buffer';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ETOILE, lettre, suit } from './motifs.mjs';

const WINDOWS = process.platform === 'win32';
const CHEMIN_MAX = 4096; // un chemin plus long n'est ouvert par aucun système : ses liens ne sont pas suivis
const LIENS_MAX = 64; // au-delà, le système refuse lui-même d'ouvrir le fichier
const ABSOLU_WINDOWS = /^[A-Za-z]:[\\/]/;
const REGENERABLES = new Set(['node_modules', 'dist', 'build', 'out', 'target', 'coverage', '.next', '__pycache__']);

// --- Secrets et fichiers protégés, d'après le nom ---

const NOM_SECRET = /^(\.env.*|.+\.(pem|key|p12|pfx|jks)|(?!debug\.).+\.keystore|id_(rsa|dsa|ecdsa|ed25519)|serviceAccount.*\.json)$/i;
const NOM_MODELE = /^\.env.*(example|sample|template|dist)$/i;
const CHEMIN_SECRET = /(^|\/)(\.aws\/credentials|\.config\/gcloud(\/.*)?|AppData\/Roaming\/gcloud(\/.*)?|proc\/[^/]+\/environ|\.m2\/settings(-security)?\.xml|\.gradle\/gradle\.properties)$/i;

// Identifiants personnels, hors de tout projet. « .npmrc » n'en est un que dans un dossier personnel : celui d'un projet est un réglage ordinaire.
const PERSONNEL = /(^|\/)(\.netrc|\.git-credentials|\.pgpass|\.pypirc|\.kube\/config|\.docker\/config\.json|\.config\/gh\/hosts\.yml)$/i;
const MAISON = /^([a-z]:)?\/(root|(home|users)\/[^/]+)$/i;

const barres = (c) => { const b = c.replace(/\\/g, '/'); let fin = b.length; while (fin > 1 && b[fin - 1] === '/') fin -= 1; return b.slice(0, fin); };

const estMaison = (dossier) => MAISON.test(dossier) || dossier === barres(os.homedir());
const personnel = (c) => PERSONNEL.test(c) || (/\/\.npmrc$/i.test(c) && estMaison(c.slice(0, -'/.npmrc'.length)));
// Le même, pour un mot tel qu'il est écrit : ~/.npmrc, $HOME/.kube/config.
export const citePersonnel = (mot) => personnel(barres(resoudre(mot, null) ?? mot));

export function nomSecret(chemin) {
  const c = barres(chemin); const nom = c.slice(c.lastIndexOf('/') + 1);
  return (NOM_SECRET.test(nom) && !NOM_MODELE.test(nom)) || CHEMIN_SECRET.test(c) || personnel(c);
}

// Dossier qui contient des clés, à ne pas lire ni copier en entier. « .aws » ou « .kube » d'un projet ne porte souvent que des définitions de tâches.
export function dossierSecret(chemin) {
  const [, parent, nom] = /^(.*)\/\.(aws|ssh|kube)(?:\/\*+)?$/i.exec(barres(chemin)) ?? [];
  return nom !== undefined && (nom.toLowerCase() === 'ssh' || estMaison(parent));
}

export const nomModele = (chemin) => NOM_MODELE.test(barres(chemin).split('/').at(-1));

const PROTEGES = ['.agentkit/politique.json', '.agentkit/garde', '.claude/settings.json', '.claude/settings.local.json', '.codex/hooks.json', '.github/hooks', '.github/copilot/settings.json', '.github/copilot/settings.local.json'];
const CODEX = /(^|\/)\.codex(\/(config\.toml|hooks\.json))?$/; // Codex lit ceux de chaque dossier, jusqu'à celui de la session
const contient = (dossier, chemin) => chemin === dossier || chemin.startsWith(`${dossier}/`);

// rel : chemin relatif à la racine. parents : vrai si toucher un dossier touche aussi son contenu (suppression, déplacement).
export function estProtege(rel, parents) {
  const r = rel.toLowerCase();
  return CODEX.test(r) || PROTEGES.some((p) => contient(p, r) || (parents && contient(r, p)));
}

// --- Résolution ---

const VARIABLES = [
  [/^(\$HOME\b|\$\{HOME\}|%USERPROFILE%|\$env:USERPROFILE\b|\$env:HOME\b)/i, () => os.homedir()],
  [/^(\$PWD\b|\$\{PWD\}|\$\(pwd\)|`pwd`|%CD%)/i, () => '.'],
  [/^(\$TMPDIR\b|\$\{TMPDIR\}|%TE?MP%|\$env:TE?MP\b)/i, () => os.tmpdir()],
];
const INCONNU = /\$[\w{(@*#?!-]|`|%\w+%/;

// Chemin absolu, ou null s'il dépend d'une valeur inconnue. dossier : dossier courant, null s'il est inconnu.
// litteral : chemin donné par un outil, sans shell pour développer « ~ » ou « $nom ».
export function resoudre(texte, dossier, litteral = false) {
  if (litteral) return path.resolve(dossier ?? '/', texte);
  let t = texte.replace(/^~(?=$|[\\/])/, () => os.homedir()).replace(/^~([\w.-]+)(?=$|\/)/, (_, nom) => path.join(path.dirname(os.homedir()), nom));
  for (const [motif, valeur] of VARIABLES) t = t.replace(motif, valeur);
  if (INCONNU.test(t)) return null;
  if (!WINDOWS && ABSOLU_WINDOWS.test(t)) return path.posix.normalize(barres(t)); // chemin d'une autre machine
  if (WINDOWS) t = t.replace(/^\/([a-z])(?=\/|$)/i, '$1:/'); // Git Bash
  if (dossier === null && !path.isAbsolute(t)) return null;
  return path.resolve(dossier ?? '/', t);
}

const etranger = (abs) => !WINDOWS && ABSOLU_WINDOWS.test(abs);

const etat = (abs) => { try { return fs.lstatSync(abs, { throwIfNoEntry: false }); } catch { return undefined; } };

export const existe = (abs) => etat(abs) !== undefined;

// Suit les liens symboliques, même quand la cible n'existe pas encore. connus : réponses déjà calculées pour la même décision.
export function reel(abs, connus = new Map(), liens = 0) {
  if (etranger(abs) || abs.length > CHEMIN_MAX) return abs;
  if (connus.has(abs)) return connus.get(abs);
  const parent = path.dirname(abs); const entree = etat(abs);
  let resultat;
  if (entree?.isSymbolicLink() && liens < LIENS_MAX) try { resultat = reel(path.resolve(reel(parent, connus, liens), fs.readlinkSync(abs)), connus, liens + 1); } catch { /* lien illisible */ }
  if (entree && !resultat) try { resultat = fs.realpathSync(abs); } catch { /* disparu ou boucle */ }
  resultat ??= parent === abs ? abs : path.join(reel(parent, connus, liens), path.basename(abs));
  connus.set(abs, resultat);
  return resultat;
}

// Emplacement réel de l'entrée elle-même : supprimer un lien ne supprime pas sa cible.
export const entreeReelle = (abs, connus) => (etranger(abs) || path.dirname(abs) === abs ? abs : path.join(reel(path.dirname(abs), connus), path.basename(abs)));

// Chemin relatif avec des « / », ou null s'il sort de la racine.
export function relatif(racine, abs) {
  if (etranger(abs)) return null;
  const r = path.relative(racine, abs);
  return r === '..' || r.startsWith(`..${path.sep}`) || path.isAbsolute(r) ? null : r.split(path.sep).join('/');
}

// --- Conteneur ou autre machine ---
// Ses chemins suivent les règles POSIX, quelle que soit la plateforme d'ici : sous Windows, « /root » n'y est pas « C:\root ».
// Hors Windows, ce sont les règles d'ici. windows et maison (dossier personnel d'ici) : à remplacer pour les tests.

const MAISONS = /^\/(root|(home|Users)(\/[^/]+)?)$/;
const versPosix = (c) => barres(c).replace(/^[A-Za-z]:/, '') || '/'; // dossier d'ici, écrit sous Windows

// Chemin absolu là-bas, ou null s'il dépend d'une valeur inconnue. dossier : dossier courant, d'ici (Windows compris), null s'il est inconnu.
// « ~ » y vaut le dossier personnel d'ici : seuls la racine et le dossier personnel y comptent, et les deux sont reconnus.
export function resoudreDistant(texte, dossier, { windows = WINDOWS, maison = os.homedir() } = {}) {
  if (!windows) return resoudre(texte, dossier);
  const t = texte.replace(/^(~|\$HOME|\$\{HOME\})(?=$|\/)/, () => versPosix(maison)).replace(/^~([\w.-]+)(?=$|\/)/, '/home/$1').replace(/^(\$PWD|\$\{PWD\}|\$\(pwd\)|`pwd`)(?=$|\/)/, '.');
  if (INCONNU.test(t) || t.startsWith('~')) return null;
  if (dossier === null && !t.startsWith('/')) return null;
  return path.posix.resolve(versPosix(dossier ?? '/'), t);
}

// Racine, dossier personnel (celui d'ici ou un nom habituel), ou un dossier qui les contient. abs : rendu par resoudreDistant.
export function estRacineOuMaisonDistante(abs, { windows = WINDOWS, maison = os.homedir() } = {}) {
  if (!windows) return relatif(abs, maison) !== null || MAISONS.test(abs);
  const r = path.posix.relative(abs, versPosix(maison));
  return !(r === '..' || r.startsWith('../')) || MAISONS.test(abs);
}

// Strictement dans un dossier temporaire du système. Si le projet y est aussi, ses voisins peuvent être d'autres projets : non.
export function estTemporaire(racine, abs) {
  const dossiers = [os.tmpdir(), ...(WINDOWS ? [] : ['/tmp', '/var/tmp'])].map((d) => reel(d));
  return dossiers.some((d) => relatif(d, racine) === null && relatif(d, abs));
}

export const tropGros = (abs, max) => (etat(abs)?.size ?? 0) > max;

// Texte d'un fichier ordinaire et de taille bornée, sinon null. Un lien n'est pas suivi : il peut mener hors du projet, ou à un fichier sans fin.
export function lireOrdinaire(fichier, max) {
  try {
    const etat = fs.lstatSync(fichier);
    if (!etat.isFile() || etat.size > max) return null;
    const octets = fs.readFileSync(fichier);
    return isUtf8(octets) ? octets.toString('utf8') : null;
  } catch { return null; }
}

// Racine du dépôt : premier dossier qui contient .git en remontant, null hors dépôt. Git n'est jamais lancé.
export function racineDepot(dossier) {
  for (let d = dossier; ; d = path.dirname(d)) {
    if (existe(path.join(d, '.git'))) return d;
    if (path.dirname(d) === d) return null;
  }
}

// Dossiers de la racine du dépôt jusqu'au projet (chemin réel), pour les réglages qu'une IA lit à chaque niveau. Le projet seul hors dépôt.
export function dossiersDuDepot(racine) {
  const haut = racineDepot(racine) ?? racine; const dossiers = [racine];
  while (dossiers[0] !== haut) dossiers.unshift(path.dirname(dossiers[0]));
  return dossiers;
}

// Dossier régénérable (dist, node_modules…) qui contient rel, ou null.
export function dossierRegenerable(rel) {
  const segments = rel.split('/');
  const i = segments.findIndex((s) => REGENERABLES.has(s));
  return i < 0 ? null : segments.slice(0, i + 1).join('/');
}

// --- .gitignore, lu sans lancer Git ---
// Seules quelques formes sont reconnues : dist, dist/, /dist, **/dist, packages/a/dist. Tout le reste compte du côté prudent, « non ignoré ».

const GITIGNORE_MAX = 256 * 1024; // pour tous les fichiers lus ensemble

// Segments d'un motif sans joker ni caractère particulier, ou null.
function segmentsSimples(motif) {
  const segments = motif.replace(/\/$/, '').split('/');
  return segments.every((s) => /^[\w.@-]+$/.test(s)) ? segments : null;
}

// visee : segments du dossier visé depuis celui du fichier ; tous : ses segments depuis la racine du dépôt, en minuscules.
// true : une ligne simple le nomme, lui ou un parent ; null : une négation pourrait le reprendre.
function lireGitignore(texte, visee, tous) {
  const chemin = `/${visee.join('/')}/`; let ignore = false;
  for (const brut of texte.split('\n')) {
    let fin = brut.endsWith('\r') ? brut.length - 1 : brut.length;
    while (brut[fin - 1] === ' ') fin -= 1;
    const nie = brut[0] === '!'; const debut = nie ? 1 : 0; const profond = !nie && brut.startsWith('**/');
    const motif = brut.slice(profond ? 3 : debut + (brut[debut] === '/' ? 1 : 0), fin);
    const segments = segmentsSimples(motif);
    if (nie && (!segments || segments.some((s) => tous.has(s.toLowerCase())))) return null;
    if (nie || !segments) continue;
    const ancre = !profond && (brut[0] === '/' || segments.length > 1); const nomme = `/${segments.join('/')}/`;
    ignore ||= ancre ? chemin.startsWith(nomme) : chemin.includes(nomme);
  }
  return ignore;
}

// Dossier ignoré par les .gitignore du dépôt, de sa racine jusqu'au dossier visé. racine : chemin réel du projet.
// Limite acceptée : un dossier ignoré où des fichiers ont été ajoutés de force à Git compte comme ignoré.
export function estIgnore(racine, dossier) {
  const depot = racineDepot(racine);
  if (depot === null) return false;
  const segments = path.relative(depot, path.join(racine, dossier)).split(path.sep); const tous = new Set(segments.map((s) => s.toLowerCase()));
  let ignore = false; let reste = GITIGNORE_MAX;
  for (let i = 0; i <= segments.length; i += 1) {
    const dir = path.join(depot, ...segments.slice(0, i));
    if (i > 0 && existe(dir) && (!etat(dir)?.isDirectory() || existe(path.join(dir, '.git')))) return false; // lien, ou sous-module avec ses propres règles
    const fichier = path.join(dir, '.gitignore');
    if (i === segments.length || !existe(fichier)) continue;
    const texte = lireOrdinaire(fichier, reste);
    const dit = texte === null || /[\0\uFEFF]/.test(texte) ? null : lireGitignore(texte, segments.slice(i), tous);
    if (dit === null) return false;
    ignore ||= dit; reste -= texte.length;
  }
  return ignore;
}

// --- Motifs du shell ---

export const estMotif = (mot) => /[*?[]/.test(mot);

// Une classe comme [a-z] vaut n'importe quel caractère : la comprendre ne ferait que retirer des questions.
const lireMotif = (segment) => segment.match(/\[[^][^\]]*\]|[^]/g).map((m) => (m === '*' ? ETOILE : m === '?' || m.length > 1 ? { passe: () => true } : lettre(m)));

// Un motif qui vise des fichiers cachés est comparé à des noms de secrets, présents ou non.
export function motifSecret(mot) {
  const nom = mot.split(/[\\/]/).at(-1);
  if (!nom.startsWith('.') || !estMotif(nom) || NOM_MODELE.test(nom)) return false;
  return nom.length > 255 || ['.env', '.env.local'].some((s) => suit(lireMotif(nom), s));
}

// Filtre de recherche (Grep) : contrairement au shell, « * » y couvre aussi les fichiers cachés.
const NOMS_SECRETS = ['.env', '.env.local', '.env.production', 'id_rsa', 'id_ed25519'];
export const filtreTotal = (filtre) => /^[*\\/]+$/.test(filtre); // équivaut à l'absence de filtre
export function filtreSecret(filtre) {
  const nom = filtre.split(/[\\/]/).at(-1);
  if (!estMotif(nom) || filtreTotal(nom)) return false;
  return nom.length > 255 || NOMS_SECRETS.some((s) => suit(lireMotif(nom), s));
}

// Fichiers existants désignés par un motif absolu, ou relatif à depart. budget.lectures limite le nombre de dossiers lus ; à zéro, le résultat est partiel.
export function developper(motif, budget, depart = null) {
  const dernier = motif.split(/[\\/]/).at(-1);
  const extension = /^[^.].*\.(\w+)$/.exec(dernier)?.[1];
  if (extension && !/^(pem|key|p12|pfx|jks|keystore|json|xml|properties|ya?ml|conf|toml)$/i.test(extension)) return []; // src/*.ts : aucun secret possible
  const { root } = depart === null ? path.parse(motif) : { root: '' };
  let trouves = [depart ?? root];
  for (const segment of motif.slice(root.length).split(/[\\/]/).filter(Boolean)) {
    if (!estMotif(segment)) { trouves = trouves.map((d) => path.join(d, segment)); continue; }
    const jetons = segment.length <= 255 ? lireMotif(segment) : [ETOILE];
    const suivants = [];
    for (const d of trouves) {
      if (budget.lectures <= 0) break;
      let noms = []; try { noms = fs.readdirSync(d); } catch { /* absent ou illisible */ }
      budget.lectures -= 1 + noms.length * segment.length / 1000;
      for (const n of noms) if ((n[0] !== '.' || segment[0] === '.') && suit(jetons, n)) suivants.push(path.join(d, n));
    }
    trouves = suivants;
  }
  return trouves;
}
