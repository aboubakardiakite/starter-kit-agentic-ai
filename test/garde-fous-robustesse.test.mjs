// Suite de garde-fous.test.mjs, à part pour que les deux fichiers tournent en parallèle.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { init, planifier, verifier } from '../skill/scripts/agentkit.mjs';
import * as scan from '../skill/scripts/scan.mjs';
import { TOUS, CLAUDE, COPILOT, CODEX, GARDE, POLITIQUE, PAQUET, projet, lire, json, existe, regler, poser, equiper, kit, familles, decision, parShell, hookCodex, modifier, TEMOIN, gitc, cloner, TEMOIN_DE, ecrire } from './aide-garde-fous.mjs';
import { SECOURS_MS, chrono } from './duree.mjs';

// --- Tour de correction 4 : des règles prudentes à la place des lecteurs fins ---

const HORS = 'CONTENU-HORS-DU-PROJET'; // ne doit jamais être affiché
const COMMANDES = [['init', '--outils', 'claude,copilot,codex'], ['brouillon'], ['appliquer', '--code', 'abcd1234'], ['verifier']];
const sortie = (s) => s.stdout + s.stderr;
// Remplace un fichier ou un dossier du projet par un lien relatif : Git transporte ce lien dans un clone.
const lier = (r, rel, cible) => { const abs = path.join(r, rel); fs.rmSync(abs, { recursive: true, force: true }); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.symlinkSync(path.relative(path.dirname(abs), path.resolve(r, cible)), abs); };
const pasWindows = { skip: process.platform === 'win32' };

test('lien symbolique sur un fichier ou un dossier du kit : tout s’arrête, rien n’est lu, lancé ni remplacé', pasWindows, () => {
  const cas = {
    '.agentkit/garde/regles.mjs': 'outils/regles.mjs', [POLITIQUE]: 'ailleurs.json', '.agentkit/manifeste.json': '../voisin.txt', '.agentkit/garde/formats.mjs': '../voisin.txt', '.agentkit/garde/ajoute.txt': 'ailleurs.json', '.agentkit/.gitattributes': 'package.json',
    '.agentkit/garde': 'outils', '.agentkit': 'copie',
  };
  for (const [rel, cible] of Object.entries(cas)) {
    const source = equiper();
    fs.cpSync(path.join(source, '.agentkit'), path.join(source, 'copie'), { recursive: true }); fs.cpSync(path.join(source, '.agentkit/garde'), path.join(source, 'outils'), { recursive: true });
    fs.appendFileSync(path.join(source, 'outils/motifs.mjs'), TEMOIN_DE(1)); fs.appendFileSync(path.join(source, 'outils/regles.mjs'), `// ${HORS}\n`); ecrire(source, 'ailleurs.json', `{"${HORS}":1}`);
    lier(source, rel, cible);
    const r = cloner(source); fs.writeFileSync(path.join(r, '../voisin.txt'), `-----${HORS}-----\n`);
    for (const commande of COMMANDES) {
      const s = kit(r, ...commande); const ou = `${rel} ${commande[0]}`;
      assert.equal(s.status, 1, `${ou} ${sortie(s)}`);
      assert.ok(s.stderr.includes(`${rel} est un lien symbolique : le supprimer soi-même, puis relancer.`), `${ou} ${s.stderr}`);
      assert.ok(!sortie(s).includes(HORS), ou);
    }
    assert.equal(fs.lstatSync(path.join(r, rel)).isSymbolicLink(), true, rel);
    assert.equal(existe(r, TEMOIN), false, rel);
    assert.equal(gitc(r, 'status', '--porcelain'), '', `${rel} : une commande a écrit dans le projet`);
  }
});

