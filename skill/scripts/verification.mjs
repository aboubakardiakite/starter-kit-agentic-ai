// Ce que `verifier` constate : fichiers à jour, commandes et références encore vraies. Reçoit le plan de planifier, pour ne pas dépendre de agentkit.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { scanner } from './scan.mjs';
import { cheminsBloques, secretsExposes, sensiblesExposes } from './politique.mjs';
import { estIgnore } from './garde/chemins.mjs';
import { lire } from './fichiers.mjs';
import { GARDE } from './adapters/hooks.mjs';
import adapters, { estGarde } from './adapters/index.mjs';
import { prouver } from './preuve.mjs';

const LIGNES_MAX = 60;
const KO_MAX = 40;

export { entreeHook } from './preuve.mjs';

// Dossiers où le kit écrit et qu'une ligne simple d'un .gitignore écarte : seul le plus haut de chaque branche est cité.
function dossiersIgnores(racine, { plan, garde, config }) {
  const hooks = garde.actifs ? config.outils.map((o) => adapters[o].hooks.chemin) : []; // absents du plan quand ils sont à jour
  const parents = [...new Set([...plan.map((p) => p.rel), ...hooks].filter((rel) => rel.startsWith('.')).flatMap((rel) => rel.split('/').slice(0, -1).map((_, i, s) => s.slice(0, i + 1).join('/'))))].sort();
  const reel = fs.realpathSync(racine); const ignores = [];
  for (const d of parents) if (!ignores.some((i) => d.startsWith(`${i}/`)) && estIgnore(reel, d)) ignores.push(d);
  return ignores;
}

export async function verifierPlan(racine, r) {
  const erreurs = []; const alertes = []; const preuves = [];
  const installe = !r.garde.actifs || fs.existsSync(path.join(racine, GARDE));
  for (const p of r.plan) {
    if (!installe && estGarde(p.rel)) continue; // dit une seule fois, plus bas
    if (p.etat === 'conflit') erreurs.push(`${p.rel} a été modifié à la main`);
    else if (p.etat !== 'identique') erreurs.push(`${p.rel} n'est pas à jour`);
  }
  const scan = scanner(racine);
  const vus = scan.commandes;
  for (const x of secretsExposes(r.config, scan)) alertes.push(`Secret non protégé : ${x}`);
  for (const { chemin, motif } of sensiblesExposes(r.config, scan)) alertes.push(`Fichier qui contient souvent des mots de passe, non protégé : ${chemin} (pour le bloquer, ajouter ${motif} à gardeFous.chemins ; sinon, l'ajouter à secretsIgnores)`);
  for (const d of dossiersIgnores(racine, r)) alertes.push(`${d} est ignoré par Git : tes collègues n'auront pas ce que le kit y écrit, donc pas tous les garde-fous. Retirer la ligne du .gitignore`);
  for (const d of scan.illisibles) alertes.push(`Dossier illisible, non analysé : ${d}`);
  for (const f of scan.fichiersIA) if (f.ko > KO_MAX) alertes.push(`${f.chemin} pèse ${f.ko} Ko et peut être chargé à chaque session : à alléger`);
  // Une commande validée avant que le scan ne retire celles des modules couverts par leur parent reste bonne.
  for (const [nom, v] of Object.entries(r.config.commandes)) {
    if (v.statut === 'valide' && v.source !== 'utilisateur' && !vus[nom] && !(Object.hasOwn(scan.couvertes, nom) && scan.couvertes[nom] === v.source)) {
      erreurs.push(`commande ${nom} introuvable dans ${v.source}`);
      for (const a of r.agents.liste) if (a.commandes?.includes(nom)) erreurs.push(`Agent ${a.nom} : commande \`${nom}\` introuvable dans ${v.source}`);
    }
  }
  erreurs.push(...r.agents.erreurs, ...r.agents.bloquants); alertes.push(...r.agents.alertes);
  const texte = lire(racine, 'AGENTS.md') ?? '';
  for (const [, ref] of texte.matchAll(/`([\w.@-]+(?:\/[\w.@-]+)+\/?)`/g)) {
    if (!cheminsBloques(r.config.gardeFous).includes(ref) && !fs.existsSync(path.join(racine, ref))) alertes.push(`AGENTS.md cite ${ref}, qui n'existe pas`);
  }
  if (r.lignes > LIGNES_MAX) alertes.push(`section générée de ${r.lignes} lignes, viser ${LIGNES_MAX} au maximum`);
  for (const f of r.orphelins) alertes.push(`${f} ne correspond plus à la configuration, à supprimer si inutile`);
  for (const a of r.attente) alertes.push(`en attente de validation : ${a}`);
  // Une IA non protégée est une erreur, dite par la preuve ; le reste est une alerte.
  for (const l of Object.values(r.garde.limites).flat()) if (!l.coupe) alertes.push(l.texte);
  if (!r.garde.actifs) alertes.push('Aucun garde-fou actif : rien à prouver.');
  else if (!installe) erreurs.push(`Garde-fous proposés mais pas installés. Lancer brouillon, faire valider les changements, puis appliquer --code <code>.`);
  else await prouver(racine, r, scan, { erreurs, alertes, preuves });
  const avec = (cle) => Object.entries(r.garde.limites).filter(([, l]) => l.some((x) => x[cle])).map(([ia]) => ia);
  return { erreurs, alertes, preuves, controleInstalle: r.garde.actifs && installe, nonProuvees: avec('incertain'), sousReserve: avec('reserve') };
}
