// Où mène un chemin écrit dans une commande, et ce qu'il désigne. Les fichiers ne sont jamais ouverts : seuls leurs noms et leurs liens comptent.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WINDOWS = process.platform === 'win32';
const LIENS_MAX = 20;
const ABSOLU_WINDOWS = /^[A-Za-z]:[\\/]/;
const REGENERABLES = new Set(['node_modules', 'dist', 'build', 'out', 'target', 'coverage', '.next', '__pycache__']);

// --- Secrets et fichiers protégés, d'après le nom ---

const NOM_SECRET = /^(\.env.*|.+\.(pem|key)|id_(rsa|dsa|ecdsa|ed25519)|serviceAccount.*\.json)$/i;
const NOM_MODELE = /^\.env.*(example|sample|template|dist)$/i;
const CHEMIN_SECRET = /(^|\/)(\.aws\/credentials|\.config\/gcloud(\/.*)?|AppData\/Roaming\/gcloud(\/.*)?|proc\/[^/]+\/environ)$/i;

const barres = (c) => c.replace(/\\/g, '/').replace(/(.)\/+$/, '$1');

export function nomSecret(chemin) {
  const c = barres(chemin); const nom = c.slice(c.lastIndexOf('/') + 1);
  return (NOM_SECRET.test(nom) && !NOM_MODELE.test(nom)) || CHEMIN_SECRET.test(c);
}

export const nomModele = (chemin) => NOM_MODELE.test(barres(chemin).split('/').at(-1));

const PROTEGES = ['.agentkit/politique.json', '.agentkit/garde', '.claude/settings.json', '.claude/settings.local.json', '.codex/hooks.json', '.codex/config.toml', '.github/hooks', '.github/copilot/settings.json', '.github/copilot/settings.local.json'];
const contient = (dossier, chemin) => chemin === dossier || chemin.startsWith(`${dossier}/`);

