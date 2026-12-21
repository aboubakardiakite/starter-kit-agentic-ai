// Lecture et écriture de fichiers du projet, sans sortir du projet.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Erreur } from './erreur.mjs';

export const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const unix = (s) => s.replace(/\r\n/g, '\n'); // Git peut convertir les fins de ligne sous Windows
export const joli = (o) => JSON.stringify(o, null, 2) + '\n';
export const lire = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);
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
export function lireJson(racine, rel, defaut) {
  const t = lire(path.join(racine, rel));
  if (t === null) return defaut;
  try { return JSON.parse(t.replace(/^\uFEFF/, '')); } catch (e) { throw new Erreur(`${rel} n'est pas un JSON valide : ${e.message}`); }
}

// Fichiers propres au kit : on agit sur le lien lui-même, jamais sur sa cible.
export const estLien = (f) => fs.lstatSync(f, { throwIfNoEntry: false })?.isSymbolicLink() === true;
export const cibleDuKit = (racine, rel) => path.join(cible(racine, path.dirname(rel)), path.basename(rel));
export function ecrireDuKit(f, s) { if (estLien(f)) fs.unlinkSync(f); ecrire(f, s); }

// Interdit d'écrire hors du projet, y compris à travers un lien symbolique.
export function cible(racine, rel) {
  const abs = path.resolve(racine, rel);
  let p = abs;
  while (!fs.lstatSync(p, { throwIfNoEntry: false })) p = path.dirname(p);
  let reel;
  try { reel = fs.realpathSync(p); } catch { throw new Erreur(`${rel} sort du projet ou suit un lien cassé`); }
  const hors = path.relative(fs.realpathSync(racine), reel);
  if (hors.startsWith('..') || path.isAbsolute(hors)) throw new Erreur(`${rel} sort du projet`);
  return abs;
}
