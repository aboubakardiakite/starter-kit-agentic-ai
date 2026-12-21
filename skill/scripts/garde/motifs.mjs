// Correspondance des motifs de la politique et du shell. Aucun accès disque.
// Un motif peut venir d'un dépôt cloné : aucune expression régulière n'en est tirée, le temps ne dépasse jamais longueur du motif × longueur du texte.

export const lettre = (l) => ({ passe: (c) => c === l });
export const ETOILE = { vide: true, reste: () => true };
const DANS_SEGMENT = { vide: true, reste: (c) => c !== '/' };
const DOSSIERS = { vide: true, reste: () => true, passe: (c) => c === '/', entame: true }; // rien, ou des dossiers entiers
const ETOILES = new Map([['**/', DOSSIERS], ['**', ETOILE], ['*', DANS_SEGMENT]]);

/**
 * @param {object[]} jetons passe(c) : le caractère mène au jeton suivant ; reste(c) : il est couvert par celui-ci ; vide : le jeton peut ne rien couvrir (entame : seulement s'il n'a rien lu)
 * @param {boolean} contenu vrai si le motif couvre aussi ce qui suit un « / »
 */
export function suit(jetons, texte, contenu = false) {
  const fin = jetons.length; let ici = new Uint8Array(fin + 1); ici[0] = 2; // 2 : jeton atteint, 1 : « **/ » entamé
  for (let k = 0; ; k += 1) {
    const c = texte[k]; const apres = new Uint8Array(fin + 1); let vivant = false;
    for (let i = 0; i < fin; i += 1) {
      if (!ici[i]) continue;
      const { vide, reste, passe, entame } = jetons[i];
      if (vide && ici[i] === 2) ici[i + 1] = 2;
      if (c === undefined) continue;
      if (reste?.(c)) { apres[i] = Math.max(apres[i], entame ? 1 : 2); vivant = true; }
      if (passe?.(c)) { apres[i + 1] = 2; vivant = true; }
    }
    if (ici[fin] && (c === undefined || (contenu && c === '/'))) return true;
    if (!vivant) return false;
    ici = apres;
  }
}

// Motif relatif à la racine : `*` = un segment, `**` = plusieurs. Un dossier couvre son contenu.
export function correspond(motif, chemin) {
  const jetons = motif.replace(/^\.\//, '').replace(/\/$/, '').split(/(\*\*\/|\*\*|\*)/)
    .flatMap((m) => ETOILES.get(m) ?? [...m].map(lettre));
  return suit(jetons, [...chemin], true);
}

const ACCOLADES_MAX = 64;
// « a.{b,c} » → a.b et a.c, comme le shell. Au-delà de la limite, les mots restants sont rendus tels quels.
export function developperAccolades(mot) {
  if (mot.length > 4096) return [mot];
  const finis = []; const reste = [mot];
  while (reste.length) {
    const m = reste.pop(); const liste = finis.length + reste.length < ACCOLADES_MAX && /\{([^{}]*,[^{}]*)\}/.exec(m);
    if (!liste) finis.push(m); else for (const choix of liste[1].split(',')) reste.push(m.slice(0, liste.index) + choix + m.slice(liste.index + liste[0].length));
  }
  return finis;
}

// Motif sur un texte entier, `*` = n'importe quoi. « npm publish * » couvre aussi « npm publish ».
export function correspondTexte(motif, texte) {
  if (motif.endsWith(' *') && texte === motif.slice(0, -2)) return true;
  const milieu = motif.split('*');
  if (milieu.length === 1) return motif === texte;
  const debut = milieu.shift(); const fin = milieu.pop();
  if (!texte.startsWith(debut) || !texte.endsWith(fin)) return false;
  let i = debut.length;
  for (const m of milieu) {
    const j = texte.indexOf(m, i);
    if (j < 0) return false;
    i = j + m.length;
  }
  return i <= texte.length - fin.length;
}
