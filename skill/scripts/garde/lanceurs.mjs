// Programmes qui en lancent un autre : npx, docker exec, ssh… et scripts de package.json.
import fs from 'node:fs';
import path from 'node:path';
import { correspondTexte } from './motifs.mjs';
import { GESTIONNAIRE_VALEUR, finOptions, lireDocker, lireGcloudCompute, parmi } from './programmes.mjs';
import { existe, lireOrdinaire, racineDepot, tropGros } from './chemins.mjs';

const JAMAIS = () => false;
export const citer = (mot) => `'${mot.replace(/'/g, "'\\''")}'`;
const enTexte = (mots) => mots.map(citer).join(' ');

// --- Commande interne d'un lanceur ---

// Paquets npm dont la commande porte un autre nom.
const PAQUETS = { 'firebase-tools': 'firebase', 'netlify-cli': 'netlify', 'aws-cdk': 'cdk', 'sequelize-cli': 'sequelize', 'typeorm-ts-node-commonjs': 'typeorm', 'typeorm-ts-node-esm': 'typeorm', 'del-cli': 'del', 'dotenv-cli': 'dotenv' };
const sansVersion = (m) => { const nom = /^(?:@[\w.-]+\/)?([\w.-]+)(?:@[^/]*)?$/.exec(m)?.[1] ?? m; return Object.hasOwn(PAQUETS, nom) ? PAQUETS[nom] : nom; };

const NPX_VALEUR = parmi('-p --package --cache --userconfig -w --workspace -C --dir --cwd --filter -F --prefix');
const DOCKER_DRAPEAU = parmi('--detach --interactive --tty --rm --init --privileged --read-only --publish-all --no-healthcheck --sig-proxy --oom-kill-disable --quiet --build --no-deps --no-TTY --service-ports --use-aliases --quiet-pull --remove-orphans --help');
const SSH_VALEUR = 'BbcDEeFIiJLlmOopQRSWw';
const lettreFinale = (option, prend) => { const k = [...option].findIndex((l, i) => i > 0 && prend(l)); return k > 0 && k === option.length - 1; };
const dockerValeur = (a) => (a.startsWith('--') ? !a.includes('=') && !DOCKER_DRAPEAU(a) : lettreFinale(a, (l) => !'ditPqT'.includes(l)));
const sshValeur = (a) => lettreFinale(a, (l) => SSH_VALEUR.includes(l));

// Lanceurs simples : sous-commandes à retirer (null : aucune) et options suivies d'une valeur.
const SIMPLES = {
  bundle: { sous: ['exec'] }, poetry: { sous: ['run'] }, pipenv: { sous: ['run'] }, uv: { sous: ['run'], valeur: parmi('--with --python -p --project --directory --extra --group --env-file') },
  corepack: { sous: null }, call: { sous: null }, shx: { sous: null }, busybox: { sous: null },
  'cross-env': { sous: null }, 'cross-env-shell': { sous: null }, dotenv: { sous: null, valeur: parmi('-e -v -c') }, 'env-cmd': { sous: null, valeur: parmi('-f --file -e --environments') },
  sshpass: { sous: null, valeur: parmi('-p -f -d -P') }, // sshpass -p x ssh hote "…" : la commande interne est jugée, le mot de passe n'est pas lu
};

// Script donné par -c, --command ou --command=. null s'il est absent.
function scriptDonne(args, courte = /^-[a-zA-Z]*c$/, longue = '--command') {
  const k = args.findIndex((a) => courte.test(a) || a === longue || a.startsWith(`${longue}=`));
  if (k < 0) return null;
  return args[k].startsWith(`${longue}=`) ? args[k].slice(longue.length + 1) : args[k + 1] ?? '';
}

function npx(args) {
  const i = finOptions(args, (a) => NPX_VALEUR(a) || /^(-c|--call)$/.test(a));
  const script = scriptDonne(args.slice(0, i), /^-c$/, '--call');
  if (script !== null) return { avant: [], texte: script };
  return i < args.length ? { avant: [], texte: enTexte([sansVersion(args[i]), ...args.slice(i + 1)]) } : null;
}

