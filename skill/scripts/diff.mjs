// Différences entre deux textes, au format unifié, calculées sans programme extérieur : l'utilisateur approuve ce qu'il lit.
// Rien n'est omis. Au-delà de la limite de calcul, le milieu est montré retiré puis ajouté.
import { visible } from './garde/affichage.mjs';

const CONTEXTE = 3;
const LIMITE = 4_000_000; // cases de la table de la plus longue sous-suite commune

// Chaque ligne garde son saut de ligne : une différence de seule fin de ligne, ou de dernière ligne sans saut, est une différence.
const decouper = (texte) => texte.match(/[^\n]*\n|[^\n]+$/g) ?? [];

// Suite d'opérations [' ' | '-' | '+', ligne] : début et fin communs retirés d'abord, puis plus longue sous-suite commune.
function operations(a, b, limite) {
  let debut = 0; let [finA, finB] = [a.length, b.length];
  while (debut < finA && debut < finB && a[debut] === b[debut]) debut++;
  while (finA > debut && finB > debut && a[finA - 1] === b[finB - 1]) { finA--; finB--; }
  const x = a.slice(debut, finA); const y = b.slice(debut, finB);
  const larg = y.length + 1; const calcul = (x.length + 1) * larg <= limite;
  const t = new Uint32Array(calcul ? (x.length + 1) * larg : 0);
  if (calcul) for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) t[i * larg + j] = x[i] === y[j] ? t[(i + 1) * larg + j + 1] + 1 : Math.max(t[(i + 1) * larg + j], t[i * larg + j + 1]);
  const ops = a.slice(0, debut).map((l) => [' ', l]);
  for (let i = 0, j = 0; i < x.length || j < y.length;) {
    if (calcul && i < x.length && j < y.length && x[i] === y[j]) { ops.push([' ', x[i++]]); j++; }
    else if (i === x.length || (calcul && j < y.length && t[i * larg + j + 1] > t[(i + 1) * larg + j])) ops.push(['+', y[j++]]);
    else ops.push(['-', x[i++]]);
  }
  for (let i = finA; i < a.length; i++) ops.push([' ', a[i]]);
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
  const sortie = [`--- ${nomAvant === null ? '/dev/null' : `a/${visible(nomAvant)}`}`, `+++ b/${visible(nomApres)}`];
  // Blocs : chaque changement avec ses lignes de contexte, fusionnés quand ils se touchent.
  const blocs = [];
  ops.forEach(([signe], i) => {
    if (signe === ' ') return;
    const [d, f] = [Math.max(0, i - CONTEXTE), Math.min(ops.length, i + CONTEXTE + 1)];
    if (blocs.length && d <= blocs.at(-1)[1]) blocs.at(-1)[1] = f; else blocs.push([d, f]);
  });
  let vu = 0; let ligneA = 0; let ligneB = 0; // entre deux blocs, toutes les lignes sont communes
  for (const [d, f] of blocs) {
    ligneA += d - vu; ligneB += d - vu; vu = f;
    const tranche = ops.slice(d, f); const compter = (absent) => tranche.filter(([signe]) => signe !== absent).length;
    const [na, nb] = [compter('+'), compter('-')];
    sortie.push(`@@ -${plage(ligneA, na)} +${plage(ligneB, nb)} @@`);
    ligneA += na; ligneB += nb;
    for (const [signe, ligne] of tranche) {
      sortie.push(`${signe}${visible(ligne.replace(/\n$/, ''))}`);
      if (!ligne.endsWith('\n')) sortie.push('\\ No newline at end of file');
    }
  }
  return `${sortie.join('\n')}\n`;
}
