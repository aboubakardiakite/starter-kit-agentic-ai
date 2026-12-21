// Lecture et écriture de fichiers du projet, sans sortir du projet.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isUtf8 } from 'node:buffer';
import { Erreur } from './erreur.mjs';
import { nomSecret } from './garde/chemins.mjs';

const BOM = '\uFEFF';
export const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const unix = (s) => s.replace(/\r\n/g, '\n'); // Git peut convertir les fins de ligne sous Windows
export const joli = (o) => JSON.stringify(o, null, 2) + '\n';

// Chemin complet d'un fichier du projet. Un lien qui en sort, ou qui vise un secret, est refusé avant toute lecture et toute écriture.
export function cible(racine, rel) {
  const abs = path.resolve(racine, rel);
  const refuser = (pourquoi) => { throw new Erreur(`${rel} ${pourquoi} : supprimer ce lien soi-même, puis relancer.`); };
  let p = abs;
  while (!fs.lstatSync(p, { throwIfNoEntry: false })) p = path.dirname(p);
  let reel;
  try { reel = path.relative(fs.realpathSync(racine), fs.realpathSync(p)); } catch { refuser('sort du projet ou suit un lien cassé'); }
  if (reel.startsWith('..') || path.isAbsolute(reel)) refuser('sort du projet par un lien symbolique');
  if (nomSecret(reel) || /^\.git([\\/]|$)/i.test(reel)) refuser('est un lien vers des secrets possibles');
  return abs;
}
export const interne = (racine, rel) => { try { return Boolean(cible(racine, rel)); } catch { return false; } };

// Texte d'un fichier du projet, null s'il est absent.
export function lire(racine, rel) {
  const abs = cible(racine, rel); const etat = fs.statSync(abs, { throwIfNoEntry: false });
  if (etat && !etat.isFile()) throw new Erreur(`${rel} n'est pas un fichier`);
  return etat ? fs.readFileSync(abs, 'utf8') : null;
}
// À appeler avant de réécrire un fichier : ses octets illisibles seraient perdus sans que le brouillon le montre.
export function exigerUtf8(racine, rel) {
  if (!isUtf8(fs.readFileSync(cible(racine, rel)))) throw new Erreur(`${rel} n'est pas en UTF-8 : le convertir, puis relancer. Rien n'a été écrit.`);
}
export const garderBom = (avant, apres) => (avant?.startsWith(BOM) ? BOM + apres.replace(BOM, '') : apres);
export function lireJson(racine, rel, defaut) {
  const t = lire(racine, rel);
  if (t === null) return defaut;
  exigerUtf8(racine, rel);
  try { return JSON.parse(t.replace(BOM, '')); } catch (e) { throw new Erreur(`${rel} n'est pas un JSON valide : ${e.message}`); }
}

// Écrit à côté puis renomme : un échec laisse l'ancien fichier intact. Les droits et les liens symboliques sont gardés.
export function ecrire(f, s) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const etat = fs.statSync(f, { throwIfNoEntry: false });
  if (etat) fs.accessSync(f, fs.constants.W_OK); // renommer ignorerait la lecture seule
  const final = etat ? fs.realpathSync(f) : f;
  const temporaire = `${final}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(temporaire, s, { flag: 'wx', mode: etat?.mode });
    if (etat) fs.chmodSync(temporaire, etat.mode);
    fs.renameSync(temporaire, final);
  } catch (e) { fs.rmSync(temporaire, { force: true }); throw e; }
}