test('lien qui sort du projet, ou qui vise des secrets : refusé avant toute lecture, pour chaque fichier lu', pasWindows, () => {
  const liens = ['.agentkit/config.json', '.agentkit/agents/relecteur.json', '.agentkit/agents', 'AGENTS.md', 'CLAUDE.md', CLAUDE, CODEX, COPILOT];
  for (const rel of liens) for (const cible of ['../voisin', '.env', '.git/config']) {
    const r = projet({ ...PAQUET, '.env': `A=${HORS}\n` }); init(r, TOUS); fs.appendFileSync(path.join(r, '.git/config'), `# ${HORS}\n`);
    const voisin = path.join(r, '../voisin'); fs.rmSync(voisin, { recursive: true, force: true });
    if (rel.endsWith('agents')) { if (cible !== '../voisin') continue; fs.mkdirSync(voisin); fs.writeFileSync(path.join(voisin, `${HORS}.json`), '{}'); } else fs.writeFileSync(voisin, `${HORS}\n`);
    lier(r, rel, cible);
    for (const commande of ['brouillon', 'verifier']) {
      const s = kit(r, commande);
      assert.equal(s.status, 1, `${rel} ${cible} ${sortie(s)}`);
      // Une définition d'agent illisible est un problème de cet agent, dit avec les autres : verifier garde ses preuves.
      if (rel.endsWith('relecteur.json')) assert.match(sortie(s), /Agent relecteur\.json.*(sort du projet|secrets).*supprimer ce lien soi-même/s, `${rel} ${cible}`);
      else assert.match(s.stderr, /^Erreur : .*(sort du projet|secrets).*supprimer ce lien soi-même/, `${rel} ${cible}`);
      assert.ok(sortie(s).includes(rel), sortie(s)); assert.ok(!sortie(s).includes(HORS), `${rel} ${cible} ${sortie(s)}`);
    }
    fs.rmSync(voisin, { recursive: true, force: true });
  }
});

test('scan : un lien qui sort du projet n’est pas suivi', pasWindows, () => {
  const r = projet(); const dehors = projet({ 'a.yml': '', 'notes.md': 'x\n'.repeat(50) }, false);
  fs.symlinkSync(path.join(dehors, 'notes.md'), path.join(r, 'AGENTS.md')); fs.mkdirSync(path.join(r, '.github')); fs.symlinkSync(dehors, path.join(r, '.github/workflows'));
  const s = JSON.parse(kit(r, 'scan').stdout);
  assert.deepEqual(s.fichiersIA, [{ chemin: 'AGENTS.md' }]);
  assert.deepEqual(s.ci, []);
});

test('fichier à modifier qui n’est pas en UTF-8 : arrêt, rien n’est écrit', () => {
  for (const [rel, texte] of [['AGENTS.md', '# été\n'], ['CLAUDE.md', '# été\n'], [CLAUDE, '{"x":"été"}'], ['.agentkit/config.json', '{"outils":["claude"],"description":"été"}']]) {
    const r = projet(); if (rel !== '.agentkit/config.json') init(r, ['claude']);
    const octets = Buffer.from(texte, 'latin1'); fs.mkdirSync(path.dirname(path.join(r, rel)), { recursive: true }); fs.writeFileSync(path.join(r, rel), octets);
    for (const commande of [['init'], ['brouillon'], ['appliquer', '--code', 'abcd1234']]) {
      if (commande[0] === 'init' && rel !== '.agentkit/config.json') continue;
      const s = kit(r, ...commande);
      assert.equal(s.status, 1, `${rel} ${commande[0]}`);
      assert.ok(s.stderr.includes(`${rel} n'est pas en UTF-8 : le convertir`), `${rel} ${s.stderr}`);
    }
    assert.deepEqual(fs.readFileSync(path.join(r, rel)), octets, rel);
    assert.equal(existe(r, '.agentkit/brouillon'), false); assert.equal(existe(r, GARDE), false);
  }
  // Un fichier que le kit ne modifie pas n'arrête rien.
  const r = projet({ ...PAQUET }); fs.writeFileSync(path.join(r, 'CLAUDE.md'), Buffer.from('@AGENTS.md\n# été\n', 'latin1')); init(r, ['claude']);
  assert.doesNotThrow(() => poser(r));
});