// Rend { avant: mots propres au lanceur, texte: commande lancée, distant } ou null si rien n'est lancé.
// distant : la commande s'exécute dans un conteneur ou sur une autre machine ; machine : seulement sur une autre machine.
export function deballer(nom, args, entree = '') {
  if (nom === 'npx' || nom === 'bunx' || nom === 'pnpx') return npx(args);
  if (/^(npm|pnpm|yarn|bun)$/.test(nom)) {
    const i = finOptions(args, NPX_VALEUR);
    const lance = { npm: ['exec', 'x'], pnpm: ['exec', 'dlx'], yarn: ['exec', 'dlx', 'node'], bun: ['x'] }[nom];
    if (!lance.includes(args[i])) return null;
    return npx(args.slice(args[i] === 'node' ? i : i + 1));
  }
  if (/^(python[\d.]*|py)$/.test(nom)) { // python -m flask db upgrade
    const i = finOptions(args, parmi('-m -W -X -c'));
    return args[i - 2] === '-m' ? { avant: [], texte: enTexte(args.slice(i - 1)) } : null;
  }
  const docker = lireDocker(nom, args);
  if (docker) {
    if (docker.sous !== 'exec' && docker.sous !== 'run') return null;
    const { reste } = docker; const i = finOptions(reste, dockerValeur);
    const k = reste.slice(0, i).findIndex((a) => a.startsWith('--entrypoint'));
    const entree0 = k < 0 ? [] : [reste[k].split('=')[1] ?? reste[k + 1]];
    // L'image de Flyway ou de Liquibase, ou le service du même nom, reçoit directement ses arguments : docker run flyway/flyway clean
    const outil = docker.sous === 'run' && k < 0 ? /(?:^|\/)(flyway|liquibase)(?:[:@].*)?$/.exec(reste[i] ?? '')?.[1] : undefined;
    const mots = [...entree0, ...(outil && reste[i + 1] !== outil ? [outil] : []), ...reste.slice(i + 1)];
    return { avant: reste.slice(0, i), texte: enTexte(mots), distant: true };
  }
  if (nom === 'kubectl' && args.includes('exec')) {
    const k = args.indexOf('--');
    return k < 0 ? null : { avant: args.slice(0, k), texte: enTexte(args.slice(k + 1)), distant: true };
  }
  if (nom === 'ssh') {
    let i = finOptions(args, sshValeur) + 1;
    i += finOptions(args.slice(i), sshValeur); // options après l'hôte
    // ssh joint les mots, l'autre machine les relit ; sans commande, elle lit l'entrée.
    return { avant: args.slice(0, i), texte: args.slice(i).join(' ') || entree, distant: true, machine: true };
  }
  if (nom === 'gcloud') { // gcloud compute ssh vm --command "…" vaut ssh vm "…" ; les mots après « -- » vont à ssh
    const g = lireGcloudCompute(args);
    if (g?.sous !== 'ssh') return null;
    const commande = scriptDonne(g.avant, /(?!)/); const hote = g.mots[0] ?? 'hote';
    return { ...deballer('ssh', commande === null ? [hote, ...g.apres] : [...g.apres, hote, commande], entree), avant: [] };
  }
  if (nom === 'su' || nom === 'fish') {
    const script = scriptDonne(args);
    return script === null ? null : { avant: [], texte: script };
  }
  if (nom === 'watch') {
    const i = finOptions(args, parmi('-n --interval -q --equexit'));
    return i < args.length ? { avant: [], texte: args.slice(i).join(' ') } : null;
  }
  if (nom === 'rtk') {
    const i = finOptions(args, JAMAIS);
    const mots = args.slice(/^(proxy|err|test|summary)$/.test(args[i]) ? i + 1 : i);
    return mots.length ? { avant: [], texte: enTexte(mots) } : null;
  }
  // run-s a b, concurrently "npm:a" "cmd" : plusieurs commandes à la suite.
  if (/^(run-s|run-p|npm-run-all\d?)$/.test(nom)) return { avant: [], texte: args.filter((a) => !a.startsWith('-')).map((a) => `npm run ${citer(a)}`).join('\n') };
  if (nom === 'concurrently' || nom === 'conc') return { avant: [], texte: args.slice(finOptions(args, parmi('-n --names -c --prefix-colors -p --prefix -s --success -l'))).map((a) => a.replace(/^npm:/, 'npm run ')).join('\n') };
  if (Object.hasOwn(SIMPLES, nom)) {
    const { sous, valeur = JAMAIS } = SIMPLES[nom];
    let i = finOptions(args, valeur);
    if (sous) { if (!sous.includes(args[i])) return null; i += 1; i += finOptions(args.slice(i), valeur); }
    while (/^\w+=/.test(args[i] ?? '')) i += 1; // cross-env A=1 commande
    if (args[i] === '--') i += 1;
    return i < args.length ? { avant: [], texte: nom === 'cross-env-shell' ? args.slice(i).join(' ') : enTexte(args.slice(i)) } : null;
  }
  return null;
}

