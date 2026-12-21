// Ce que fait un programme d'après ses arguments : pousser, toucher à une base, déployer. Aucun accès disque.
import { effetsProprietes, familleBase, livreJava, objectifs, outilJava } from './java.mjs';

// Index du premier argument qui n'est pas une option. prendValeur(option) : l'option consomme le mot suivant.
export function finOptions(args, prendValeur) {
  let i = 0;
  for (; i < args.length; i += 1) {
    if (args[i] === '--') return i + 1;
    if (!/^-./.test(args[i])) return i;
    if (prendValeur(args[i])) i += 1;
  }
  return Math.min(i, args.length);
}
export const parmi = (liste) => { const s = new Set(liste.split(' ')); return (x) => s.has(x); };
const court = (lettre) => { const re = new RegExp(`^-[a-zA-Z0-9]*${lettre}`); return (a) => re.test(a); };

const GIT_VALEUR = parmi('-C -c --git-dir --work-tree --namespace --config-env --exec-path');
const DOCKER_VALEUR = parmi('-H --host -c --context -l --log-level --config');
const COMPOSE_VALEUR = parmi('-f --file -p --project-name --profile --env-file --project-directory --ansi --parallel --progress');

// git : dossiers donnés par -C, sous-commande et ses arguments.
export function lireGit(args) {
  const i = finOptions(args, GIT_VALEUR); const globales = args.slice(0, i);
  return { dossiers: globales.filter((_, k) => globales[k - 1] === '-C'), sous: args[i] ?? '', reste: args.slice(i + 1) };
}

// docker, podman et leurs variantes compose. null si ce n'est pas docker.
export function lireDocker(nom, args) {
  let suite = args; let compose = /^(docker|podman)-compose$/.test(nom);
  if (!compose) {
    if (nom !== 'docker' && nom !== 'podman') return null;
    suite = args.slice(finOptions(args, DOCKER_VALEUR));
    if (suite[0] === 'container') suite = suite.slice(1);
    if (suite[0] === 'compose') { compose = true; suite = suite.slice(1); }
  }
  if (compose) suite = suite.slice(finOptions(suite, COMPOSE_VALEUR));
  return { compose, sous: suite[0] ?? '', reste: suite.slice(1) };
}

// --- SQL ---

