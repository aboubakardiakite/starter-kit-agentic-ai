// Juge ce que lancent les scripts de package.json et les scripts shell du projet.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { existe, nomSecret, reel, relatif, resoudre } from './chemins.mjs';
import { OCTETS_MAX, PAQUETS_MAX, citer, contenuScript, designe, ecritAvecChemin, lirePaquet, lireShell, lireTexteScript, listerPaquets, situer } from './lanceurs.mjs';
import { lisible, nomAffiche } from './affichage.mjs';

export const CARACTERES_MAX = 600_000; // scripts shell lus

const SCRIPTS_MAX = 20;
const TROP_DE_SCRIPTS = `Plus de ${SCRIPTS_MAX} scripts qui s’appellent l’un l’autre`;
const NOM_DEPLOIEMENT = /(^|[:_-])deploy([:_-]|$)/i;

const enCle = (valeurs) => JSON.stringify(valeurs) ?? '';

// Juge des textes une seule fois par situation, SCRIPTS_MAX niveaux au plus. Un texte déjà jugé l'est encore si une variable qu'il a lue chez son appelant a changé. Rend le contexte du dernier texte jugé.
function jugerContenu(juge, cle, textes, ctx, suite) {
  const situation = [cle, ctx.principal, ...ctx.dossiers, ctx.inconnu, ctx.distant, juge.secondaire, juge.lanceur, ...suite].join('\0');
  const connus = juge.scripts.get(situation) ?? [];
  if (connus.some((lues) => [...lues].every(([nom, cle]) => enCle(ctx.valeurs(nom)) === cle))) return ctx;
  const lues = new Map(); juge.scripts.set(situation, [...connus, lues]);
  const valeurs = (nom) => { const v = ctx.valeurs(nom); lues.set(nom, enCle(v)); return v; };
  let fin = ctx;
  for (const t of textes) fin = juge.jugerTexte(t, { ...ctx, valeurs, scripts: ctx.scripts + 1, parametres: suite.join(' ') });
  return fin;
}

const paquetDe = (juge, d) => { if (!juge.paquets.has(d)) juge.paquets.set(d, lirePaquet(d)); return juge.paquets.get(d); };

const paquetsDe = (juge, d) => { if (!juge.espaces.has(d)) juge.espaces.set(d, listerPaquets(d)); return juge.espaces.get(d); };

export function jugerScript(juge, { script, suite, dossiers, filtres, tous, direct }, ctx) {
  const quel = `Script « ${lisible(script)} »`;
  const inconnu = (p) => (p?.trop ? juge.depasser(`Plus de ${PAQUETS_MAX} paquets, ou un package.json de plus de 1 Mo`) : juge.incertain(`${quel} introuvable ou illisible dans package.json`));
  if (ctx.scripts >= SCRIPTS_MAX) { juge.depasser(TROP_DE_SCRIPTS); return; }
  if (ctx.machine) juge.incertain(`${quel} lancé sur une autre machine`);
  else if (ctx.inconnu) juge.incertain(`${quel} lancé depuis un dossier courant inconnu`);
  let trouve = false; const departs = [];
  // Depuis un dossier où le script n'existe pas, le lancer échoue : seuls ceux qui l'ont comptent.
  if (!ctx.machine) juge.depuisChaque(ctx, (d) => {
    const depart = dossiers.reduce((base, x) => (base === null ? null : resoudre(x, base)), d);
    if (depart === null) return;
    departs.push(depart);
    const proche = paquetDe(juge, depart); let paquets = proche ? [proche] : [];
    if (filtres.length || tous) {
      const espaces = [...new Set([juge.racine, ...paquets.map((p) => p.dossier)])].flatMap((x) => paquetsDe(juge, x));
      espaces.filter((p) => p.scripts === null).forEach(inconnu);
      if (filtres.length) paquets = [...espaces, ...paquets].filter((p) => filtres.some((f) => designe(f, p, depart)));
      else if (espaces.length) paquets = espaces;
    }
    for (const p of paquets) {
      if (p.scripts === null || juge.ecrits.has(reel(path.join(p.dossier, 'package.json'), juge.liens))) inconnu(p);
      const textes = p.scripts && contenuScript(p.scripts, script, suite);
      if (!textes) continue;
      trouve = true;
      if (NOM_DEPLOIEMENT.test(script)) juge.signaler('deploiement', `script « ${lisible(script)} »`);
      jugerContenu(juge, `${p.dossier}\0${script}`, textes, { ...ctx, dossiers: new Set(), principal: p.dossier, inconnu: false, precedent: null }, suite);
    }
  });
  if (trouve) return;
  if (direct) juge.jugerTexte([script, ...suite].map(citer).join(' '), { ...ctx, lanceurs: ctx.lanceurs + 1 }); // pnpm prisma : programme du projet
  if (!direct || !estInstalle(juge, script, departs)) inconnu();
}

