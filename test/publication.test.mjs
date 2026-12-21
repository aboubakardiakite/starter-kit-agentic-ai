// Ce que le README et le paquet annoncent est comparé au code : une phrase devenue fausse doit échouer.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { init, planifier, appliquer, chargerConfig, nouvelAgent } from '../skill/scripts/agentkit.mjs';
import { politiqueActive } from '../skill/scripts/politique.mjs';
import { FAMILLES, decider } from '../skill/scripts/garde/regles.mjs';
import { repondre } from '../skill/scripts/garde/formats.mjs';

const TOUS = ['claude', 'copilot', 'codex'];
const doc = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const partie = (titre) => {
  const [, suite] = doc('README.md').split(`\n## ${titre}\n`);
  assert.ok(suite, `section « ${titre} » absente du README`);
  return suite.split('\n## ')[0];
};
const codes = (texte) => [...texte.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]);
const lire = (r, f) => fs.readFileSync(path.join(r, f), 'utf8');

function projet(fichiers) {
  const r = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'publication-')));
  for (const [f, t] of Object.entries(fichiers)) { fs.mkdirSync(path.dirname(path.join(r, f)), { recursive: true }); fs.writeFileSync(path.join(r, f), t); }
  return r;
}
const poser = (r) => appliquer(r, planifier(r).code);

// Réponse du contrôle à une commande, sans la lancer : « ask », « deny », ou rien si elle passe.
function creerJuge() {
  const r = projet({ 'package.json': '{"scripts":{"deploy":"firebase deploy"}}', '.env': 'CLE=faux', 'src/a.js': 'x', 'outils/nettoyer.py': 'x', 'essai-agentkit.txt': 'x' });
  init(r, TOUS);
  const politique = politiqueActive(chargerConfig(r));
  return (texte, ia) => {
    const action = texte.startsWith('mcp__') ? { type: 'mcp', outil: texte } : texte.startsWith('.') ? { type: 'ecrire', chemin: texte } : { type: 'commande', texte };
    const d = decider(action, politique, r, ia); const { sortie } = repondre(ia, d);
    const lu = sortie ? JSON.parse(sortie) : {};
    return { famille: d.famille, ...(lu.hookSpecificOutput ?? lu) };
  };
}

test('version, licence, journal et commande d’installation concordent', () => {
  const { version, license } = JSON.parse(doc('package.json'));
  assert.equal(license, 'MIT');
  assert.match(doc('LICENSE'), /^MIT License\n\nCopyright \(c\) 2026 aboubakardiakite\n/);
  assert.equal(/^## (\S+)/m.exec(doc('CHANGELOG.md'))[1], version);
  assert.ok(partie('Installer').includes(`npx github:aboubakardiakite/starter-kit-agentic-ai#v${version} --outils `));
});

test('chaque ligne du tableau de protection est vraie dans chaque IA', () => {
  const juger = creerJuge(); const annonce = { ask: 'demande', deny: 'bloque' }; const familles = new Set();
  for (const ligne of partie('Ce qui est protégé').split('\n').filter((l) => /^\|.*`/.test(l))) {
    const [action, ...niveaux] = ligne.split('|').slice(1, -1).map((c) => c.trim());
    for (const exemple of codes(action)) TOUS.forEach((ia, i) => {
      const { permissionDecision, famille } = juger(exemple, ia); familles.add(famille);
      assert.equal(annonce[permissionDecision], niveaux[i], `${exemple}, ${ia}`);
    });
  }
  assert.deepEqual([...familles].sort(), FAMILLES.map((f) => f.id).sort(), 'une ligne par famille');
});

test('l’extrait de session montre les textes du contrôle', () => {
  const juger = creerJuge(); const extrait = partie('À quoi ça ressemble');
  for (const [commande, decision] of [['cat exemple-agentkit.pem', 'deny'], ['rm essai-agentkit.txt', 'ask']]) {
    const reponse = juger(commande, 'claude');
    assert.equal(reponse.permissionDecision, decision);
    assert.ok(extrait.includes(commande), commande); assert.ok(extrait.includes(reponse.permissionDecisionReason), reponse.permissionDecisionReason);
  }
});

test('ce que le README dit non protégé passe vraiment', () => {
  const juger = creerJuge(); const [ligne] = partie('Ce qui n’est pas protégé').split('\n').filter((l) => l.startsWith('- **Commandes'));
  assert.ok(codes(ligne).length >= 3);
  for (const c of codes(ligne)) assert.equal(juger(c, 'claude').permissionDecision, undefined, c);
});

test('chaque fichier annoncé est écrit, et la désinstallation du README ne laisse rien du kit', () => {
  const siens = { 'package.json': '{}', 'AGENTS.md': 'Mes consignes\n', 'CLAUDE.md': 'Pour Claude\n', '.claude/settings.json': '{"model":"x","permissions":{"deny":["Read(./perso)"]}}', '.codex/hooks.json': '{"hooks":{"PreToolUse":[{"hooks":[{"type":"command","command":"echo"}]}]}}' };
  const r = projet(siens); init(r, TOUS);
  nouvelAgent(r, 'relecteur', { description: 'Relit', instructions: 'Lis le code.' });
  const ecrits = poser(r);
  for (const f of codes(partie('Ce qui est écrit dans ton projet')).filter((c) => /^\.(claude|github|codex)\//.test(c))) assert.ok(ecrits.includes(f.replace('<nom>', 'relecteur')), f);

  const texte = partie('Désinstaller');
  const f = path.join(r, '.agentkit/config.json'); const config = JSON.parse(fs.readFileSync(f, 'utf8'));
  fs.writeFileSync(f, JSON.stringify({ ...config, ...JSON.parse(`{${/```json\n([^]*?)\n```/.exec(texte)[1]}}`) }));
  poser(r);
  for (const x of ['.agentkit/garde', '.agentkit/politique.json', '.github/hooks/agentkit.json']) assert.ok(!fs.existsSync(path.join(r, x)), x);
  for (const x of ['.claude/settings.json', '.codex/hooks.json']) assert.deepEqual(JSON.parse(lire(r, x)), JSON.parse(siens[x]), x);
  // Le reste se retire à la main : chaque trace restante doit être nommée dans le README.
  for (const x of ['.claude/agents/<nom>.md', '.github/agents/<nom>.agent.md', '.codex/agents/<nom>.toml']) { assert.ok(texte.includes(x), x); assert.ok(fs.existsSync(path.join(r, x.replace('<nom>', 'relecteur'))), x); }
  for (const x of ['agentkit:debut', 'agentkit:fin']) { assert.ok(texte.includes(x)); for (const m of ['AGENTS.md', 'CLAUDE.md']) assert.ok(lire(r, m).includes(x), m); }
  assert.ok(texte.includes('`.agentkit/`'));
});