// --- Scripts de package.json ---

const RACCOURCIS = { t: 'test', tst: 'test', test: 'test', start: 'start', stop: 'stop', restart: 'restart' };
// Sous-commandes qui ne sont pas des scripts. Pour npm, tout ce qui n'est ni `run` ni un raccourci.
const INTERNES = {
  pnpm: parmi('add install i update up upgrade remove rm uninstall un link ln unlink import rebuild rb prune fetch patch patch-commit patch-remove audit list ls ll la outdated why licenses exec dlx create init publish pack config c get set store root bin env setup self-update server cache approve-builds dedupe help view info whoami login logout version'),
  yarn: parmi('add install remove up upgrade upgrade-interactive init link unlink config cache info list outdated why audit pack publish global create set plugin constraints dedupe explain rebuild workspaces version versions bin node npm patch patch-commit policies import licenses login logout owner tag team search unplug autoclean check help exec dlx generate-lock-entry'),
  bun: parmi('install i add a remove rm update outdated link unlink pm patch init create c build x test upgrade repl publish info why audit exec help'),
};

// Lecture de la ligne : { script, suite, dossiers, filtres, tous, direct } ou null si aucun script n'est lancé.
export function lireScript(nom, args) {
  if (!/^(npm|pnpm|yarn|bun)$/.test(nom)) return null;
  const lu = { dossiers: [], filtres: [], tous: false, direct: false };
  const noter = (options) => options.forEach((o, k) => {
    const [cle, colle] = o.split(/=(.*)/s); const valeur = colle ?? options[k + 1];
    if (/^(--prefix|-C|--dir|--cwd)$/.test(cle)) lu.dossiers.push(valeur ?? '');
    else if (/^(-w|--workspace|--filter|-F)$/.test(cle) && !(nom === 'pnpm' && /^(-w|--workspace)/.test(cle))) lu.filtres.push(valeur ?? '');
    else if (/^(-r|--recursive|--workspaces|-ws)$/.test(cle)) lu.tous = true;
  });
  const valeur = nom === 'pnpm' ? (a) => a !== '-w' && GESTIONNAIRE_VALEUR(a) : GESTIONNAIRE_VALEUR;
  let suite = args;
  const avancer = () => { const i = finOptions(suite, valeur); noter(suite.slice(0, i)); suite = suite.slice(i); };
  avancer();
  if (nom === 'yarn' && suite[0] === 'workspace') { lu.filtres.push(suite[1] ?? ''); suite = suite.slice(2); }
  const [sous] = suite;
  if (sous === undefined) return null;
  if (/^(run|run-script|rum|urn)$/.test(sous) && (nom === 'npm' || sous.startsWith('run'))) {
    suite = suite.slice(1); avancer();
    if (suite[0] === undefined) return null;
    [lu.script] = suite; lu.direct = nom !== 'npm';
  } else if (nom === 'npm') {
    if (!Object.hasOwn(RACCOURCIS, sous)) return null;
    lu.script = RACCOURCIS[sous];
  } else {
    if (INTERNES[nom](sous) || (nom === 'bun' && /[./]/.test(sous))) return null;
    lu.script = sous; lu.direct = true;
  }
  if (nom === 'bun' && /\.\w+$/.test(lu.script)) return null; // bun run fichier.ts
  suite = suite.slice(1);
  const fin = suite.indexOf('--');
  if (nom === 'npm') { // npm garde pour lui les options placées avant « -- »
    const siennes = suite.slice(0, fin < 0 ? suite.length : fin);
    noter(siennes);
    lu.suite = [...siennes.filter((a, i) => !a.startsWith('-') && !valeur(siennes[i - 1])), ...(fin < 0 ? [] : suite.slice(fin + 1))];
  } else lu.suite = suite.filter((a, i) => i !== fin);
  return lu;
}