export const CLIENTS = parmi('psql mysql mariadb sqlite3 sqlcmd mongosh mongo pgcli mycli litecli cockroach clickhouse-client duckdb cqlsh bq');
const SQL_DETRUIT = /\b(drop|truncate)\s+[\w"[`]|\bdropDatabase\b|\.drop(Collection|Index|Indexes)?\s*\(/i;
const SQL_MODIFIE = new RegExp([
  /(^|[;(])\s*(delete|update|insert|alter|create|merge|replace|grant|revoke|call|do|exec|execute|copy|rename|vacuum|reindex|load|refresh)\s/,
  /\b(delete\s+from|insert\s+into|update\s+\S+\s+set|merge\s+into|replace\s+into)\s/,
  /\.(deleteOne|deleteMany|updateOne|updateMany|replaceOne|insert|insertOne|insertMany|remove|bulkWrite|findOneAnd\w+|findAndModify|createIndex|renameCollection)\s*\(/,
  /^\s*(\\i|\\ir|\\copy|\\!|\\\.|\.read|\.import|\.restore|source|system)\s/, // fichiers et commandes lancés par le client
  /((?<![\s\S])|;)\s*(\$[A-Za-z_{(]|`)/, // requête venue d'une variable
].map((r) => r.source).join('|'), 'im');
const OPTION_SQL = parmi('-c -e --command --execute --eval -Q -q -cmd');
const OPTION_FICHIER = /^(-f|--file|-i|--input-file|-init)(=|$)|^-f./;
// Commentaires et blancs superflus retirés. « -- » n'est un commentaire sûr qu'en début de ligne ; /*! … */ est exécuté par MySQL.
const sansCommentaire = (t) => t.replace(/\/\*!?\d*|\*\//g, ' ').replace(/[^\S\n]+/g, ' ').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('-- ')).join('\n');

function classerSql(nom, args, appel, entreeFichier) {
  // Une variable en position de base ou d'hôte (psql "$URL") n'est pas une requête.
  const requetes = args.filter((a, i) => !/^\$/.test(a) || OPTION_SQL(args[i - 1]) || (nom === 'sqlite3' && i > 0 && !args[i - 1].startsWith('-')))
    .map((a) => a.replace(/^(--[\w-]+=|-[a-zA-Z](?=.))/, ''));
  const textes = [...requetes, appel.entree].map(sansCommentaire);
  if (textes.some((t) => SQL_DETRUIT.test(t))) return ['base-suppression', `requête ${nom} qui supprime des données ou des tables`];
  if (textes.some((t) => SQL_MODIFIE.test(t))) return ['base-modification', `requête ${nom} qui peut modifier la base`];
  const fichier = args.some((a) => /\.sql$/i.test(a)) || (entreeFichier && appel.redirections.some((r) => /\.sql$/i.test(r)))
    || (/^mongo(sh)?$/.test(nom) ? args.some((a) => /\.m?js$/i.test(a)) : args.some((a) => OPTION_FICHIER.test(a)));
  if (fichier || appel.entreeInconnue) return ['base-modification', `requêtes ${nom} au contenu inconnu`];
  return null;
}

// --- Outils reconnus à leur signature : programme et arguments sans les options ---

const BASE_DETRUITE = [
  /^dropdb\b/, /^heroku (.* )?pg:reset\b/, /^mysqladmin .*\bdrop\b/, /^prisma (.* )?migrate reset\b/, /^typeorm (.* )?schema:drop\b/, /^sequelize (.* )?db:drop\b/, /^(\S+ )?(rails|rake) (.* )?db:(drop|reset|purge|migrate:reset|schema:load|structure:load)\b/,
  /^(\S+ )?(\S*\/)?artisan (migrate:(fresh|reset|refresh)|db:wipe)\b/, /(\bmanage\.py|^django(-admin)?) (flush|reset_db)\b/, /^dotnet ef database drop\b/, /^mix ecto\.(drop|reset)\b/, /^wrangler (.* )?d1 delete\b/, /^supabase (.* )?db reset\b/, /^(dbmate|migrate) (.* )?drop\b/,
  /\bdoctrine:(database|schema):drop\b/, /^firebase (.* )?(firestore:delete|database:remove)\b/, /^redis-cli (.* )?flush(all|db)\b/i, /^aws (.* )?delete-(table|db-\S+)/, /^gcloud (.* )?(sql|firestore|spanner|bigtable) (.* )?delete\b/, /^az (sql|mysql|postgres|mariadb|cosmosdb)\b(.* )?delete\b/,
];
const BASE_MODIFIEE = [
  /^prisma (.* )?(migrate (deploy|dev|resolve)|db (push|execute|seed))\b/, /^typeorm (.* )?(migration:(run|revert)|schema:sync)\b/, /^sequelize (.* )?db:(migrate(?!:status)|seed)/, /^knex (.* )?(migrate:(latest|up|down|rollback|unlock)|seed:run)\b/,
  /^drizzle-kit (push|migrate|drop)\b/, /^(\S+ )?(rails|rake) (.* )?db:(migrate(?!:status)|rollback|seed|setup|prepare)/, /^(\S+ )?(\S*\/)?artisan (migrate(?!:(status|install))|db:seed)/, /(\bmanage\.py|^django(-admin)?) (migrate|loaddata)\b/, /^(alembic|flask db) (.* )?(upgrade|downgrade|stamp)\b/, /^dotnet ef database update\b/, /^mix ecto\.(migrate|rollback|setup)\b/, /^wrangler (.* )?d1 migrations apply\b/,
  /^supabase (.* )?(db push|migration (up|repair))\b/, /^(dbmate|goose|migrate) (.* )?(up|down|migrate|rollback|redo|reset|goto|force)\b/, /\bdoctrine:(migrations:(migrate|execute)|schema:update)\b/,
  /^(createdb|pg_restore|mongorestore|mysqlimport)\b/,
];
const DEPLOIE = [
  /^(firebase|netlify|fly|flyctl|cdk|sam|serverless|sls|wrangler|eb|convex|railway|supabase|cap|kamal|gradle|gradlew|mvn|mvnw|ant|turbo|nx|lerna|fastlane|eas|ng|docker stack) ([^ ]+ )*?([^ :_-]+[:_-])?deploy([:_-][^ ]*)?( |$)/,
  /^(railway up|amplify push|pulumi (up|update|destroy)|(cdk|sam|serverless|sls) (destroy|remove|delete)|eas (submit|update)|surge|gh-pages|heroku container:release)\b/,
  /^(terraform|tofu|terragrunt) (run-all )?(apply|destroy|import|taint|untaint|state (rm|mv|push))\b/, /^helm (install|upgrade|uninstall|delete|rollback)\b/,
  /^quarkus image push\b/, /^(twine upload|gem push|dotnet nuget push|docker (image )?push|docker compose push)\b/,
  /^gh workflow run (.*[-_. /])?(deploy|release|publish|prod)/i,
];
// Règle générale : `deploy` ou `publish` en sous-commande, sauf pour les programmes dont les arguments sont des noms, des textes ou des chemins.
const SOUS_COMMANDE = /^([\w.-]+:)?deploy(:[\w:.-]+)?$|^publish$/;
const ARGUMENTS_LIBRES = parmi('git gh glab docker kubectl oc aws gcloud az terraform tofu terragrunt helm npm pnpm yarn bun npx pip pip3 brew apt apt-get dotnet make gmake just task rake cd cp mv rm rmdir mkdir touch ln tar zip unzip rsync scp ssh open xdg-open code vim vi nvim nano emacs eslint prettier biome stylelint tsc jest vitest mocha pytest ruff black mypy flake8 shellcheck playwright cypress sed awk tee xargs find diff cat less more head tail bat grep egrep fgrep rg ag ack jq yq wc sort uniq cut file echo printf ls dir tree stat test [ [[ which type man du basename dirname realpath readlink export set unset alias local declare read return exit kill sleep ps chmod chown');

// aws, gcloud, az : le premier verbe rencontré décide. Les valeurs d'options et la configuration locale ne comptent pas.
const NUAGE_DRAPEAU = /^(--(quiet|no-\S+|yes|async|debug|verbose|only-show-errors)|-q|-y)$/;
const NUAGE_LIT = /^(list|describe|get|head|show|ls|lookup|batch-get|tail|read|search|scan|query|filter|help|wait|validate|check|print|presign)(-|$)/;
const NUAGE_CHANGE = /^(delete|terminate|update|create|put|modify|remove|destroy|deploy|redeploy|undeploy|set|unset|add|attach|detach|associate|disassociate|start|stop|restart|reboot|run-instances|run-task|scale|resize|promote|rollback|reset|restore|import|register|deregister|purge|enable|disable|invoke|publish|send|apply|patch|replace|move|migrate|submit|up|swap|batch-write|batch-delete|authorize|revoke|tag|untag|upload|rm|mv|cp|sync|execute|failover|cancel)(-|$)/;
const NUAGE_LOCAL = /^(aws (configure|sso|eks update-kubeconfig)|gcloud (config|auth|components|init)|az (login|logout|account|config|configure|extension|upgrade))\b/;
// Mots de aws, gcloud ou az qui ne sont ni des options ni leurs valeurs : service, verbe, ressource.
export const motsNuage = (args) => args.filter((a, i) => !a.startsWith('-') && (!/^--?\w[^=]*$/.test(args[i - 1] ?? '') || NUAGE_DRAPEAU.test(args[i - 1])));
function changeNuage(nom, args) {
  const mots = motsNuage(args);
  if (NUAGE_LOCAL.test([nom, ...mots].join(' '))) return false;
  const verbe = mots.slice(nom === 'aws' ? 1 : 0).find((m) => NUAGE_LIT.test(m) || NUAGE_CHANGE.test(m)); // aws : le premier mot est le service
  return verbe !== undefined && !NUAGE_LIT.test(verbe);
}

// gcloud compute ssh ou scp : { sous, mots (sans options ni leurs valeurs), avant (options et mots avant « -- »), apres (pour ssh) }, ou null.
const GCLOUD_VALEUR = parmi('--zone --project --account --configuration --format --verbosity --flatten --impersonate-service-account --billing-project --flags-file --trace-token --access-token-file --command --container --ssh-flag --scp-flag --ssh-key-file --strict-host-key-checking --port --ssh-key-expiration --ssh-key-expire-after --network --region --dest-group --zone-filter');
export function lireGcloudCompute(args) {
  const fin = args.indexOf('--'); const avant = fin < 0 ? args : args.slice(0, fin);
  const mots = avant.filter((a, i) => !/^-./.test(a) && !(GCLOUD_VALEUR(avant[i - 1] ?? '') && !avant[i - 1].includes('=')));
  const k = /^(alpha|beta)$/.test(mots[0]) ? 1 : 0;
  if (mots[k] !== 'compute' || !/^(ssh|scp)$/.test(mots[k + 1])) return null;
  return { sous: mots[k + 1], mots: mots.slice(k + 2), avant, apres: fin < 0 ? [] : args.slice(fin + 1) };
}

// make, just, task, rake : la recette n'est pas lue, seul le nom de la cible est jugé.
const CIBLE_VALEUR = parmi('-C --directory -f --file --makefile -I -d --dir -t --taskfile --justfile --working-directory');
const MOT_BASE = /(^|[^a-z])(db|bdd|base|databases?|postgres(ql)?|pg|mysql|mariadb|sqlite|mongo(db)?|redis|schema|prisma)(?![a-z])|db(?![a-z])|(^|[^a-z])db(?=drop|reset|migrate|seed)/;
export function classerCibles(nom, args) {
  if (!/^(make|gmake|just|task|rake)$/.test(nom) || args.some((a) => /^(-n|--dry-run|--just-print|--list|--summary)$/.test(a))) return [];
  const cibles = args.filter((a, i) => !a.startsWith('-') && !a.includes('=') && !CIBLE_VALEUR(args[i - 1])).map((c) => c.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase());
  const quoi = `cible ${nom} dont le nom annonce`;
  return cibles.flatMap((c) => [
    ...(/deploy|release|publish|(^|[^a-z])prod(uction)?(?![a-z])/.test(c) ? [['deploiement', `${quoi} un déploiement ou une publication`]] : []),
    ...(/push/.test(c) ? [['push', `${quoi} un envoi`]] : []),
    ...(MOT_BASE.test(c) && /drop|reset/.test(c) ? [['base-suppression', `${quoi} une remise à zéro de la base`]] : []),
    ...(!/status/.test(c) && (/(^|[^a-z])(migrate|migrations)(?![a-z])/.test(c) || (MOT_BASE.test(c) && /migrate|seed/.test(c))) ? [['base-modification', `${quoi} une modification de la base`]] : []),
  ]);
}

const KUBECTL = parmi('apply create delete replace patch scale autoscale edit set drain cordon uncordon taint annotate label expose run');
const VERCEL_LECTURE = parmi('dev build env ls list link logs login logout whoami inspect pull project projects teams switch help domains dns certs git init');
const KUBECTL_VALEUR = parmi('-n --namespace --context --kubeconfig --cluster --user -s --server');
// Options de npm, pnpm, yarn et bun suivies d'une valeur.
export const GESTIONNAIRE_VALEUR = parmi('--prefix -C --dir --cwd -w --workspace --filter -F --loglevel --reporter --config --registry --userconfig --cache --tag --access --otp');
function publiePaquet(nom, args) {
  const valeur = nom === 'pnpm' ? (a) => a !== '-w' && GESTIONNAIRE_VALEUR(a) : GESTIONNAIRE_VALEUR;
  let mots = args.slice(finOptions(args, valeur));
  if (nom === 'yarn' && mots[0] === 'workspace') mots = mots.slice(2);
  if (nom === 'yarn' && mots[0] === 'workspaces') mots = mots.slice(Math.max(0, mots.indexOf('npm')));
  if (nom === 'yarn' && mots[0] === 'npm') mots = mots.slice(1);
  return /^(un)?publish$/.test(mots[0]);
}

// Copie dont la destination est une autre machine : hote:chemin, hote::module, rsync://hote. Sous Windows, « c: » est un disque.
const COPIE_VALEUR = { scp: /^-[a-zA-Z0-9]*[cDFiJloPSX]$/, rsync: /^(-[a-zA-Z]*[efBTM]|--(rsh|rsync-path|exclude|include|filter|exclude-from|include-from|files-from|log-file|bwlimit|port|password-file|timeout|partial-dir|temp-dir|backup-dir|suffix|chmod|chown|out-format|info|max-size|min-size|link-dest|compare-dest|copy-dest))$/ };
export const estDistant = (mot) => /^(rsync|scp):\/\/|^\[[\da-f:.]+\]:|^[^/\\:]+:/i.test(mot) && !(process.platform === 'win32' && /^[a-z]:/i.test(mot));
function copieAilleurs(nom, args) {
  const mots = args.filter((a, i) => !/^-./.test(a) && !COPIE_VALEUR[nom].test(args[i - 1] ?? ''));
  if (mots.length < 2 || (nom === 'rsync' && args.some((a) => /^-[a-zA-Z]*n/.test(a)))) return false;
  const cible = mots.at(-1);
  // scp ne sert qu'entre machines : si aucune source n'est ailleurs, une destination inconnue l'est.
  return estDistant(cible) || (nom === 'scp' && /^[$`]/.test(cible) && !mots.slice(0, -1).some((m) => estDistant(m) || /^[$`]/.test(m)));
}

const FICHIER_DEPLOIEMENT = /(^|[-_.])deploy([-_.]|$)/i;
const ESSAI = /^--dry-?run(=(client|server|true))?$/;
export const INTERPRETES = /^(node|nodejs|deno|bun|tsx|ts-node|python[\d.]*|py|ruby|perl|php|bash|sh|zsh|dash|ksh|ash|fish)$/;

function deploie(nom, args, signature, positionnels) {
  if (args.some((a) => ESSAI.test(a))) return false;
  if (nom === 'vercel') return !args.some((a) => /^(--version|-v|--help|-h)$/.test(a)) && !VERCEL_LECTURE(positionnels[0]);
  if (nom === 'kubectl' || nom === 'oc') {
    const [verbe, objet] = args.slice(finOptions(args, KUBECTL_VALEUR));
    return KUBECTL(verbe) || (verbe === 'rollout' && /^(restart|undo|pause|resume)$/.test(objet));
  }
  // Exécution d'un fichier nommé deploy : ./deploy.sh, bash scripts/deploy-prod.sh, bun run scripts/deploy.ts
  if (FICHIER_DEPLOIEMENT.test(nom)) return true;
  const fichier = positionnels[positionnels[0] === 'run' ? 1 : 0] ?? '';
  if ((INTERPRETES.test(nom) || nom === 'source' || nom === '.') && FICHIER_DEPLOIEMENT.test(fichier.split(/[\\/]/).at(-1)) && !/\s/.test(fichier)) return true;
  const gcloud = nom === 'gcloud' && lireGcloudCompute(args);
  if (gcloud?.sous === 'scp') return copieAilleurs('scp', gcloud.mots); // gcloud compute scp dist vm:/app
  if (/^(aws|gcloud|az)$/.test(nom)) return changeNuage(nom, args);
  if (nom === 'semantic-release') return !args.some((a) => /^(-d|-v|--version|-h)$/.test(a));
  if (nom === 'ansible-playbook') return !args.some((a) => /^(-C|--check|--syntax-check|--list-\w+|--version)$/.test(a));
  if (/^(npm|pnpm|yarn|bun)$/.test(nom)) return publiePaquet(nom, args);
  if (nom === 'scp' || nom === 'rsync') return copieAilleurs(nom, args);
  if (nom === 'quarkus' && args[0] === 'image' && args.some((a) => /^--push(=true)?$/.test(a))) return true;
  if (signature.startsWith('docker ') && /^docker (compose |buildx |image )?(build|bake)\b/.test(signature) && args.some((a) => /^--push(=true)?$/.test(a))) return true;
  if (!ARGUMENTS_LIBRES(nom) && args.filter((a) => !a.startsWith('-')).slice(0, 2).some((m) => SOUS_COMMANDE.test(m) && !/^-/.test(args[args.indexOf(m) - 1] ?? ''))) return true;
  return DEPLOIE.some((r) => r.test(signature));
}

function classerGit(args) {
  const { sous, reste } = lireGit(args);
  const aBlanc = reste.some((a, i) => (a === '--dry-run' || /^-[a-np-z46]*n/.test(a)) && !/^-[a-z46]*o$/.test(reste[i - 1] ?? '')) && !reste.includes('--no-dry-run');
  if (/^(push|lfs)$/.test(sous) && aBlanc) return [];
  if (sous === 'push') {
    const force = reste.some((a, i) => /^--(forc|mir)/.test(a) || /^-[a-np-z46]*f/.test(a) || (/^\+./.test(a) && reste[i - 1] !== '-o'));
    return [...(force ? [['push-force', 'git push qui réécrit l\'historique distant']] : []), ['push', 'git push vers le dépôt distant']];
  }
  if (sous === 'send-pack' || (/^(subtree|lfs)$/.test(sous) && reste[0] === 'push')) return [['push', `git ${sous} vers le dépôt distant`]];
  return [];
}

// Rend les familles touchées, la plus grave d'abord : [[famille, ce qui est fait], …].
export function classer(nomRecu, args, appel, entreeFichier) {
  const nom = outilJava(nomRecu);
  if (args.at(-1) === '--help' && !args.includes('--')) return [];
  if (nom === 'git') return classerGit(args);
  if (CLIENTS(nom)) { const r = classerSql(nom, args, appel, entreeFichier); return r ? [r] : []; }
  if (nom === 'sftp' && (args.some((a) => /^-[a-zA-Z0-9]*b/.test(a)) || appel.entree || appel.entreeInconnue)) return [['deploiement', 'commandes sftp envoyées à une autre machine']];
  const docker = lireDocker(nom, args);
  const demandes = objectifs(nom, args);
  const base = docker ? ['docker', ...(docker.compose ? ['compose'] : []), docker.sous, ...docker.reste] : [nom, ...args];
  const positionnels = demandes ?? base.slice(1).filter((a) => !a.startsWith('-'));
  const signature = [base[0], ...positionnels].join(' ');
  if (/^wrangler (.* )?d1 execute\b/.test(signature)) { const r = classerSql(nom, args, appel, entreeFichier); if (r) return [r]; }
  const baseJava = familleBase(nom, args, demandes);
  const resultat = /^(mvn|gradle|java|quarkus|export)$/.test(nom) ? effetsProprietes(args) : [];
  const options = (...tests) => args.some((a) => tests.some((t) => t(a)));
  const longue = (option) => (a) => a === option || a.startsWith(`${option}=`);
  if ((docker?.compose && docker.sous === 'down' && options(longue('--volumes'), court('v')))
    || (docker && !docker.compose && ((docker.sous === 'volume' && /^(rm|remove|prune)$/.test(docker.reste[0])) || (docker.sous === 'system' && docker.reste[0] === 'prune' && options(longue('--volumes')))))) {
    resultat.push(['base-suppression', 'suppression de volumes Docker, où sont souvent les bases']);
  } else if (baseJava === 'base-suppression' || BASE_DETRUITE.some((r) => r.test(signature)) || (/^prisma (.* )?db push\b/.test(signature) && options(longue('--force-reset'), longue('--accept-data-loss')))
    || (nom === 'pg_restore' && options(longue('--clean'), court('c'))) || (nom === 'mongorestore' && options(longue('--drop')))) {
    resultat.push(['base-suppression', `commande ${nom} qui supprime ou recrée la base`]);
  } else if (baseJava || BASE_MODIFIEE.some((r) => r.test(signature))) resultat.push(['base-modification', `commande ${nom} qui modifie la base`]);
  if (/^(gh|glab) ((pr|mr) merge|repo (delete|sync)|release (create|delete|upload))\b/.test(signature)) resultat.push(['push', `commande ${nom} qui modifie le dépôt distant`]);
  if (livreJava(nom, demandes, args) || deploie(nom, demandes ?? args, signature, positionnels)) resultat.push(['deploiement', `commande ${nom} qui déploie, publie ou modifie un service en ligne`]);
  return resultat;
}