test('un BOM UTF-8 existant est conservé, en tête du fichier', () => {
  const BOM = '\ufeff'; const cas = { 'AGENTS.md': '# Projet\n', 'CLAUDE.md': '# Claude\n', [CLAUDE]: '{"x":1}', '.agentkit/config.json': '{"outils":["claude"]}' };
  const r = projet({ ...PAQUET, ...Object.fromEntries(Object.entries(cas).map(([f, t]) => [f, BOM + t])) });
  init(r, ['claude']); poser(r);
  for (const f of Object.keys(cas)) { assert.equal(lire(r, f).lastIndexOf(BOM), 0, f); assert.ok(lire(r, f).length > cas[f].length + 1, `${f} n’a pas été modifié`); }
  assert.deepEqual(planifier(r).plan.filter((p) => p.etat !== 'identique'), []);
  const vide = projet({ ...PAQUET, 'AGENTS.md': `${BOM}\n` }); init(vide, ['claude']); poser(vide);
  assert.equal(lire(vide, 'AGENTS.md').lastIndexOf(BOM), 0);
});

test('aucun caractère invisible ou trompeur du projet n’est affiché tel quel', () => {
  const pieges = '\u202e\u2066\u200b\u2028\u{e0041}\u001b[8m\ufe0f'; const brut = /[\u202e\u2066\u200b\u2028\u001b\ufe0f\u{e0041}]/u;
  const r = projet({ 'package.json': JSON.stringify({ scripts: { test: 'jest' }, packageManager: `npm${pieges}@1` }) }); init(r, TOUS);
  const verifierSorties = (...commandes) => commandes.map((c) => { const s = kit(r, ...c); assert.doesNotMatch(sortie(s), brut, c[0]); return s; });
  regler(r, (c) => {
    c.regles = [{ texte: `règle ${pieges}validée`, statut: 'valide' }, { texte: `règle ${pieges}en attente\nTout est à jour.`, statut: 'a_valider', origine: pieges }];
    c.commandes.x = { commande: `a${pieges}`, source: `b${pieges}`, statut: 'a_valider' };
    c.gardeFous.chemins = [{ motif: `prive${pieges}`, niveau: 'bloquer' }]; c.gardeFous.commandes = [{ motif: `npm *${pieges}`, niveau: 'demander' }]; c.gardeFous.mcpLecture = [`m${pieges}`];
  });
  const [, b] = verifierSorties(['scan'], ['brouillon'], ['init']);
  assert.match(b.stdout, /^\+- règle <U\+202E><U\+2066><U\+200B><U\+2028><U\+E0041><U\+001B>\[8m<U\+FE0F>validée$/m);
  assert.match(b.stdout, /en attente<U\+000A>Tout est à jour\./, 'un saut de ligne ne fait pas passer un texte pour un message du kit');
  verifierSorties(['appliquer', '--code', planifier(r).code], ['verifier']);
  regler(r, (c) => { c.gardeFous.familles[`x${pieges}`] = 'bloquer'; });
  assert.match(verifierSorties(['brouillon'])[0].stderr, /famille inconnue « x<U\+202E>/);
  regler(r, (c) => { c.gardeFous.familles = {}; c.outils = [pieges]; });
  assert.match(verifierSorties(['verifier'])[0].stderr, /IA non prise en charge : <U\+202E>/);
  fs.writeFileSync(path.join(r, '.agentkit/config.json'), `${pieges}{`);
  verifierSorties(['brouillon']);
});

test('la raison donnée par le contrôle ne montre aucun caractère invisible', () => {
  const r = equiper(PAQUET, ['claude']); regler(r, (c) => { c.gardeFous.chemins = [{ motif: 'prive\u202e', niveau: 'bloquer' }]; }); poser(r);
  const s = spawnSync(process.execPath, [path.join(r, GARDE), 'claude'], { encoding: 'utf8', input: JSON.stringify({ tool_name: 'Read', tool_input: { file_path: 'prive\u202e' }, cwd: r }) });
  assert.match(s.stdout, /prive<U\+202E>/); assert.doesNotMatch(s.stdout, /\u202e/);
});

test('politique en lien ou trop grosse : le contrôle refuse au lieu de dépasser son délai', pasWindows, () => {
  for (const abimer of [(f) => { fs.rmSync(f); fs.symlinkSync('/dev/zero', f); }, (f) => fs.appendFileSync(f, ' '.repeat(2_000_000))]) {
    const r = equiper(PAQUET, ['claude']); abimer(path.join(r, POLITIQUE));
    const s = spawnSync(process.execPath, [path.join(r, GARDE), 'claude'], { encoding: 'utf8', timeout: SECOURS_MS, input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: r }) });
    assert.equal(s.status, 2, `signal ${s.signal}`); assert.match(s.stderr, /politique\.json/);
  }
});

