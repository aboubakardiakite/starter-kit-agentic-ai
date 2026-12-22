// Quels arguments d'un programme désignent des fichiers, et lesquels il peut modifier. Aucun accès disque.
import { citePersonnel, nomModele } from './chemins.mjs';
import { sansFichiersUtilises } from './java.mjs';
import { developperAccolades } from './motifs.mjs';
import { CLIENTS, INTERPRETES, finOptions, lireGit, motsNuage, parmi } from './programmes.mjs';

// Programmes qui affichent leurs arguments, ou ne regardent que les noms et les droits des fichiers.
const SANS_CONTENU = parmi('echo printf write-output write-host export declare typeset local readonly unset set alias type which where man basename dirname ls dir tree stat test [ [[ realpath readlink du mkdir chmod chown exit return true false kill sleep ps : test-path get-childitem gci');
const TYPE_WINDOWS = /[\\/]/; // « type » affiche un fichier sous Windows, et décrit une commande ailleurs
const GIT_SANS_CONTENU = parmi('check-ignore check-attr ls-files status config');
// Premier argument = motif ou script, pas un fichier. Options suivies d'une valeur qui n'est pas un fichier non plus.
const VALEURS_GREP = parmi('-e -A -B -C -m -g -t -T -d --regexp --glob --type --include --exclude --exclude-dir --max-count');
const FILTRES = {
  ...Object.fromEntries('grep egrep fgrep zgrep rg ag ack select-string findstr'.split(' ').map((n) => [n, VALEURS_GREP])),
  ...Object.fromEntries('sed gsed perl'.split(' ').map((n) => [n, parmi('-e --expression')])),
  ...Object.fromEntries('awk gawk mawk jq yq'.split(' ').map((n) => [n, parmi('-F -v --indent')])),
};
const SCRIPT_DONNE = /^(-e|-f|--regexp|--file|--expression|--from-file)(=|$)|^-[a-zA-Z]*[ef]$/;
// Options dont la valeur est une exclusion, ou un fichier chargé sans être montré ; pour git et gh, aussi un texte.
const OPTION_NEUTRE = /^--(env-file(-if-exists)?|kubeconfig|userconfig|netrc-file|[\w-]*(exclude|ignore)[\w-]*)$/;
const OPTION_TEXTE = /^--(message|title|body|notes|subject|author|grep|format|pretty|trailer)$/;
const FORGES = /^(git|gh|glab)$/;
const optionNeutre = (nom, option) => OPTION_NEUTRE.test(option) || (FORGES.test(nom) && OPTION_TEXTE.test(option));
const TEXTE_GIT = /^-[a-zA-Z]*m$/;
const TEXTE_GH = parmi('-t -b -n');
const EXCLU_GIT = /^:(!|\^|\(exclude)/;

const sansLien = (t) => (/^(?!file:)\w+:\/\//.test(t) ? [] : [t]);
// Un mot peut contenir un chemin : --file=x, if=x, -fx, @x, hote:x, ./x:/app/x
function morceaux(mot) {
  if (mot.length > 4096) return mot.split(/[=:@]/).filter((m) => m && m.length <= 4096); // trop long pour un chemin, pas ses morceaux
  const liste = [mot];
  const egal = mot.indexOf('=');
  if (egal > 0) liste.push(mot.slice(egal + 1));
  if (/^-[a-zA-Z]./.test(mot)) liste.push(mot.slice(2));
  for (const m of liste.slice()) { const at = m.lastIndexOf('@'); if (at >= 0) liste.push(m.slice(at + 1)); }
  for (const m of liste.slice()) if (m.includes(':') && !m.includes('://')) liste.push(...m.split(':'));
  return [...new Set(liste)].filter((m) => m && m !== '-').flatMap(sansLien);
}

// Textes entre guillemets d'un code donné en ligne : node -e "readFileSync('.env')"
const citations = (code) => [...code.matchAll(/['"`]([^'"`\n]+)['"`]/g)].map((m) => m[1]);
const estCode = (mot) => /['"`(]/.test(mot);

// Points de départ de find, présence d'un filtre autre que le type et la profondeur, et noms cherchés (-name sans négation).
// Avec -o, -or, -prune ou « , », un nom ne limite plus ce qui est trouvé : noms est vide.
export function lireFind(args) {
  const debut = finOptions(args, () => false);
  let fin = debut;
  while (fin < args.length && !/^[-!(]/.test(args[fin])) fin += 1;
  const explicites = args.slice(debut, fin);
  const lance = args.findIndex((a) => /^-(exec|execdir|ok|okdir)$/.test(a)); // les options du programme lancé ne comptent pas
  const alternative = args.slice(0, lance < 0 ? args.length : lance).some((a) => /^(-o|-or|-prune|,)$/.test(a));
  const noms = alternative ? [] : args.filter((a, i) => /^-i?name$/.test(args[i - 1]) && !/^(!|-not)$/.test(args[i - 2]));
  return { explicites, departs: explicites.length ? explicites : ['.'], noms, filtre: args.some((a) => /^-(i?name|i?path|i?wholename|i?regex|size|empty|newer\w*|[acm]time|[acm]min|perm|user|group)$/.test(a)) };
}

function argumentsFind(args) {
  const { explicites } = lireFind(args);
  if (!args.some((a) => /^-(exec|execdir|ok|okdir|delete|fprint)/.test(a))) return explicites;
  return [...explicites, ...args.filter((a, i) => /^-(i?name|i?path|i?wholename)$/.test(args[i - 1]) && !/^(!|-not)$/.test(args[i - 2]))];
}

// Commande donnée à rsync par -e ou --rsh : elle est exécutée.
const RSYNC_COMMANDE = /^(-[a-zA-Z]*e|--rsh)$/;
export const commandeRsync = (args) => args.find((a) => a.startsWith('--rsh='))?.slice(6) ?? args.find((_, i) => RSYNC_COMMANDE.test(args[i - 1] ?? ''));

// Un fichier d'identifiants personnel donné à un conteneur sert à l'outil qu'il contient : docker run -v ~/.npmrc:/root/.npmrc node npm ci
const MONTAGE = /^(-v|--(volume|mount|secret))$/;
// S'il y change de nom, il compte : docker run -v ~/.npmrc:/x alpine cat /x
function sansPersonnels(valeur) {
  const parts = valeur.split(/([:,=])/); const cible = parts.filter((m) => /[\\/]/.test(m)).at(-1);
  return cible && citePersonnel(cible) ? parts.filter((m) => !citePersonnel(m)).join('') : valeur;
}
const sansMontages = (args) => args.map((a, i) => (MONTAGE.test(args[i - 1] ?? '') || MONTAGE.test(a.split('=', 1)[0]) ? sansPersonnels(a) : a));

// Retire les valeurs utilisées sans être affichées : clé d'identité de ssh, réglages de Maven, commande de rsync (jugée à part).
const MAGASIN = /^--?(ks|(src|dest)?keystore)$/; // keytool, jarsigner, apksigner
const MAGASIN_JAVA = /^-D[\w.-]*(key|trust)-?store[\w.-]*=/i; // -Djavax.net.ssl.trustStore=x.jks
function sansValeursNeutres(nom, argsRecus) {
  const args = argsRecus.filter((a, i) => !MAGASIN.test(argsRecus[i - 1] ?? '') && !MAGASIN_JAVA.test(a));
  if (/^(ssh|scp|sftp)$/.test(nom)) return args.filter((a, i) => args[i - 1] !== '-i' && !/^-i./.test(a) && !/^(-o)?IdentityFile[= ]/i.test(a));
  if (nom === 'rsync') return args.filter((a, i) => !RSYNC_COMMANDE.test(args[i - 1] ?? '') && !a.startsWith('--rsh='));
  if (/^(docker|podman)$/.test(nom)) return sansMontages(args);
  return sansFichiersUtilises(nom, args);
}

// Destination d'une copie dont l'unique source est un modèle : cp .env.example .env
export function creeDepuisModele(nom, args) {
  const mots = args.filter((a) => !/^-./.test(a));
  return /^(cp|copy|copy-item|mv|move|move-item)$/.test(nom) && mots.length === 2 && nomModele(mots[0]) ? mots[1] : null;
}

// Programmes dont la sortie remplace un fichier : un script écrit puis lancé par la même commande ne peut pas être lu d'avance.
export const ecritFichier = (nom) => COPIES(nom) || DEPLACEMENTS(nom) || /^(tee|g?sed|perl|curl|wget|dd)$/.test(nom);

// Mots qui peuvent désigner un fichier lu, écrit ou supprimé.
export function fichiersCites(nom, argsRecus, entree = '') {
  const args = sansValeursNeutres(nom, argsRecus);
  if (nom === 'type' ? !args.some((a) => TYPE_WINDOWS.test(a) || /^\./.test(a)) : SANS_CONTENU(nom)) return [];
  if (nom === 'find') return argumentsFind(args);
  let suite = args; let filtre = Object.hasOwn(FILTRES, nom) ? FILTRES[nom] : null;
  if (nom === 'git') {
    const { sous, reste } = lireGit(args);
    if (GIT_SANS_CONTENU(sous) || (sous === 'rm' && reste.includes('--cached'))) return [];
    suite = reste;
    if (sous === 'grep') filtre = VALEURS_GREP;
  }
  const interprete = INTERPRETES.test(nom);
  const resultat = interprete ? citations(entree) : [];
  let motifAttendu = Boolean(filtre) && !suite.some((a) => SCRIPT_DONNE.test(a));
  for (let i = 0; i < suite.length; i += 1) {
    const a = suite[i];
    if (a.startsWith('-') && a !== '-') {
      const [option] = a.split('=', 1);
      if (optionNeutre(nom, option)) { if (!a.includes('=')) i += 1; continue; }
      if (filtre?.(a) || (nom === 'git' && TEXTE_GIT.test(a)) || (/^(gh|glab)$/.test(nom) && TEXTE_GH(a))) { i += 1; continue; }
    } else if (motifAttendu) { motifAttendu = false; if (nom !== 'perl' || estCode(a)) continue; }
    if (nom === 'git' && EXCLU_GIT.test(a)) continue;
    resultat.push(...(interprete && estCode(a) ? citations(a) : developperAccolades(a).flatMap(morceaux)));
  }
  return resultat;
}

const LECTEURS = parmi('cat less more head tail bat grep egrep fgrep zgrep rg ag ack jq wc file diff cmp sort uniq cut nl tac xxd od hexdump base64 column comm awk gawk mawk md5sum shasum sha1sum sha256sum type get-content gc select-string findstr source . find cd');
const EN_PLACE = /^(-[a-zA-Z]*i|--in-?place)/;
const COPIES = parmi('cp copy copy-item install ln scp rsync');
const DEPLACEMENTS = parmi('mv move move-item ren rename-item');
const GIT_MODIFIE = parmi('checkout restore rm mv clean');
const CODE_MODIFIE = /write|append|unlink|\brm|remove|rename|copy|dump|open\([^)]*,\s*['"][wa]/i;
const nomFinal = (c) => c.split(/[\\/]/).filter(Boolean).at(-1) ?? '';

// Mots désignant des fichiers que le programme peut modifier. Un programme inconnu est supposé modifier ses arguments.
export function fichiersModifies(nom, argsRecus, entree = '') {
  const args = sansValeursNeutres(nom, argsRecus);
  if (LECTEURS(nom)) return [];
  if (nom === 'curl') return args.filter((a, i) => /^(-o|--output)$/.test(args[i - 1]));
  if (/^(g?sed|yq|perl)$/.test(nom) && !args.some((a) => EN_PLACE.test(a))) return [];
  if (nom === 'git' && !GIT_MODIFIE(lireGit(args).sous)) return [];
  const positionnels = args.filter((a, i) => !/^-./.test(a) && !optionNeutre(nom, args[i - 1] ?? ''));
  if (COPIES(nom) || DEPLACEMENTS(nom)) {
    const k = args.findIndex((a) => /^(-t|--target-directory)(=|$)/.test(a));
    const cible = k < 0 ? positionnels.at(-1) : args[k].split('=')[1] ?? args[k + 1];
    if (cible === undefined) return [];
    const sources = positionnels.filter((a) => a !== cible);
    return [cible, ...sources.map((s) => `${cible}/${nomFinal(s)}`), ...(DEPLACEMENTS(nom) ? sources : [])];
  }
  if (INTERPRETES.test(nom) && nom !== 'perl') {
    const code = [...args.filter(estCode), entree].filter((c) => CODE_MODIFIE.test(c)).flatMap(citations);
    return [...code, ...positionnels.filter((a) => !estCode(a)).slice(1)];
  }
  return fichiersCites(nom, args);
}
export const deplaceSesSources = DEPLACEMENTS;

// --- Clés affichées par une variable ---

const SEGMENT_SECRET = parmi('key keys apikey token secret secrets password passwd passphrase pass pwd mdp credential credentials');
const COMPTEUR = /^(n|nb|num|tests?|total|count|all|fail|failed)$/;
const SUFFIXE_ANODIN = parmi('file path dir count length size');
// Comparaison par segment : API_KEY et apiKey, pas MONKEY ni KEYBOARD_LAYOUT.
export function nomDeCle(nom) {
  const segments = nom.replace(/([a-z\d])([A-Z])/g, '$1_$2').toLowerCase().split(/[_\d]+/).filter(Boolean);
  if (/^(keys?|PWD|pwd)$/.test(nom) || SUFFIXE_ANODIN(segments.at(-1))) return false; // boucle « for key in », dossier courant
  // « pass » seul est surtout un compteur de tests : il lui faut un voisin, comme DB_PASS.
  return segments.some((s) => SEGMENT_SECRET(s) && (s !== 'pass' || segments.some((x) => x !== 'pass' && !COMPTEUR.test(x))));
}

// Variables dont un programme d'affichage montrerait la valeur. ${#X} et ${X:+x} ne la montrent pas.
export function variablesAffichees(nom, args) {
  if (nom === 'printenv') return args.filter((a) => !a.startsWith('-'));
  if (!/^(echo|printf|write-output|write-host)$/.test(nom)) return [];
  return args.flatMap((a) => [...a.matchAll(/\$(?:env:(\w+)|([A-Za-z_]\w*)|\{!?([A-Za-z_]\w*)([^}]*)\})/gi)])
    .filter((m) => !/^:?\+/.test(m[4] ?? '')).map((m) => m[1] ?? m[2] ?? m[3]);
}

// Commandes dont la sortie est une clé : [programme et mots sans les options, options exigées]. Une option placée avant le service,
// entre le verbe et la ressource ou à la fin ne change rien.
const DONNE_UNE_CLE = [
  [/^gh auth token\b/], [/^gh auth status\b/, (a) => /^(--show-token|-t)(=|$)/.test(a)], [/^gcloud auth (application-default )?print-(access|identity)-token\b/], [/^gcloud secrets versions access\b/],
  [/^aws secretsmanager get-secret-value\b/], [/^aws ssm get-parameters?\b/, (a) => /^--with-decryption(=true)?$/.test(a)], [/^aws configure get \S*(secret|token)/], [/^vault (kv get|read)\b/], [/^git credential fill\b/],
];
const GLOBALES = /^(--?(profile|region|n|namespace|context|project|account|kubeconfig|address|C|c))$/;
// kubectl get secret : le premier type demandé, ou un type/nom, avec une sortie qui montre les données.
const KUBE_VALEUR = parmi('-n --namespace --context --kubeconfig --cluster --user -s --server -o --output -l --selector -L --label-columns --field-selector --sort-by --template -c --chunk-size --request-timeout --token --as --as-group --as-uid --certificate-authority --client-certificate --client-key --tls-server-name --cache-dir --log-file -v --v --vmodule --username --password --profile --profile-output --subresource --raw -f --filename -k --kustomize');
const SECRET_KUBE = /^((\S+,)?secrets?(\.v1\.?)?(,\S+)?(\/\S*)?)$/i;
const SORTIE_DONNEES = /^(json|yaml|jsonpath|go-template|custom-columns|template)/;
function sortieKube(args) {
  return args.some((a, i) => {
    const m = /^(-o|--output)(?:=(.*))?$/.exec(a) ?? /^-o(.+)$/.exec(a);
    return m && SORTIE_DONNEES.test((m[1] === '-o' || m[1] === '--output' ? m[2] ?? args[i + 1] : m[1]) ?? '');
  });
}
// Mots qui ne sont pas des options : sans leurs valeurs (prendValeur), ou toutes les options prises pour des drapeaux.
const sansOptions = (args, prendValeur) => args.filter((a, i) => !/^-./.test(a) && !(prendValeur(args[i - 1] ?? '') && !(args[i - 1] ?? '').includes('=')));
export function donneUneCle(nom, args) {
  if (nom === 'kubectl' || nom === 'oc') {
    const mots = sansOptions(args, KUBE_VALEUR);
    return mots[0] === 'get' && sortieKube(args) && (SECRET_KUBE.test(mots[1] ?? '') || mots.slice(1).some((m) => /^secrets?(\.v1\.?)?\//i.test(m)));
  }
  const lectures = nom === 'git' ? [[lireGit(args).sous, ...lireGit(args).reste]]
    : [/^(aws|gcloud|az)$/.test(nom) ? motsNuage(args) : sansOptions(args, (a) => GLOBALES.test(a)), sansOptions(args, () => false)];
  return lectures.some((mots) => DONNE_UNE_CLE.some(([r, option]) => r.test([nom, ...mots].join(' ')) && (!option || args.some(option))));
}

// --- Programmes qui ne font que lire ou afficher ---

const AFFICHEURS = parmi('cat less more head tail bat grep egrep fgrep zgrep rg ag ack jq wc file diff cmp sort uniq cut nl tac echo printf write-output write-host ls dir tree stat test [ [[ basename dirname realpath readlink du which type where man get-content gc select-string findstr');
const GIT_LECTURE = parmi('commit log grep show diff status blame ls-files add tag shortlog');
export function neFaitQueLire(nom, args) {
  if (nom === 'git') return GIT_LECTURE(lireGit(args).sous);
  if (nom === 'find') return !args.some((a) => /^-(exec|execdir|ok|okdir|delete|fprint)/.test(a));
  if (/^g?sed$/.test(nom)) return !args.some((a) => EN_PLACE.test(a));
  return AFFICHEURS(nom);
}

// Commande envoyée par ssh qui laisse l'autre machine telle quelle. Tout ce qui n'est pas reconnu ici compte comme un changement.
const CONSULTE = parmi('cd pwd true false : exit sleep export set ps top htop df free uptime uname whoami id printenv journalctl last w who ss netstat lsof ping nproc lscpu lsblk md5sum sha256sum shasum zcat zgrep vmstat iostat for while');
const CONSULTE_SOUS = [
  /^systemctl (status|is-active|is-enabled|is-failed|list-\S+|show|cat)\b/, /^service \S+ status$/, /^(docker|podman) (ps|logs|images|inspect|stats|top|version|info|port|diff|(image|container|volume|network) (ls|list|inspect))\b/, /^(docker compose|docker-compose) (ps|logs|config|ls|images|top|version)\b/,
  /^kubectl (get|describe|logs|top|version|explain|api-resources|cluster-info|rollout (status|history))\b/, /^git (log|show|diff|status|blame|ls-files|grep|shortlog|rev-parse|describe|remote( -v)?$)/, /^(hostname|date)( [+-]\S+)?$/, /^ip (a|addr|r|route|link)( show)?$/, /^npm (ls|list|outdated|view)\b/, /^pm2 (list|ls|status|logs|show|describe)\b/,
];
const CURL_ECRIT = /^(-[a-zA-Z]*[XdFToOK]|--(request|data|form|upload|output|remote-name|json|config))/;
export function consulte(nom, args) {
  if (args.length === 1 && /^(--?version|-v|-V|--help|version)$/.test(args[0])) return true;
  if (nom === 'git') return CONSULTE_SOUS.some((r) => r.test(['git', lireGit(args).sous, ...lireGit(args).reste].join(' ')));
  if (nom === 'curl') return !args.some((a) => CURL_ECRIT.test(a));
  if (/^[gm]?awk$/.test(nom)) return !/system|getline|[|>]/.test(args.join(' '));
  // Un client SQL a ses propres règles, qui demandent déjà pour une requête inconnue ou qui modifie.
  return CONSULTE(nom) || CLIENTS(nom) || neFaitQueLire(nom, args) || CONSULTE_SOUS.some((r) => r.test([nom, ...args.filter((a, i) => i > 0 || !a.startsWith('-'))].join(' ')));
}