function estInstalle(juge, programme, dossiers) {
  if (!/^[\w.-]+$/.test(programme)) return false;
  return [juge.racine, ...dossiers, ...dossiers.map((d) => paquetDe(juge, d)?.dossier ?? d)].some((d) => fs.existsSync(path.join(d, 'node_modules/.bin', programme)));
}

// bash x.sh, source x.sh, ./x.sh, et ./x si sa première ligne désigne un shell.
// programme : tel qu'il est écrit. lanceur : réponse de lanceurJava() ; ses arguments sont jugés comme ceux de l'outil, son contenu à part.
export function jugerFichiersLances(juge, { nom, args, programme, lanceur }, ctx) {
  if (lanceur) {
    if (!lanceur.fichier) return;
    juge.examiner(lanceur.fichier, {}, ctx);
    jugerFichierLance(juge, lanceur.fichier.replaceAll('\\', '/'), [], ctx, { lanceur: true, lire: programme !== lanceur.fichier || !/\.(cmd|bat)$/i.test(programme) });
    return;
  }
  const lance = lireShell(nom, args);
  if (lance) {
    // <(…) et /dev/stdin ne sont pas des fichiers : le découpage signale déjà le doute.
    if (!/^(<\(|\/dev\/|\/proc\/)/.test(lance.fichier)) jugerFichierLance(juge, lance.fichier, lance.suite, ctx, { source: lance.source, exige: !lance.source || /\.(sh|bash|zsh)$/i.test(lance.fichier) });
    return;
  }
  if (!ecritAvecChemin(programme)) return;
  const exige = nom.endsWith('.sh');
  juge.examiner(programme, {}, ctx);
  jugerFichierLance(juge, programme, args, ctx, { exige, shebang: !exige });
}

// lire : faux pour un fichier qui n'est pas écrit pour ce shell. exige : un script illisible fait demander. shebang : ne le lire que s'il commence par #!…sh.
function jugerFichierLance(juge, fichier, suite, ctx, { source = false, exige = false, shebang = false, lanceur = false, lire = true }) {
  if (juge.verdict.niveau === 'bloquer') return;
  const illisible = (pourquoi) => juge.incertain(`Script ${nomAffiche(fichier)} ${pourquoi}`);
  if (ctx.machine) { if (exige) illisible('lancé sur une autre machine'); return; }
  let trouve = false; let apres = null;
  juge.depuisChaque(ctx, (d) => {
    const abs = resoudre(fichier, d);
    if (abs === null) return;
    const cible = reel(abs, juge.liens);
    // Un mvnw d'un autre projet demande, même absent. Seul le dossier courant compte, s'il est connu : « cd api && ../mvnw » reste dans le projet.
    const situe = d === ctx.principal && !ctx.distant && (!ctx.inconnu || abs === resoudre(fichier, null));
    if (lanceur && situe && relatif(juge.racine, cible) === null) { trouve = true; illisible('situé hors du projet'); return; }
    if (!lire) return;
    if (juge.ecrits.has(cible)) { trouve = true; illisible('écrit par la même commande'); return; }
    if (!existe(abs)) return;
    if (nomSecret(abs) || nomSecret(cible)) return; // déjà jugé comme secret, jamais ouvert
    if (relatif(juge.racine, cible) === null) {
      // ~/.nvm/nvm.sh, ~/.cargo/env : configuration personnelle, hors du projet
      const personnel = source && relatif(reel(os.homedir()), cible)?.startsWith('.');
      if (exige && !personnel) illisible('situé hors du projet');
      trouve = true;
      return;
    }
    const texte = lireTexteScript(cible, shebang);
    if (texte === undefined) return;
    trouve = true;
    if (texte === null) { illisible('illisible'); return; }
    if (texte === false) { juge.depasser(`Script ${nomAffiche(fichier)} de plus de ${OCTETS_MAX / 1024} Ko`); return; }
    juge.budget.caracteres -= texte.length;
    if (ctx.scripts >= SCRIPTS_MAX) { juge.depasser(TROP_DE_SCRIPTS); return; }
    if (juge.budget.caracteres < 0) { juge.depasser(`Plus de ${CARACTERES_MAX / 1000} Ko de scripts à analyser`); return; }
    const avant = juge.lanceur; juge.lanceur ||= lanceur;
    const fin = jugerContenu(juge, abs, [situer(texte, path.dirname(abs), source)], { ...ctx, principal: d ?? ctx.principal }, suite);
    juge.lanceur = avant;
    if (d === ctx.principal) apres = fin;
  });
  if (!trouve && exige) {
    const abs = resoudre(fichier, ctx.principal);
    if (!(source && abs !== null && relatif(os.homedir(), abs)?.startsWith('.') && relatif(juge.racine, abs) === null)) illisible(ctx.inconnu || abs === null ? 'lancé depuis un dossier inconnu' : 'introuvable');
  }
  if (source && apres) Object.assign(ctx, { principal: apres.principal, precedent: apres.precedent, inconnu: apres.inconnu, dossiers: apres.dossiers });
}