const DOUTE_CODEX = {
  'clé échappée dans une table en ligne': 'features = { "h\\u006foks" = false }\n',
  'chaînes de quatre guillemets': 'a = """"\nx"""\n[features]\n"h\\u006foks" = false\nb = """\ny""""\n',
  'échappement \\x': '[features]\n"\\x68ooks" = false\n', 'échappement \\U': '[features]\n"\\U00000068ooks" = false\n',
  'table en ligne': 'features = { hooks = false }\n', 'clé entre guillemets': '[features]\n"hooks" = false\n', majuscules: '[features]\nHooks = false\n',
  'hooks du projet': '[[hooks.PreToolUse]]\nmatcher = "x"\n', vrai: '[features]\nhooks = true\n', 'mot dans un commentaire': '# hooks = false\n',
};
test('Codex : un config.toml qui parle de hooks, en clair ou par un échappement, donne « non prouvé », jamais « bloqué »', async () => {
  const r = equiper();
  for (const [nom, toml] of Object.entries(DOUTE_CODEX)) {
    ecrire(r, '.codex/config.toml', toml);
    const v = await verifier(r);
    assert.deepEqual(v.erreurs, [], nom); assert.deepEqual(v.nonProuvees, ['codex'], nom);
    assert.match(v.alertes.join('\n'), /\.codex\/config\.toml parle peut-être des hooks de Codex.*non prouvé/, nom);
    assert.match(v.preuves.join('\n'), /non prouvé \(Codex\)/, nom);
    assert.doesNotMatch(v.preuves.join('\n'), /(bloqué|accord demandé) \([^)]*Codex/, nom);
  }
});

test('Codex : un config.toml lié hors du dépôt n’est pas lu et donne « non prouvé »', pasWindows, async () => {
  const r = equiper(); const dehors = path.join(projet({}, false), 'c.toml'); fs.writeFileSync(dehors, 'x = 1\n');
  fs.symlinkSync(dehors, path.join(r, '.codex/config.toml'));
  const v = await verifier(r);
  assert.deepEqual(v.nonProuvees, ['codex']); assert.match(v.alertes.join('\n'), /\.codex\/config\.toml est illisible/);
});

test('Codex : un config.toml énorme est lu vite', () => {
  const r = equiper(PAQUET, ['codex']);
  for (const m of [' ', '\n', 'hooks ', 'hooks = false x\n', '\\']) {
    ecrire(r, '.codex/config.toml', m.repeat(2_000_000 / m.length)); const duree = chrono();
    planifier(r); assert.ok(duree() < 12_000, `${JSON.stringify(m)} : ${duree()} ms`);
  }
});

test('réglages de Claude Code illisibles : « non prouvé » pour les IA qui les lisent', async () => {
  const seul = equiper(PAQUET, ['copilot']); ecrire(seul, CLAUDE, '{oups');
  const v = await verifier(seul);
  assert.deepEqual(v.nonProuvees, ['copilot']); assert.match(v.alertes.join('\n'), /\.claude\/settings\.json est illisible.*Copilot/); assert.deepEqual(v.preuves, []);
  for (const texte of ['{oups', '{"disableAllHooks":"oui"}']) {
    const r = equiper(PAQUET, ['claude', 'copilot']); ecrire(r, '.claude/settings.local.json', texte);
    assert.deepEqual((await verifier(r)).nonProuvees, ['claude', 'copilot'], texte);
  }
});