const PAQUET_OCTETS = 1024 * 1024;
const illisible = (dossier, trop) => ({ dossier, nom: '', scripts: null, espaces: [], trop }); // trop : une limite est dépassée

// package.json le plus proche en remontant : { dossier, scripts, nom, espaces }, null s'il n'y en a pas, scripts null s'il est illisible, trop gros ou un lien.
export function lirePaquet(dossier, remonter = true) {
  for (let d = dossier; ;) {
    const fichier = path.join(d, 'package.json');
    if (existe(fichier)) {
      try {
        const p = JSON.parse(lireOrdinaire(fichier, PAQUET_OCTETS).replace(/^\uFEFF/, ''));
        return { dossier: d, nom: String(p.name ?? ''), scripts: p.scripts ?? {}, espaces: p.workspaces?.packages ?? p.workspaces ?? [] };
      } catch { return illisible(d, tropGros(fichier, PAQUET_OCTETS)); }
    }
    const parent = path.dirname(d);
    if (!remonter || parent === d) return null;
    d = parent;
  }
}

export const PAQUETS_MAX = 2000;
// Paquets d'un dépôt à plusieurs paquets, d'après `workspaces` ou pnpm-workspace.yaml. Un paquet illisible y figure si la liste ne peut pas être complète.
export function listerPaquets(racine) {
  let motifs = lirePaquet(racine, false)?.espaces ?? [];
  if (!Array.isArray(motifs)) motifs = [];
  const pnpm = path.join(racine, 'pnpm-workspace.yaml'); const texte = existe(pnpm) ? lireOrdinaire(pnpm, PAQUET_OCTETS) : '';
  for (const m of (texte ?? '').matchAll(/^[ \t]*-[ \t]*['"]?([^'"#\s]+)/gm)) motifs.push(m[1]);
  const dossiers = new Set(); let complet = texte !== null && motifs.length <= PAQUETS_MAX;
  for (const m of motifs.slice(0, PAQUETS_MAX).filter((x) => typeof x === 'string' && !x.startsWith('!'))) {
    const parent = /^(.*?)\/?\*{1,2}$/.exec(m)?.[1];
    let noms = ['']; if (parent !== undefined) try { noms = fs.readdirSync(path.resolve(racine, parent)); } catch { continue; }
    for (const n of noms) if (dossiers.size < PAQUETS_MAX) dossiers.add(path.resolve(racine, parent ?? m, n)); else { complet = false; break; }
  }
  return [...[...dossiers].map((d) => lirePaquet(d, false)).filter(Boolean), ...(complet ? [] : [illisible(racine, texte !== null || tropGros(pnpm, PAQUET_OCTETS))])];
}

export const designe = (filtre, paquet, dossier) => {
  const f = filtre.replace(/^(\.\.\.)?\^?|\^?(\.\.\.)?$/g, '');
  return paquet.dossier === path.resolve(dossier, f) || correspondTexte(f, paquet.nom) || paquet.nom.endsWith(`/${f}`);
};

// Textes exécutés par un script, avec ses étapes pre et post. null si le script n'existe pas.
export function contenuScript(scripts, nom, suite) {
  const noms = nom.includes('*') ? Object.keys(scripts).filter((n) => correspondTexte(nom, n)) : [nom].filter((n) => Object.hasOwn(scripts, n));
  if (!noms.length) return null;
  const lire = (n) => (Object.hasOwn(scripts, n) && typeof scripts[n] === 'string' ? [scripts[n]] : []);
  return noms.flatMap((n) => [...lire(`pre${n}`), ...lire(n).map((t) => [t, ...suite.map(citer)].join(' ')), ...lire(`post${n}`)]);
}

// --- Scripts shell ---

export const OCTETS_MAX = 256 * 1024;

// Fichier lancé par un shell ou par source : { fichier, suite, source }, ou null.
export function lireShell(nom, args) {
  if (nom === 'source' || nom === '.') return args[0] ? { fichier: args[0], suite: args.slice(1), source: true } : null;
  if (!/^(bash|sh|zsh|dash|ksh|ash)$/.test(nom)) return null;
  let i = 0;
  for (; i < args.length && /^[-+]./.test(args[i]); i += 1) {
    if (args[i] === '--') { i += 1; break; }
    if (/^-(login|noprofile|norc|posix|restricted|verbose)$/.test(args[i])) continue; // bash accepte un seul tiret
    if (/^--(version|help)$/.test(args[i]) || /^-[a-zA-Z]*[cns]/.test(args[i])) return null; // -n vérifie sans exécuter
    if (/^[-+][a-zA-Z]*[oO]$|^--(rcfile|init-file|emulate)$/.test(args[i])) i += 1;
  }
  return args[i] && args[i] !== '-' ? { fichier: args[i], suite: args.slice(i + 1), source: false } : null;
}

export const ecritAvecChemin = (programme) => /[\\/]/.test(programme);

// mvnw et gradlew sont l'outil lui-même : ./mvnw x, sh mvnw x, mvnw.cmd x et java -jar …/maven-wrapper.jar x valent mvn x.
// programme : le même, tel qu'il est écrit. Rend { nom, args, fichier } ou null. fichier : lanceur écrit avec son chemin, ou donné à un shell.
const LANCEUR = /^\.?(mvnw|gradlew)(\.(cmd|bat))?$/i;
const JAR_LANCEUR = /(?:^|[\\/])(maven|gradle)-wrapper\.jar$/;
const CLASSE_LANCEUR = /^org\.(?:apache\.)?(maven|gradle)\.wrapper\.(?:Maven|Gradle)WrapperMain$/;
export function lanceurJava(nom, args, programme = '') {
  const direct = LANCEUR.exec(nom);
  if (direct) return { nom: direct[1].toLowerCase(), args, fichier: ecritAvecChemin(programme) ? programme : null };
  const shell = lireShell(nom, args);
  if (shell) {
    const lance = LANCEUR.exec(shell.fichier.split(/[\\/]/).at(-1));
    return lance && { nom: lance[1].toLowerCase(), args: shell.suite, fichier: shell.fichier };
  }
  if (nom !== 'java') return null;
  const i = args.findIndex((a, k) => CLASSE_LANCEUR.test(a) || (args[k - 1] === '-jar' && JAR_LANCEUR.test(a)));
  if (i < 0) return null;
  const [, outil] = CLASSE_LANCEUR.exec(args[i]) ?? JAR_LANCEUR.exec(args[i]);
  return { nom: outil === 'maven' ? 'mvnw' : 'gradlew', args: [...args.slice(0, i).filter((a) => a.startsWith('-D')), ...args.slice(i + 1)], fichier: null };
}

// Contenu d'un script. null s'il est absent ou illisible, false s'il est trop grand. shebang : seulement si sa première ligne désigne un shell, sinon undefined.
export function lireTexteScript(fichier, shebang) {
  try {
    const etat = fs.statSync(fichier);
    if (shebang) {
      if (!etat.isFile()) return undefined;
      const tampon = Buffer.alloc(128); const d = fs.openSync(fichier, 'r');
      try { fs.readSync(d, tampon, 0, 128, 0); } finally { fs.closeSync(d); }
      if (!/^#!\s*\S*?(\/env\s+(-S\s+)?(\S*\/)?|\/)(ba|z|da)?sh(\s|$)/.test(tampon.toString('latin1').replace(/\0+$/, ''))) return undefined;
    }
    if (!etat.isFile()) return null;
    if (etat.size > OCTETS_MAX) return false;
    const texte = fs.readFileSync(fichier, 'utf8');
    return texte.includes('\0') ? null : texte;
  } catch { return null; }
}

// Chemin utilisable tel quel dans une commande, ou null : un espace changerait le découpage.
// Un « ~ » au milieu reste tel quel (C:\Users\RUNNER~1, nom court de Windows) ; en tête ou après « : », le shell le développerait.
const pourTexte = (chemin) => { const c = process.platform === 'win32' ? chemin.replace(/\\/g, '/') : chemin; return /^[\p{L}\p{N}_./@+:~-]+$/u.test(c) && !/(^|:)~/.test(c) ? c : null; };

const MUET = String.raw`(?:\s*(?:&>|2>|>)\s*(?:\/dev\/null|&1))*`;
const RACINE_GIT = new RegExp(String.raw`\$\(\s*git\s+rev-parse\s+--show-toplevel${MUET}(?:\s*\|\|\s*pwd)?\s*\)`, 'g');
const DOSSIER_ENTRE = new RegExp(String.raw`\$\(\s*cd\s+(?:--\s+|-P\s+)?(?:"([^"$\x60]+)"|'([^']+)'|([^\s"'$\x60;&|()<>]+))${MUET}\s*(?:&&|;)\s*pwd(?:\s+-[LP])?\s*\)`, 'g');
const AFFECTATION_FIXE = /(?:^|;[ \t]*)(?:(?:export|readonly)[ \t]+)?([A-Za-z_]\w*)=(["']?)(\/[^\s"'$`;&|()<>]*|[A-Za-z]:\/[^\s"'$`;&|()<>]*)\2(?=[ \t]*(?:$|;|&&))/gm;
const RESOLUTIONS_MAX = 20; // variables qui dépendent l'une de l'autre
const AFFECTATIONS_MAX = 100;
const DEVELOPPE_MAX = 600_000; // caractères, valeurs remplacées

// Remplace par leur valeur les dossiers que tant de scripts calculent au début : $(git rev-parse --show-toplevel), $(cd X && pwd),
// et une variable affectée une seule fois, sans condition, avec un chemin absolu. null si une limite est dépassée.
export function resoudreDossiers(texteRecu, dossier) {
  let texte = texteRecu;
  for (let n = 0; n <= RESOLUTIONS_MAX; n += 1) {
    const avant = texte;
    if (texte.includes('rev-parse')) { const r = racineDepot(dossier); const c = r && pourTexte(r); if (c) texte = texte.replace(RACINE_GIT, c); }
    texte = texte.replace(DOSSIER_ENTRE, (brut, a, b, c, position, tout) => {
      const cible = a ?? b ?? c;
      if (/^~|[*?[]/.test(cible) || (!path.isAbsolute(cible) && /\b(cd|pushd|popd)\b/.test(tout.slice(0, position)))) return brut; // dossier de départ incertain
      return pourTexte(path.resolve(dossier, cible)) ?? brut;
    });
    const affectations = [...texte.matchAll(AFFECTATION_FIXE)];
    if (affectations.length > AFFECTATIONS_MAX) return null;
    for (const m of affectations) {
      const [, nom, , valeur] = m;
      if (/\b(if|while|until|for|case|then|do|else)\b|[({]/.test(texte.slice(texte.lastIndexOf('\n', m.index - 1) + 1, m.index))) continue; // affectation peut-être conditionnelle
      const mentions = texte.match(new RegExp(`(?<![\\w$]|\\$\\{)${nom}(?!\\w)`, 'g')) ?? []; // hors $nom et \${nom} : la moindre autre mention peut être une affectation
      const fin = m.index + m[0].length;
      const usage = new RegExp(`\\$(?:${nom}(?!\\w)|\\{${nom}\\})`, 'g');
      if (mentions.length !== 1 || usage.test(texte.slice(0, m.index))) continue;
      const suite = texte.slice(fin); const usages = suite.match(usage)?.length ?? 0;
      if (usages * valeur.length > DEVELOPPE_MAX) return null;
      texte = texte.slice(0, fin) + suite.replace(usage, valeur);
    }
    if (texte === avant) return texte;
    if (texte.length > Math.max(DEVELOPPE_MAX, texteRecu.length)) return null;
  }
  return null;
}

// Remplace $(dirname "$0") par le dossier du script. Lu par source, $0 désigne le shell : seul BASH_SOURCE compte.
export function situer(texte, dossierBrut, source) {
  const dossier = pourTexte(dossierBrut);
  if (dossier === null) return texte;
  const nom = `${source ? '' : '\\$0|\\$\\{0\\}|'}\\$BASH_SOURCE|\\$\\{BASH_SOURCE(?:\\[0\\])?\\}`;
  return texte.replace(new RegExp(`\\$\\(\\s*dirname\\s+(?:--\\s+)?(?:"(?:${nom})"|(?:${nom}))\\s*\\)`, 'g'), dossier);
}
