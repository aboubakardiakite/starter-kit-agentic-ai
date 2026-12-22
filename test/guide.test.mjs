// Les textes lus par l'IA doivent rester vrais : commandes, fichiers, exemples et limites sont comparés au code.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { init, planifier, brouillon, appliquer, chargerConfig, nouvelAgent } from '../skill/scripts/agentkit.mjs';
import { essai } from '../skill/scripts/agents.mjs';
import { politiqueActive } from '../skill/scripts/politique.mjs';
import { FAMILLES, decider } from '../skill/scripts/garde/regles.mjs';
import { dossierRegenerable } from '../skill/scripts/garde/chemins.mjs';

const SKILL = fileURLToPath(new URL('../skill/', import.meta.url));
const TOUS = ['claude', 'copilot', 'codex'];
const doc = (rel) => fs.readFileSync(path.join(SKILL, rel), 'utf8').replace(/\r\n/g, '\n');
const REFERENCES = fs.readdirSync(path.join(SKILL, 'references')).map((f) => `references/${f}`);
const DOCS = ['SKILL.md', ...REFERENCES];

const partie = (texte, titre) => {
  const debut = texte.indexOf(`\n## ${titre}\n`);
  assert.ok(debut >= 0, `section « ${titre} » absente`);
  const fin = texte.indexOf('\n## ', debut + 1);
  return texte.slice(debut, fin < 0 ? undefined : fin);
};
// Cellules de chaque ligne d'un tableau, sans l'en-tête. « \| » est un « | » écrit dans une cellule.
const lignesTableau = (texte) => texte.split('\n').filter((l) => l.startsWith('|')).slice(2)
  .map((l) => l.replaceAll('\\|', '\0').split('|').slice(1, -1).map((c) => c.replaceAll('\0', '|').trim()));
const enCode = (cellule) => /`([^`]+)`/.exec(cellule)?.[1];
const blocsJson = (texte) => [...texte.matchAll(/```json\n([^]*?)\n```/g)].map((m) => JSON.parse(m[1]));

function projet(fichiers) {
  const r = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'guide-')));
  for (const [f, t] of Object.entries(fichiers)) { fs.mkdirSync(path.dirname(path.join(r, f)), { recursive: true }); fs.writeFileSync(path.join(r, f), t); }
  return r;
}

test('SKILL.md tient en 60 lignes et se déclenche aussi pour des garde-fous', () => {
  const texte = doc('SKILL.md');
  assert.ok(texte.trimEnd().split('\n').length <= 60);
  const description = /^---\nname: starter-kit-agentique\ndescription: (.+)\n---\n/.exec(texte)?.[1];
  assert.match(description, /garde-fous/);
  assert.match(description, /agent/);
  assert.ok(description.length <= 1024);
  assert.doesNotMatch(description, /: | #/, 'YAML sans guillemets : « : » couperait la valeur');
});

test('chaque commande KIT citée, et chacune de ses options, existe dans l’aide', () => {
  const aide = spawnSync(process.execPath, [path.join(SKILL, 'scripts/agentkit.mjs'), 'aide'], { encoding: 'utf8' }).stdout;
  const connues = new Set([...aide.matchAll(/^ {2}([a-z][a-z-]*)/gm)].map((m) => m[1]));
  const options = new Set(aide.match(/--[a-z-]+/g));
  let vues = 0;
  for (const d of DOCS) for (const [, commande, suite] of doc(d).matchAll(/(?:\bKIT|agentkit\.mjs"?) ([a-z][a-z-]*)([^`\n]*)/g)) {
    vues += 1;
    assert.ok(connues.has(commande), `${d} : KIT ${commande}`);
    for (const option of suite.match(/--[a-z-]+/g) ?? []) assert.ok(options.has(option), `${d} : KIT ${commande} ${option}`);
  }
  for (const d of DOCS) for (const [, option] of doc(d).matchAll(/`(--[a-z-]+)/g)) assert.ok(options.has(option), `${d} : ${option}`);
  assert.ok(vues >= 6);
});

test('chaque fichier de references/ cité existe, et SKILL.md les cite tous', () => {
  for (const d of DOCS) for (const [rel] of doc(d).matchAll(/references\/[\w-]+\.md/g)) assert.ok(REFERENCES.includes(rel), `${d} : ${rel}`);
  for (const rel of REFERENCES) assert.ok(doc('SKILL.md').includes(rel), `${rel} n'est cité nulle part`);
});

