// Ce qu'il faut encore regarder dans une commande impossible à analyser avec certitude. Aucun accès disque.
import { fichiersCites, neFaitQueLire } from './contenus.mjs';
import { destination, lireZones, motifCommande } from './flux.mjs';

const OCCURRENCES_MAX = 50;
const LECTURES_MAX = 200; // commandes de lecture retirées du texte
const MOTS_MAX = 40; const LONGUEUR_MAX = 2000; // par commande retirée
const VALEUR = /(?<!\bexport[ \t]+)(^|[;\s])([A-Za-z_]\w*)=("[^"$`]*"|'[^']*'|[^\s;&|"'`$()]+)(?=[ \t]*(?:$|[;\n]|&&))/gm;

// Retire du texte les commandes dont le programme, écrit en toutes lettres, ne fait que lire ou afficher, si leur sortie finit à l'écran,
// dans un fichier ou dans une recherche. Pour les secrets, une liste donnée à xargs compte toujours : ses noms seront ouverts.
// Une commande qui n'est pas retrouvée telle quelle, ou dont la sortie va ailleurs, reste dans le texte : dans le doute, elle compte.
function sansLectures(texte, zones, lectures) {
  let general = texte; let secrets = texte;
  const effacer = (t, debut, fin) => t.slice(0, debut) + ' '.repeat(fin - debut) + t.slice(fin); // même longueur : les positions restent justes
  for (const mots of lectures) {
    for (const m of [...texte.matchAll(motifCommande(mots))].slice(0, OCCURRENCES_MAX)) {
      const fin = m.index + m[0].length; const { genre, recherche } = destination(texte, zones, m.index, fin);
      if (genre !== 'affichage') continue;
      general = effacer(general, m.index, fin);
      if (!recherche) secrets = effacer(secrets, m.index, fin);
    }
  }
  return { general, secrets };
}

// Une valeur affectée ne compte que si la variable sert encore ailleurs que dans ces lectures.
function sansValeursInutiles(texte, autres) {
  if (/\beval\b|\$\{!/.test(texte)) return texte;
  const utilisees = new Set([...`${texte}\n${autres}`.matchAll(/\$\{?(\w+)/g)].map((m) => m[1]));
  return texte.replace(VALEUR, (brut, avant, nom) => (utilisees.has(nom) ? brut : `${avant}${nom}=`));
}

// Rend { general, secrets } : textes où chercher les mots sensibles. Les fichiers lus comptent pour les secrets seulement.
export function textesDouteux(texteBrut, appels, parametres) {
  const texte = texteBrut.replace(/(^|\s)#[^'"\n]*$|^[ \t]*#.*$/gm, '');
  const lectures = new Map(); const autres = [parametres]; const lus = [];
  const zones = lireZones(texte); const { ouvert } = zones; // sans fermeture, on ne sait plus où s'arrêtent les arguments
  for (const { mots } of appels) {
    const nom = mots[0].toLowerCase(); const cle = mots.join(' ');
    if (lectures.has(cle)) continue;
    if (ouvert || lectures.size >= LECTURES_MAX || mots.length > MOTS_MAX || cle.length > LONGUEUR_MAX || !neFaitQueLire(nom, mots.slice(1))) { autres.push(cle); continue; }
    lectures.set(cle, mots);
    lus.push(...fichiersCites(nom, mots.slice(1)));
  }
  const reste = sansLectures(texte, zones, [...lectures.values()].sort((a, b) => b.length - a.length));
  const actions = autres.join('\n'); const fichiers = `${actions}\n${lus.join('\n')}`;
  return { general: `${sansValeursInutiles(reste.general, actions)}\n${actions}`, secrets: `${sansValeursInutiles(reste.secrets, fichiers)}\n${fichiers}` };
}

const ENV_CITE = String.raw`(?<!\w)\.env(?![\w.-]*(example|sample|template|dist)\b)`;
const LISTE_LUE = new RegExp(String.raw`(\$\(|\x60)[^)\x60]*${ENV_CITE}`, 'i');
const BOUCLE_LUE = new RegExp(String.raw`${ENV_CITE}[^;\n]*\|\s*(while|until)\b|<\s*<\([^)]*${ENV_CITE}`, 'i');

// Un nom de fichier de secrets trouvé par une recherche, puis ouvert : cat $(find . -name .env), find . -name .env | while read f…
export function ouvreListeSecrete(texte, appels) {
  if (!/\.env/i.test(texte)) return false;
  return BOUCLE_LUE.test(texte) || appels.some(({ mots }) => fichiersCites(mots[0].toLowerCase(), mots.slice(1)).some((f) => LISTE_LUE.test(f)));
}

// Une clé est montrée si au moins une écriture de la commande finit à l'écran, dans un fichier ou dans un programme d'affichage.
export function montreCle(texte, mots) {
  if (mots.length > MOTS_MAX || mots.join(' ').length > LONGUEUR_MAX) return true;
  const zones = lireZones(texte); const trouvees = [...texte.matchAll(motifCommande(mots))];
  return !trouvees.length || zones.ouvert || trouvees.slice(0, OCCURRENCES_MAX).some((m) => { const d = destination(texte, zones, m.index, m.index + m[0].length); return d.montre || (d.genre === 'affichage' && !d.compte); });
}
