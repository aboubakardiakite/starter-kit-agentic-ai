// Ce que devient la sortie d'une commande, d'après les destinations `vers` données par decouper(). Aucune lecture du texte brut, aucun accès disque.
import { fichiersCites, neFaitQueLire, variablesAffichees } from './contenus.mjs';
import { parmi } from './programmes.mjs';

const AFFICHE_FLUX = parmi('tr column base64 xxd od hexdump rev fold fmt tee');
const CHERCHE = parmi('grep egrep fgrep zgrep rg ag ack wc ls stat file basename dirname du');
const SANS_ENTREE = parmi('echo printf ls test [ [[ true false : sleep exit'); // dans un groupe, ils ne lisent pas le tube
const MUETS = parmi('test [ [['); // reçoivent un texte sans jamais l'afficher
const REPETE = parmi('echo printf xargs'); // xargs seul lance echo
const LIT_VARIABLE = parmi('read mapfile readarray');
const ETAPES_MAX = 40;

const affiche = (nom, args) => AFFICHE_FLUX(nom) || (/^[gm]?awk$/.test(nom) ? !/system|getline|\|/.test(args.join(' ')) : neFaitQueLire(nom, args));
const compte = (nom, args) => nom === 'wc' || (CHERCHE(nom) && args.some((a) => /^(-[a-zA-Z]*[cq][a-zA-Z]*|--count|--quiet)$/.test(a)));

const ECRAN = { montre: true }; const PROGRAMME = { transmis: true }; const INCONNU = { transmis: true, inconnu: true };
const unir = (suites) => suites.reduce((a, b) => ({
  transmis: a.transmis || b.transmis, recherche: a.recherche || b.recherche, rouvre: a.rouvre || b.rouvre, montre: a.montre || b.montre, inconnu: a.inconnu || b.inconnu,
}), {});

/**
 * Rend suivre(appel) pour les appels d'une même commande :
 * transmis : un autre programme, une variable ou une boucle reçoit la sortie, son texte compte donc encore ; recherche : xargs l'a donnée à un programme de recherche ;
 * suivre.depasse : la chaîne est trop longue pour être suivie.
 * rouvre : lue par `read` ou placée parmi les fichiers d'une commande ; montre : elle finit à l'écran ou dans un fichier ; inconnu : on ne sait pas où elle va.
 */
export function creerSuivi(appels) {
  const vues = new Map(); const montrees = new Map(); let afficheurs = null; let etapes = 0;

  const suivre = (appel) => unir(appel.vers.map(destination));

  // La variable est-elle affichée quelque part ?
  function variableMontree(nom) {
    if (montrees.has(nom)) return montrees.get(nom);
    montrees.set(nom, false); // P=$(echo $P)
    if (!afficheurs) {
      afficheurs = new Map();
      for (const a of appels) for (const v of new Set(variablesAffichees(a.mots[0].toLowerCase(), a.mots.slice(1)))) afficheurs.set(v, [...(afficheurs.get(v) ?? []), a]);
    }
    const montre = (afficheurs.get(nom) ?? []).some((a) => suivre(a).montre);
    montrees.set(nom, montre);
    return montre;
  }

  function recu({ appel, xargs }, genre) {
    const nom = appel.mots[0].toLowerCase(); const args = appel.mots.slice(1);
    if (/[$`]/.test(nom) || args.some((a) => a.startsWith('>('))) return INCONNU;
    if (LIT_VARIABLE(nom)) return { transmis: true, rouvre: true, montre: [...args, 'REPLY'].some((a) => /^\w+$/.test(a) && variableMontree(a)) };
    if (genre === 'substitution') {
      const rouvre = fichiersCites(nom, args).some((f) => /\$\(|`/.test(f));
      return { transmis: true, rouvre, montre: !MUETS(nom) && !compte(nom, args) && affiche(nom, args) && suivre(appel).montre };
    }
    if (xargs && !CHERCHE(nom)) return { transmis: true, montre: REPETE(nom) && suivre(appel).montre };
    if (!xargs && SANS_ENTREE(nom)) return {};
    if (!affiche(nom, args)) return PROGRAMME;
    const suite = suivre(appel);
    const montre = !compte(nom, args) && (suite.montre || (nom === 'tee' && args.some((a) => !a.startsWith('-'))));
    return { ...suite, montre, recherche: suite.recherche || xargs };
  }

  function destination(d) {
    if (d.genre === 'terminal' || d.genre === 'fichier') return ECRAN;
    if (etapes >= ETAPES_MAX) { suivre.depasse = true; return INCONNU; }
    if (d.genre === 'inconnue') return INCONNU;
    if (vues.has(d)) return vues.get(d);
    vues.set(d, {}); etapes += 1;
    const suite = d.lecteurs ? unir(d.lecteurs.map((l) => recu(l, d.genre))) : { transmis: true, montre: variableMontree(d.variable) };
    etapes -= 1; vues.set(d, suite);
    return suite;
  }
  return suivre;
}