test('l’agent donné en exemple passe les contrôles dans un projet qui a ses fichiers', () => {
  const [exemple, ...autres] = blocsJson(doc('references/agents.md'));
  assert.equal(autres.length, 0);
  const cites = [...exemple.instructions.matchAll(/`([^`\s]+\/[^`\s]+\.\w+)`/g)].map((m) => m[1]);
  assert.ok(cites.length >= 2, 'l’exemple doit citer des fichiers qui montrent les conventions');
  const equiper = (fichiers) => {
    const r = projet({ 'package.json': '{}', [`.agentkit/agents/${exemple.nom}.json`]: JSON.stringify(exemple), ...fichiers });
    init(r, TOUS);
    return r;
  };
  const sources = Object.fromEntries([...exemple.sources, ...cites].map((s) => [path.extname(s) ? s : `${s}/.gitkeep`, 'x']));

  const r = equiper(sources);
  assert.deepEqual(planifier(r).agents.erreurs, []);
  assert.deepEqual(planifier(r).agents.alertes, [`Agent ${exemple.nom} : essai non fait`]);
  essai(r, chargerConfig(r), exemple.nom, { etat: 'reussi', resume: 'Défaut connu trouvé' });
  assert.deepEqual(planifier(r).agents.alertes, []);
  const ecrits = appliquer(r, planifier(r).code);
  for (const f of [`.claude/agents/${exemple.nom}.md`, `.github/agents/${exemple.nom}.agent.md`, `.codex/agents/${exemple.nom}.toml`]) assert.ok(ecrits.includes(f), f);

  assert.throws(() => brouillon(equiper({})), /n'existe pas/, 'sans ces fichiers, il doit être refusé');
});

test('le tableau des garde-fous est celui que le kit propose', () => {
  const lignes = lignesTableau(partie(doc('references/garde-fous.md'), 'Proposer les niveaux'));
  assert.deepEqual(lignes.map(([titre, niveau, , cle]) => [titre, niveau, enCode(cle)]), FAMILLES.map((f) => [f.titre, f.defaut, f.id]));
});

// Un projet équipé où juger les commandes données en exemple. Rien n'est exécuté.
function creerJuge() {
  const r = projet({ 'package.json': '{"scripts":{"deploy":"firebase deploy"}}', '.env': 'CLE=faux', 'application-local.yml': 'x: faux', Makefile: 'clean:\n\trm -rf src\n', 'outils/nettoyer.py': 'x', 'src/a.js': 'x', 'pom.xml': '<project/>', '.mvn/maven.config': 'flyway:clean' });
  init(r, TOUS);
  const politique = politiqueActive(chargerConfig(r));
  return (exemple) => decider(exemple.startsWith('.') ? { type: 'ecrire', chemin: exemple } : { type: 'commande', texte: exemple }, politique, r, 'claude');
}

test('chaque exemple du tableau des garde-fous relève de sa famille, à son niveau', () => {
  const juger = creerJuge(); let vus = 0;
  for (const [, niveau, exemples, cle] of lignesTableau(partie(doc('references/garde-fous.md'), 'Proposer les niveaux'))) {
    for (const [, e] of exemples.matchAll(/`([^`]+)`/g)) { vus += 1; const d = juger(e); assert.deepEqual([d.famille, d.niveau], [enCode(cle), niveau], e); }
  }
  assert.ok(vus >= 12);
});

test('ce que le contrôle ne voit pas passe vraiment, et ses voisins directs non', () => {
  const juger = creerJuge();
  const exemples = lignesTableau(partie(doc('references/garde-fous.md'), 'Ce que le contrôle ne voit pas')).flatMap(([, exemple]) => [...exemple.matchAll(/`([^`]+)`/g)].map((m) => m[1]));
  assert.ok(exemples.length >= 10);
  for (const e of exemples) assert.equal(juger(e).niveau, 'autoriser', e);
  for (const e of ['rm -rf src', 'mvn flyway:clean', 'cat .env', 'cat application-local.yml', 'git push']) assert.notEqual(juger(e).niveau, 'autoriser', e);
});

test('l’essai d’activation est refusé par le contrôle, avec le texte annoncé', () => {
  const texte = partie(doc('references/garde-fous.md'), 'Activer et essayer');
  const { niveau, raison } = creerJuge()(/Lance `([^`]+)`/.exec(texte)[1]);
  assert.equal(niveau, 'bloquer');
  assert.ok(raison.includes(/refus avec le texte « ([^»]+) »/.exec(texte)[1]), raison);
});

test('les dossiers supprimables sans question sont ceux du code', () => {
  const ligne = doc('references/garde-fous.md').split('\n').find((l) => l.startsWith('- Supprimer `'));
  const cites = [...ligne.split(',').slice(0, -1).join(',').matchAll(/`([^`]+)`/g)].map((m) => m[1]).sort();
  for (const d of cites) assert.equal(dossierRegenerable(d), d);
  const source = fs.readFileSync(path.join(SKILL, 'scripts/garde/chemins.mjs'), 'utf8');
  const connus = [.../REGENERABLES = new Set\(\[([^\]]+)\]/.exec(source)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual(cites, connus);
});

test('les règles qui protègent l’utilisateur sont dans les textes', () => {
  const regle = (nom) => partie(doc('SKILL.md'), 'Règles permanentes').split('\n').find((l) => l.startsWith(`- **${nom}.**`)) ?? '';
  // Le sens compte autant que les mots : une règle retournée doit échouer.
  assert.match(regle('Accord'), /\bNe [^.]*`KIT appliquer`[^.]*qu'après un (oui|accord)[^.]*brouillon/);
  assert.match(regle('Refus'), /arrête.*N'essaie ni.*autre.*references\/garde-fous\.md/);
  assert.match(regle('Protection'), /\b(Ne|N')[^.]*\bjamais\b[^.]*protégé[^.]*(?<!même )avant[^.]*approuv/);
  const refus = partie(doc('references/garde-fous.md'), 'Après un refus');
  for (const attendu of [/^1\. .*[Aa]rrête/m, /^2\. .*[Ee]xplique/m, /^3\. .*[^]*terminal/m]) assert.match(refus, attendu);
});

test('le cas d’essai d’un agent n’est pas cité par l’agent, et contient un défaut connu ou le dit', () => {
  const texte = doc('references/agents.md');
  const etape = partie(texte, '5. Essayer'); const avant = etape.slice(0, etape.indexOf('**Refusé**'));
  assert.match(avant, /cité nulle part dans l'agent/);
  assert.match(avant, /défaut connu[^.]*\. Sinon, dis/);
  assert.match(texte.slice(texte.indexOf('Cas d\'essai possible')), /ne cite pas/, 'l’exemple suit la même règle');
});

test('ce que l’utilisateur valide est recopié en entier, pas résumé', () => {
  const brouillon = partie(doc('SKILL.md'), 'Configurer le projet').split('\n').find((l) => l.startsWith('5. **Brouillon.**'));
  assert.match(brouillon, /texte ajouté à `AGENTS\.md`[^.]*en entier[^.]*bloc/);
  const agent = partie(doc('references/agents.md'), '7. Montrer et appliquer').split('\n').find((l) => l.startsWith('- l\'agent :'));
  assert.match(agent, /instructions[^.]*en entier[^.]*bloc/);
  for (const l of [brouillon, agent]) assert.match(l, /sans (le |les )?résumer/);
});

test('KIT s’écrit avec son chemin complet, sans variable shell', () => {
  const ligne = doc('SKILL.md').split('\n').find((l) => l.includes('`KIT` désigne'));
  assert.match(ligne, /chemin complet[^.]*chaque commande[^.]*sans variable/);
});

test('un « oui » pour un agent suppose d’avoir montré les autres changements', () => {
  const texte = partie(doc('references/agents.md'), '7. Montrer et appliquer');
  const avant = texte.slice(0, texte.indexOf('`KIT appliquer'));
  assert.match(avant, /^- .*autre fichier/m);
  assert.match(avant, /garde-fous.*ATTENTION/);
});

