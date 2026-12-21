// Différences entre deux textes, au format unifié, calculées sans programme extérieur : l'utilisateur approuve ce qu'il lit.
// Rien n'est omis. Au-delà de la limite de calcul, le milieu est montré retiré puis ajouté.

const CONTEXTE = 3;
const LIMITE = 4_000_000; // cases de la table de la plus longue sous-suite commune

// Chaque ligne garde son saut de ligne : une différence de seule fin de ligne, ou de dernière ligne sans saut, est une différence.
const decouper = (texte) => (texte === '' ? [] : texte.match(/[^\n]*\n|[^\n]+$/g));

// Caractères de contrôle visibles (un échappement de terminal peut venir du dépôt) : U+2400 + code, U+2421 pour DEL, \x80 à \x9f en clair.
const visible = (t) => t.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, (c) => {
  const n = c.charCodeAt(0);
  if (n === 0x7f) return '\u2421';
  return n < 0x20 ? String.fromCharCode(0x2400 + n) : `\\x${n.toString(16)}`;
});

// Suite d'opérations [' ' | '-' | '+', ligne] : début et fin communs retirés d'abord, puis plus longue sous-suite commune.
function operations(a, b, limite) {
  let debut = 0;
  while (debut < a.length && debut < b.length && a[debut] === b[debut]) debut++;
  let fin = 0;
  while (fin < a.length - debut && fin < b.length - debut && a.at(-1 - fin) === b.at(-1 - fin)) fin++;
  const x = a.slice(debut, a.length - fin); const y = b.slice(debut, b.length - fin);
  const ops = a.slice(0, debut).map((l) => [' ', l]);
  if ((x.length + 1) * (y.length + 1) > limite) ops.push(...x.map((l) => ['-', l]), ...y.map((l) => ['+', l]));
  else {
    const larg = y.length + 1; const t = new Uint32Array((x.length + 1) * larg);
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) t[i * larg + j] = x[i] === y[j] ? t[(i + 1) * larg + j + 1] + 1 : Math.max(t[(i + 1) * larg + j], t[i * larg + j + 1]);
    let i = 0; let j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { ops.push([' ', x[i]]); i++; j++; } else if (j < y.length && (i === x.length || t[i * larg + j + 1] > t[(i + 1) * larg + j])) ops.push(['+', y[j++]]); else ops.push(['-', x[i++]]);
    }
  }
  ops.push(...a.slice(a.length - fin).map((l) => [' ', l]));
  return ops;
}

const plage = (debut, n) => `${n === 0 ? debut : debut + 1}${n === 1 ? '' : `,${n}`}`;

/**
 * @param {string | null} avant null : fichier nouveau
 * @param {string} apres
 * @returns {string} vide si les textes sont identiques
 */
export function diffUnifie(avant, apres, nomAvant, nomApres, { limite = LIMITE } = {}) {
  if (avant === apres) return '';
  const ops = operations(decouper(avant ?? ''), decouper(apres), limite);
  const changes = ops.map((o, i) => (o[0] === ' ' ? -1 : i)).filter((i) => i >= 0);
  const sortie = [`--- ${nomAvant === null ? '/dev/null' : `a/${visible(nomAvant)}`}`, `+++ b/${visible(nomApres)}`];
  // Blocs : chaque changement avec ses lignes de contexte, fusionnés quand ils se touchent.
  const blocs = [];
  for (const i of changes) {
    const [d, f] = [Math.max(0, i - CONTEXTE), Math.min(ops.length, i + CONTEXTE + 1)];
    if (blocs.length && d <= blocs.at(-1)[1]) blocs.at(-1)[1] = f; else blocs.push([d, f]);
  }
  for (const [d, f] of blocs) {
    const avantD = ops.slice(0, d).filter((o) => o[0] !== '+').length; const apresD = ops.slice(0, d).filter((o) => o[0] !== '-').length;
    const tranche = ops.slice(d, f);
    const [na, nb] = [tranche.filter((o) => o[0] !== '+').length, tranche.filter((o) => o[0] !== '-').length];
    sortie.push(`@@ -${plage(avantD, na)} +${plage(apresD, nb)} @@`);
    for (const [signe, ligne] of tranche) {
      sortie.push(`${signe}${visible(ligne.replace(/\n$/, ''))}`);
      if (!ligne.endsWith('\n')) sortie.push('\\ No newline at end of file');
    }
  }
  return `${sortie.join('\n')}\n`;
}
