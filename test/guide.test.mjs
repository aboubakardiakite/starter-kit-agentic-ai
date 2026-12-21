// Les textes lus par l'IA doivent rester vrais : commandes, fichiers, exemples et limites sont comparés au code.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { init, planifier, brouillon, appliquer, chargerConfig } from '../skill/scripts/agentkit.mjs';
import { essai } from '../skill/scripts/agents.mjs';
import { politiqueActive } from '../skill/scripts/politique.mjs';
import { FAMILLES, decider } from '../skill/scripts/garde/regles.mjs';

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
  for (const d of DOCS) for (const [, commande, suite] of doc(d).matchAll(/\bKIT ([a-z][a-z-]*)([^`\n]*)/g)) {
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

test('ce que le contrôle ne voit pas passe vraiment, et ses voisins directs non', () => {
  const r = projet({ 'package.json': '{}', '.env': 'CLE=faux', Makefile: 'clean:\n\trm -rf src\n', 'outils/nettoyer.py': 'x', 'src/a.js': 'x', 'pom.xml': '<project/>', '.mvn/maven.config': 'flyway:clean' });
  init(r, TOUS);
  const politique = politiqueActive(chargerConfig(r));
  const juger = (texte) => decider({ type: 'commande', texte }, politique, r, 'claude').niveau;
  const exemples = lignesTableau(partie(doc('references/garde-fous.md'), 'Ce que le contrôle ne voit pas')).map(([, exemple]) => enCode(exemple));
  assert.ok(exemples.length >= 6);
  for (const e of exemples) assert.equal(juger(e), 'autoriser', e);
  for (const e of ['rm -rf src', 'mvn flyway:clean', 'cat .env', 'git push']) assert.notEqual(juger(e), 'autoriser', e);
});

test('les exemples de config.md sont acceptés tels quels', () => {
  const [config, agent] = blocsJson(doc('references/config.md'));
  const r = projet({ 'package.json': '{"scripts":{"test":"jest"}}', '.agentkit/config.json': JSON.stringify(config), [`.agentkit/agents/${agent.nom}.json`]: JSON.stringify(agent), 'db/migrations/1.sql': 'x', 'docs/schema.md': 'x' });
  const { erreurs, alertes } = planifier(r).agents;
  assert.deepEqual(erreurs, []);
  assert.deepEqual(alertes, [`Agent ${agent.nom} : essai non fait`]);
});