test('la réparation va jusqu’au bout, avec et sans conflit', () => {
  const blocs = [...partie(doc('references/garde-fous.md'), 'Après un refus').matchAll(/```\n([^]*?)\n```/g)].map((m) => m[1].split('\n').map((l) => l.replace(/^.*agentkit\.mjs" /, '')));
  assert.equal(blocs.length, 2);
  assert.deepEqual(blocs[0].map((l) => l.split(' ')[0]), ['verifier', 'brouillon', 'appliquer']);
  assert.deepEqual(blocs[1].map((l) => l.split(' ')[0]), ['brouillon', 'appliquer']);
  for (const l of blocs[1]) assert.match(l, /--remplacer /);
  for (const b of blocs) assert.match(b.at(-1), /--code /);
});

test('des réponses différentes pour deux fichiers d’une même règle : le fichier bloqué le reste', () => {
  const [api, batch] = ['api/src/application-local.yml', 'batch/src/application-local.yml'];
  const texte = doc('references/garde-fous.md'); const debut = texte.indexOf('### Fichiers de mots de passe');
  const etapes = texte.slice(debut, texte.indexOf('\n### ', debut + 1));
  assert.match(etapes, /tous les fichiers/); assert.match(etapes, /d'abord[^.]*une règle par fichier[^.]*chemin exact/);

  const r = projet({ 'package.json': '{}', [api]: 'x: faux', [batch]: 'x: faux' }); init(r, TOUS);
  const f = path.join(r, '.agentkit/config.json'); const c = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.deepEqual(c.gardeFous.chemins, [{ motif: '**/application-local.*', niveau: 'bloquer' }], 'une règle pour les deux fichiers');
  const niveau = (chemin) => decider({ type: 'lire', chemin }, politiqueActive(chargerConfig(r)), r, 'claude').niveau;
  const regler = (chemins, secretsIgnores) => fs.writeFileSync(f, JSON.stringify({ ...c, secretsIgnores, gardeFous: { ...c.gardeFous, chemins } }));

  const exactes = [api, batch].map((motif) => ({ motif, niveau: 'bloquer' }));
  regler(exactes, []); assert.deepEqual([api, batch].map(niveau), ['bloquer', 'bloquer']);
  regler(exactes.slice(1), [api]); assert.deepEqual([api, batch].map(niveau), ['autoriser', 'bloquer']);
  regler([{ motif: api, niveau: 'demander' }, exactes[1]], []); assert.deepEqual([api, batch].map(niveau), ['demander', 'bloquer']);
  regler([], [api]); assert.equal(niveau(batch), 'autoriser', 'sans séparer la règle, le second fichier serait lisible');
});

test('un essai refusé reste non_fait et n’empêche pas de créer l’agent', () => {
  const dans = doc('SKILL.md').split('\n').filter((l) => /refuser/.test(l) && /essai/.test(l));
  assert.equal(dans.length, 1); assert.match(dans[0], /`non_fait`/); assert.doesNotMatch(dans[0], /reussi/);
  const refuse = doc('references/agents.md').split('\n').find((l) => l.startsWith('**Refusé**'));
  assert.match(refuse, /ne lance pas `KIT essai`/); assert.doesNotMatch(refuse, /reussi/);
  const r = projet({ 'package.json': '{}' }); init(r, TOUS);
  nouvelAgent(r, 'relecteur', { description: 'Relit', instructions: 'Lis le code.' });
  assert.equal(planifier(r).agents.etats.relecteur.etat, 'non_fait');
  assert.ok(appliquer(r, planifier(r).code).includes('.claude/agents/relecteur.md'));
});

test('l’agent donné en exemple a toutes les parties demandées', () => {
  const texte = doc('references/agents.md'); const [{ instructions }] = blocsJson(texte);
  const parties = [...partie(texte, '3. Rédiger').matchAll(/^- \*\*([^*]+)\*\* :/gm)].map((m) => m[1]);
  assert.ok(parties.includes('Réussite'));
  for (const p of parties) assert.match(instructions, new RegExp(`^${p} :`, 'm'), p);
});

test('les exemples de config.md sont acceptés tels quels', () => {
  const [config, agent] = blocsJson(doc('references/config.md'));
  const r = projet({ 'package.json': '{"scripts":{"test":"jest"}}', '.agentkit/config.json': JSON.stringify(config), [`.agentkit/agents/${agent.nom}.json`]: JSON.stringify(agent), 'db/migrations/1.sql': 'x', 'docs/schema.md': 'x' });
  const { erreurs, alertes } = planifier(r).agents;
  assert.deepEqual(erreurs, []);
  assert.deepEqual(alertes, [`Agent ${agent.nom} : essai non fait`]);
  assert.match(agent.instructions, /réussite/i);
});
