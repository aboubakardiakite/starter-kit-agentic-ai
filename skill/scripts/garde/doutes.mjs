// Ce qu'il faut encore regarder dans une commande impossible à analyser avec certitude. Aucun accès disque.
import { fichiersCites, neFaitQueLire } from './contenus.mjs';

const LECTURES_MAX = 200; // commandes de lecture retirées du texte
const MOTS_MAX = 40; const LONGUEUR_MAX = 2000; // par commande retirée
const echapper = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ENTRE_MOTS = String.raw`["']?(?:\s+\d*>>?\s*(?:&\d|[^\s;&|]+))*\s+["']?`;
const VALEUR = /(?<!\bexport[ \t]+)(^|[;\s])([A-Za-z_]\w*)=("[^"$`]*"|'[^']*'|[^\s;&|"'`$()]+)(?=[ \t]*(?:$|[;\n]|&&))/gm;

// Retire du texte les commandes dont le programme, écrit en toutes lettres, ne fait que lire ou afficher.
// Une commande qui n'est pas retrouvée telle quelle reste dans le texte : dans le doute, elle compte.
function sansLectures(texte, lectures) {
  let reste = texte;
  for (const mots of lectures) {
    const re = new RegExp(`(?<![\\w-])${mots.map(echapper).join(ENTRE_MOTS)}(?![\\w-])["']?`, 'g');
    // La sortie d'un affichage envoyée dans un tube peut devenir une commande : printf "push" | xargs git
    reste = reste.replace(re, (brut, position, tout) => (/^(echo|printf)$/.test(mots[0]) && /^\s*\|(?!\|)/.test(tout.slice(position + brut.length, position + brut.length + 20)) ? brut : ' '));
  }
  return reste;
}

// Une valeur affectée ne compte que si la variable sert encore ailleurs que dans ces lectures.
function sansValeursInutiles(texte, autres) {
  if (/\beval\b|\$\{!/.test(texte)) return texte;
  const utilisees = new Set([...`${texte}\n${autres}`.matchAll(/\$\{?(\w+)/g)].map((m) => m[1]));
  return texte.replace(VALEUR, (brut, avant, nom) => (utilisees.has(nom) ? brut : `${avant}${nom}=`));
}

// Guillemet jamais refermé : on ne sait plus où s'arrêtent les arguments.
function guillemetOuvert(texte) {
  let ouvert = '';
  for (let i = 0; i < texte.length; i += 1) {
    const c = texte[i];
    if (c === '\\' && ouvert !== "'") i += 1;
    else if (ouvert ? c === ouvert : c === '"' || c === "'") ouvert = ouvert ? '' : c;
  }
  return ouvert !== '';
}

// Rend { general, secrets } : textes où chercher les mots sensibles. Les fichiers lus comptent pour les secrets seulement.
export function textesDouteux(texteBrut, appels, parametres) {
  const texte = texteBrut.replace(/(^|\s)#[^'"\n]*$|^[ \t]*#.*$/gm, '');
  const lectures = new Map(); const autres = [parametres]; const lus = [];
  const ouvert = guillemetOuvert(texte);
  for (const { mots } of appels) {
    const nom = mots[0].toLowerCase(); const cle = mots.join(' ');
    if (lectures.has(cle)) continue;
    if (ouvert || lectures.size >= LECTURES_MAX || mots.length > MOTS_MAX || cle.length > LONGUEUR_MAX || !neFaitQueLire(nom, mots.slice(1))) { autres.push(cle); continue; }
    lectures.set(cle, mots);
    // La liste rendue par find, ls ou git ls-files est souvent passée à un autre programme : find . -name .env | xargs cat
    lus.push(...(/^(find|ls|dir|git ls-files)\b/.test(cle) ? mots : fichiersCites(nom, mots.slice(1))));
  }
  const reste = sansLectures(texte, [...lectures.values()].sort((a, b) => b.length - a.length));
  const actions = autres.join('\n'); const fichiers = `${actions}\n${lus.join('\n')}`;
  return { general: `${sansValeursInutiles(reste, actions)}\n${actions}`, secrets: `${sansValeursInutiles(reste, fichiers)}\n${fichiers}` };
}