// rel : chemin relatif à la racine. parents : vrai si toucher un dossier touche aussi son contenu (suppression, déplacement).
export function estProtege(rel, parents) {
  const r = rel.toLowerCase();
  return PROTEGES.some((p) => contient(p, r) || (parents && contient(r, p)));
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
  if (etranger(abs)) return abs;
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

// Racine, dossier personnel (celui-ci ou un nom habituel ailleurs), ou un dossier qui les contient.
export const estRacineOuMaison = (abs) => relatif(abs, os.homedir()) !== null || /^\/(root|(home|Users)(\/[^/]+)?)$/.test(abs);

// Strictement dans un dossier temporaire du système. Si le projet y est aussi, ses voisins peuvent être d'autres projets : non.
export function estTemporaire(racine, abs) {
  const dossiers = [os.tmpdir(), ...(WINDOWS ? [] : ['/tmp', '/var/tmp'])].map((d) => reel(d));
  return dossiers.some((d) => relatif(d, racine) === null && relatif(d, abs));
}

// Dossier régénérable (dist, node_modules…) qui contient rel, ou null.
export function dossierRegenerable(rel) {
  const segments = rel.split('/');
  const i = segments.findIndex((s) => REGENERABLES.has(s));
  return i < 0 ? null : segments.slice(0, i + 1).join('/');
}
// --- .gitignore, lu sans lancer Git ---

const GITIGNORE_MAX = 256 * 1024;
const JOKER = /[*?[\\]/;

// Un joker (ou une barre oblique inverse) qui pourrait viser le dossier visé ou l'un de ses parents : dans le doute, oui.
function jokerPeutViser(motif, ancetres) {
  if (/[[\\]/.test(motif)) return true;
  const re = new RegExp(`^${motif.split(/(\*\*|\*|\?)/).map((m) => (m === '**' ? '.*' : m === '*' ? '[^/]*' : m === '?' ? '[^/]' : m.replace(/[.+^${}()|\\]/g, '\\$&'))).join('')}$`);
  return ancetres.some((a) => re.test(a) || re.test(a.split('/').at(-1)));
}

// Que dit ce .gitignore du dossier `cible` (écrit depuis le dossier du fichier) ? 'ignore' seulement si une ligne simple le nomme
// (dist, dist/, /dist, **/dist, a/b/dist) ; une négation ou un joker qui peut le viser rend la réponse 'incertain'.
export function lireGitignore(texte, cible) {
  const ancetres = cible.split('/').map((_, i, t) => t.slice(0, i + 1).join('/'));
  let ignore = false;
  for (const brut of texte.split(/\r?\n/)) {
    const ligne = brut.trimEnd();
    if (!ligne || ligne.startsWith('#')) continue;
    const nie = ligne.startsWith('!');
    const motif = (nie ? ligne.slice(1) : ligne).replace(/\/+$/, '');
    const profond = motif.startsWith('**/'); // à toute profondeur
    const litteral = motif.replace(/^\*\*\//, '').replace(/^\//, '');
    const joker = JOKER.test(litteral);
    const ancre = !profond && motif.includes('/');
    const vise = joker ? jokerPeutViser(litteral, ancetres) : ancre ? ancetres.includes(litteral) : ancetres.some((a) => a === litteral || a.endsWith(`/${litteral}`));
    if (!vise) continue;
    if (nie || joker) return 'incertain';
    ignore = true;
  }
  return ignore ? 'ignore' : 'non';
}

// Dossier ignoré par les .gitignore du dépôt, de sa racine jusqu'au dossier visé. Hors dépôt, ou au moindre doute (lien, fichier trop gros) : non.
export function estIgnore(racine, dossier) {
  try {
    let depot = fs.realpathSync(racine);
    while (!fs.existsSync(path.join(depot, '.git'))) { const haut = path.dirname(depot); if (haut === depot) return false; depot = haut; }
    const chemin = path.relative(depot, path.join(fs.realpathSync(racine), dossier)).split(path.sep);
    if (chemin[0] === '..') return false;
    let ignore = false;
    for (let i = 0; i < chemin.length; i++) {
      const dir = path.join(depot, ...chemin.slice(0, i));
      if (i > 0 && fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() === false) return false; // un lien mène ailleurs
      const f = path.join(dir, '.gitignore'); const etat = fs.lstatSync(f, { throwIfNoEntry: false });
      if (!etat) continue;
      if (!etat.isFile() || etat.size > GITIGNORE_MAX) return false;
      const dit = lireGitignore(fs.readFileSync(f, 'utf8'), chemin.slice(i).join('/'));
      if (dit === 'incertain') return false;
      ignore ||= dit === 'ignore';
    }
    return ignore;
  } catch { return false; }
}

// --- Motifs du shell ---

export const estMotif = (mot) => /[*?[]/.test(mot);

function expression(segment) {
  let re = '';
  for (let i = 0; i < segment.length; i += 1) {
    const c = segment[i]; const fin = c === '[' ? segment.indexOf(']', i + 2) : -1;
    if (c === '*') { if (!re.endsWith('.*')) re += '.*'; } else if (c === '?') re += '.';
    else if (fin > 0) { re += `[${segment.slice(i + 1, fin).replace(/^!/, '^').replace(/[\\\][]/g, '\\$&')}]`; i = fin; } else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  try { return new RegExp(`^${re}$`); } catch { return null; }
}

// Un motif qui vise des fichiers cachés est comparé à des noms de secrets, présents ou non.
export function motifSecret(mot) {
  const nom = mot.split(/[\\/]/).at(-1);
  if (!nom.startsWith('.') || !estMotif(nom) || nom.length > 255 || NOM_MODELE.test(nom)) return false;
  const re = expression(nom);
  return Boolean(re && nom.split('*').length <= 5 && ['.env', '.env.local'].some((s) => re.test(s)));
}

// Filtre de recherche (Grep) : contrairement au shell, « * » y couvre aussi les fichiers cachés.
const NOMS_SECRETS = ['.env', '.env.local', '.env.production', 'id_rsa', 'id_ed25519'];
export const filtreTotal = (filtre) => /^[*\\/]+$/.test(filtre); // équivaut à l'absence de filtre
export function filtreSecret(filtre) {
  const nom = filtre.split(/[\\/]/).at(-1);
  if (!estMotif(nom) || filtreTotal(nom)) return false;
  if (nom.length > 255 || nom.split('*').length > 5) return true; // trop coûteux à comparer : prudence
  const re = expression(nom);
  return !re || NOMS_SECRETS.some((s) => re.test(s));
}

// Fichiers existants désignés par un motif absolu, ou relatif à depart. budget.lectures limite le nombre de dossiers lus ; à zéro, le résultat est partiel.
export function developper(motif, budget, depart = null) {
  const dernier = motif.split(/[\\/]/).at(-1);
  const extension = /^[^.].*\.(\w+)$/.exec(dernier)?.[1];
  if (extension && !/^(pem|key|json)$/i.test(extension)) return []; // src/*.ts : aucun secret possible
  const { root } = depart === null ? path.parse(motif) : { root: '' };
  let trouves = [depart ?? root];
  for (const segment of motif.slice(root.length).split(/[\\/]/).filter(Boolean)) {
    if (!estMotif(segment)) { trouves = trouves.map((d) => path.join(d, segment)); continue; }
    const re = segment.length <= 255 && segment.split('*').length <= 5 ? expression(segment) : /^/;
    const suivants = [];
    for (const d of trouves) {
      if (budget.lectures <= 0) break;
      budget.lectures -= 1;
      let noms; try { noms = fs.readdirSync(d); } catch { continue; }
      for (const n of noms) if ((n[0] !== '.' || segment[0] === '.') && re?.test(n)) suivants.push(path.join(d, n));
    }
    trouves = suivants;
  }
  return trouves;
}