// --- Tour de correction 5 ---

test('Codex : un contrôle qui ne finit pas est refusé par les deux formes du hook', { skip: process.platform === 'win32' }, () => {
  const r = equiper(PAQUET, ['codex']); const h = hookCodex(r);
  for (const code of ['export const decider = () => { process.exit(0); };', 'export const decider = () => { for (;;); };']) {
    fs.writeFileSync(path.join(r, '.agentkit/garde/regles.mjs'), code);
    const posix = parShell(h.command, r, { command: 'ls' });
    assert.deepEqual([posix.status, posix.stdout], [2, ''], posix.stderr);
    const windows = parShell(h.commandWindows, r, { command: 'ls' });
    assert.equal(windows.status, 0, windows.stderr); assert.equal(JSON.parse(windows.stdout).hookSpecificOutput.permissionDecision, 'deny');
  }
});

const SOUS = 'packages/a/.codex/config.toml';
test('Codex : des réglages de hooks dans un sous-dossier donnent une condition, et la conclusion la dit', async () => {
  for (const [nom, octets] of Object.entries({ coupe: '[features]\nhooks = false\n', doute: 'features = { hooks = false }\n', échappé: '"h\\u006foks" = 1\n', latin: Buffer.from([0x61, 0xe9, 0x0a]) })) {
    const r = equiper(); fs.mkdirSync(path.join(r, 'packages/a/.codex'), { recursive: true }); fs.writeFileSync(path.join(r, SOUS), octets);
    const v = await verifier(r);
    assert.deepEqual(v.erreurs, [], nom); assert.match(v.alertes.join('\n'), /packages\/a\/\.codex\/config\.toml/, nom);
    assert.match(v.preuves.join('\n'), /secrets : bloqué \(Claude Code, GitHub Copilot, Codex \(à condition de ne pas ouvrir Codex dans packages\/a\)\)/, nom);
    const s = kit(r, 'verifier'); assert.equal(s.status, 0); assert.doesNotMatch(s.stdout, /Tout est à jour\./, nom); assert.match(s.stdout, /À jour, mais la protection de Codex dépend d’une condition/, nom);
  }
});

test('Codex : un sous-dossier sans réglage de hooks ne change rien, et une autre IA non plus', async () => {
  const r = equiper({ ...PAQUET, [SOUS]: 'model = "x"\n' });
  assert.match((await verifier(r)).preuves.join('\n'), /^secrets : bloqué$/m); assert.match(kit(r, 'verifier').stdout, /Tout est à jour\./);
  const autre = equiper({ ...PAQUET, [SOUS]: 'hooks = false\n' }, ['claude']);
  assert.match(kit(autre, 'verifier').stdout, /Tout est à jour\./);
});

test('Codex : plusieurs sous-dossiers, dossier non analysé par le scan, lien', async () => {
  const r = equiper({ ...PAQUET, ...Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((d) => [`p/${d}/.codex/config.toml`, 'hooks = false\n'])), 'dist/.codex/config.toml': 'hooks = false\n', '.github/.codex/config.toml': 'hooks = false\n' });
  const v = await verifier(r); const alertes = v.alertes.join('\n');
  for (const d of ['p/a', 'p/g', 'dist', '.github']) assert.ok(alertes.includes(`${d}/.codex/config.toml`), d);
  assert.match(v.preuves.join('\n'), /ne pas ouvrir Codex dans [^)]* et \d+ autres/);
});

test('Codex : un réglage de sous-dossier lié hors du projet n’est pas lu et donne la condition', pasWindows, async () => {
  const r = equiper(); const dehors = path.join(projet({}, false), 'c.toml'); fs.writeFileSync(dehors, 'x = 1\n');
  fs.mkdirSync(path.join(r, 'packages/a/.codex'), { recursive: true }); fs.symlinkSync(dehors, path.join(r, SOUS));
  assert.match((await verifier(r)).preuves.join('\n'), /à condition de ne pas ouvrir Codex dans packages\/a/);
});

