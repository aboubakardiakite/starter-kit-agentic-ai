// Ce qu'il faut encore regarder dans une commande impossible à analyser avec certitude. Aucun accès disque.
import { fichiersCites, neFaitQueLire } from './contenus.mjs';
import { objectifs, outilJava, sansFichiersUtilises } from './java.mjs';
import { lanceurJava } from './lanceurs.mjs';

const nomsUtilises = (texte) => new Set([...texte.matchAll(/\$\{?(\w+)/g)].map((m) => m[1]));

// Une valeur affectée ne compte que si la variable sert dans ce qui reste à regarder.
function avecValeurs(textes, valeurs) {
  const texte = textes.join('\n'); const tout = /^eval |\$\{!/m.test(texte); const utilises = nomsUtilises(texte);
  return [texte, ...valeurs.filter((v) => tout || utilises.has(v.nom)).map((v) => v.texte)].join('\n');
}

/**
 * Rend { general, secrets } : textes où chercher les mots sensibles. Un programme qui ne fait que lire ou afficher n'y figure pas si sa sortie finit
 * à l'écran, dans un fichier ou dans une recherche. Pour les secrets, les fichiers lus et une liste donnée à xargs comptent toujours.
 * @param {object} resultat de decouper() @param {Function} suivre voir creerSuivi()
 */
export function textesDouteux(texte, { appels, horsAppels: { ouvert, autres, valeurs } }, suivre, parametres) {
  const general = [parametres, ...autres]; const secrets = [...general];
  if (ouvert) general.push(texte);
  for (const appel of appels) {
    const nom = appel.mots[0].toLowerCase(); const args = appel.mots.slice(1); const mots = appel.mots.join(' ');
    const java = lanceurJava(nom, args) ?? { nom, args }; const demandes = objectifs(outilJava(java.nom), java.args);
    if (demandes) { general.push(demandes.join(' ')); secrets.push(sansFichiersUtilises(java.nom, java.args).join(' ')); continue; } // un nom de module ou de test n'est pas un indice
    const lecture = neFaitQueLire(nom, args); const suite = lecture && suivre(appel);
    if (!lecture || suite.transmis) general.push(mots);
    if (!lecture || suite.transmis || suite.recherche) secrets.push(mots); else secrets.push(...fichiersCites(nom, args));
  }
  if (ouvert) secrets.push(texte);
  return { general: avecValeurs(general, valeurs), secrets: avecValeurs(secrets, valeurs) };
}

const ENV_CITE = /(?<!\w)\.env(?![\w.-]*(example|sample|template|dist)\b)/i;

// Un nom de fichier de secrets trouvé par une recherche, puis ouvert : cat $(find . -name .env), find . -name .env | while read f…
export const ouvreListeSecrete = (appels, suivre) => appels.some((a) => a.mots.some((m) => ENV_CITE.test(m)) && suivre(a).rouvre);