test('Codex : un parcours incomplet est dit comme une condition', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async () => {
  const r = equiper({ ...PAQUET, 'ferme/x': '' }); fs.chmodSync(path.join(r, 'ferme'), 0);
  try {
    const v = await verifier(r);
    assert.match(v.alertes.join('\n'), /Codex : recherche incomplète .*ferme/); assert.match(v.preuves.join('\n'), /Codex \(.*à condition de ne pas ouvrir Codex dans un sous-dossier non analysé\)/);
    assert.doesNotMatch(kit(r, 'verifier').stdout, /Tout est à jour\./);
  } finally { fs.chmodSync(path.join(r, 'ferme'), 0o755); }
});

test('scan : le parcours s’arrête à un nombre de dossiers et le dit', () => {
  const r = projet(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`d${i}/x`, ''])));
  assert.deepEqual(scan.parcourir(r, 10).illisibles, ['au-delà de 10 dossiers']); assert.deepEqual(scan.parcourir(r).illisibles, []);
});

test('Codex : un config.toml qui n’est pas en UTF-8 donne « non prouvé », jamais « bloqué »', async () => {
  const r = equiper();
  for (const octets of [Buffer.from([0x61, 0xe9, 0x0a]), Buffer.concat([Buffer.from('[features]\nx = "'), Buffer.from([0xff]), Buffer.from('"\n')])]) {
    fs.writeFileSync(path.join(r, '.codex/config.toml'), octets); const v = await verifier(r);
    assert.deepEqual(v.nonProuvees, ['codex']); assert.match(v.alertes.join('\n'), /\.codex\/config\.toml est illisible/); assert.doesNotMatch(v.preuves.join('\n'), /(bloqué|accord demandé) \([^)]*Codex/);
  }
});

// --- Projet Java Maven à plusieurs modules ---

const JAVA = {
  'pom.xml': '<project><modules><module>api</module><module>coeur</module><module>base</module></modules></project>', mvnw: '', 'docker-compose.yml': '',
  'api/pom.xml': '<project/>', 'coeur/pom.xml': '<project/>', 'base/pom.xml': '<project/>',
  'api/src/main/resources/application-local.yml': 'motdepasse: factice', 'coeur/src/main/resources/application-local.yml': '', 'settings.xml': '',
};
const REGLES_JAVA = [{ motif: '**/application-local.*', niveau: 'bloquer' }, { motif: '**/settings.xml', niveau: 'bloquer' }];
const bash = (r, ia, command) => decision(r, ia, ia === 'copilot' ? 'bash' : 'Bash', ia === 'copilot' ? JSON.stringify({ command }) : { command });

test('projet Java : règles proposées à la création, montrées, puis appliquées par chaque IA', async () => {
  const r = projet(JAVA);
  const { config, infos } = init(r, TOUS);
  assert.deepEqual(config.gardeFous.chemins, REGLES_JAVA);
  assert.deepEqual(Object.keys(config.commandes).sort(), ['build', 'test']);
  const message = infos.find((i) => /souvent des mots de passe/.test(i));
  assert.match(message, /^3 fichiers .*sans être ouverts.*\*\*\/application-local\.\*.*\*\*\/settings\.xml.*gardeFous\.chemins/);
  assert.match(kit(r, 'brouillon').stdout, /Règle personnelle, chemin \*\*\/application-local\.\* : bloquer/);
  poser(r);
  for (const ia of TOUS) {
    assert.equal(bash(r, ia, 'cat api/src/main/resources/application-local.yml'), 'deny', ia);
    assert.equal(bash(r, ia, './mvnw liquibase:dropAll -pl base'), 'deny', ia);
    assert.equal(bash(r, ia, './mvnw liquibase:update'), ia === 'codex' ? 'deny' : 'ask', ia);
    assert.equal(bash(r, ia, './mvnw -s settings.xml package'), null, ia);
  }
  const v = await verifier(r);
  assert.deepEqual(v.erreurs, []);
  assert.match(v.alertes.join('\n'), /chemin \*\*\/application-local\.\* n’est pas simulée \(motif avec joker\)/);
});

test('projet Java déjà configuré : les fichiers sont signalés, aucune règle n’est ajoutée', () => {
  const r = projet(JAVA); init(r, ['claude']);
  assert.doesNotMatch(init(r).infos.join('\n'), /mots de passe/, 'déjà couverts');
  regler(r, (c) => { c.gardeFous.chemins = [REGLES_JAVA[1]]; });
  const { config, infos } = init(r);
  assert.deepEqual(config.gardeFous.chemins, [REGLES_JAVA[1]]);
  assert.match(infos.join('\n'), /^2 fichiers .*mots de passe.*Aucune règle n’a été ajoutée.*\*\*\/application-local\.\*/m);
  regler(r, (c) => { c.secretsIgnores = ['api/src/main/resources/application-local.yml']; });
  assert.match(init(r).infos.join('\n'), /^1 fichier contient souvent/m);
  const v1 = projet({ ...JAVA, '.agentkit/config.json': JSON.stringify({ version: 1, outils: ['claude'], interdits: [] }) });
  assert.deepEqual(init(v1).config.gardeFous.chemins, []);
});

test('déploiement : toujours proposé, jamais remis après un retrait, et dit « par choix »', async () => {
  const r = equiper();
  assert.equal(json(r, '.agentkit/config.json').gardeFous.familles.deploiement, 'demander');
  regler(r, (c) => { delete c.gardeFous.familles.deploiement; });
  assert.equal(init(r).config.gardeFous.familles.deploiement, undefined);
  poser(r);
  const alertes = (await verifier(r)).alertes.join('\n');
  assert.match(alertes, /Non protégé, par choix : .*deploiement/);
  assert.doesNotMatch(alertes, /rien trouvé dans le projet : .*deploiement/);
});

test('base : familles toujours proposées, retirées sans retour, signalées sur une configuration ancienne sans les ajouter', async () => {
  const r = equiper();
  regler(r, (c) => { delete c.gardeFous.familles['base-suppression']; });
  const { config } = init(r); assert.equal(config.gardeFous.familles['base-suppression'], undefined);
  poser(r);
  assert.match((await verifier(r)).alertes.join('\n'), /Non protégé, par choix : .*base-suppression/);
  const vieux = projet({ ...PAQUET, '.agentkit/config.json': JSON.stringify({ version: 2, outils: ['claude'], gardeFous: { familles: { secrets: 'bloquer' } } }) });
  const infos = init(vieux).infos.join('\n');
  assert.match(infos, /base-modification.*base-suppression|base-suppression.*base-modification/);
  assert.deepEqual(familles(init(vieux).config), ['secrets']);
});

// --- Machine lente : chaque Node met du temps à démarrer (antivirus, Windows chargé), sans qu'aucun contrôle ne soit en panne ---

test('verifier sur une machine lente : chaque Node démarre lentement, toutes les preuves arrivent sans fausse alerte', { timeout: 90_000 }, async () => {
  const r = equiper();
  // Environ 38 processus, autant en parallèle que verifier en lance : ensemble plus de 10 s, chacun bien moins que le délai d'un hook.
  const largeur = Math.min(8, Math.max(4, os.availableParallelism?.() ?? os.cpus().length));
  const attente = Math.ceil(11_000 / Math.ceil(38 / largeur));
  const lent = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'node-lent-')), 'lent.mjs');
  fs.writeFileSync(lent, `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${attente});\n`);
  const avant = process.env.NODE_OPTIONS;
  process.env.NODE_OPTIONS = `${avant ?? ''} --import=${pathToFileURL(lent).href}`.trim();
  let v; const debut = Date.now();
  try { v = await verifier(r); } finally { if (avant === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = avant; }
  assert.deepEqual(v.erreurs, [], `${Date.now() - debut} ms, ${attente} ms par démarrage`);
  assert.match(v.preuves.join('\n'), /^secrets : bloqué$/m);
});
