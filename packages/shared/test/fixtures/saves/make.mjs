// Writes the save file of one build's version, the way every file here was made.
// Usage, from the repository root of the build to record (its packages/shared):
//   npx tsx packages/shared/test/fixtures/saves/make.mjs packages/shared/src/index.ts out.json
// For an old build, check out its packages/shared elsewhere (git archive <commit> packages/shared)
// and point the first argument at that copy's src/index.ts.
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [entry, out] = process.argv.slice(2);
if (!entry || !out) {
  console.error('usage: make.mjs <path to packages/shared/src/index.ts> <out.json>');
  process.exit(2);
}
const m = await import(pathToFileURL(resolve(entry)).href);
const world = m.createWorld({ seed: 20261008 });
const sim = new m.Simulator(world);
/** A step the build may not have, or may refuse: the file records what it could do. */
const attempt = (label, run) => {
  try {
    run();
  } catch (error) {
    console.error(`  ${label}: ${error.message}`);
  }
};
const run = (seconds) => {
  for (let i = 0; i < seconds; i++) sim.advance(1000);
};

if (m.renameCompany) m.renameCompany(world, 'Fixture Studio');
else world.company.name = 'Fixture Studio';
m.createTask(world, { title: 'Write the changelog', description: 'Keep a Changelog format' });
m.createTask(world, { title: 'Test the login form' });
if (m.setBudget) attempt('budget', () => m.setBudget(world, { dailyUsd: 3, dailyTokens: null }));
run(240);
// Up to version 7 hiring took a candidate from the market; from version 8 it takes a profile.
if (world.candidates?.length) attempt('hire', () => m.hire(world, world.candidates[0].id));
else if (m.hire)
  attempt('hire', () =>
    m.hire(world, {
      role: 'qa',
      name: 'Fixture',
      model: 'claude-x',
      effort: 'high',
      notes: 'Checks every edge.',
    }),
  );
const agent = world.agents[0];
// Up to version 8 training bought a skill; from version 9 it adds a knowledge note.
if (m.train && !m.forget) attempt('train', () => m.train(world, agent.id, 'coding'));
else if (m.train)
  attempt('train', () => m.train(world, agent.id, { title: 'Stack', text: 'pnpm, Vite and React' }));
if (m.upgradeOffice) attempt('upgrade', () => m.upgradeOffice(world));
if (m.research && m.AGENT_TOOLS) attempt('research', () => m.research(world, 'webFetch', false));
// From version 19 the founder has a name and a manner of its own.
if (m.setFounder)
  attempt('founder', () => m.setFounder(world, { name: 'Fixture Founder', persona: { manner: 'bold' } }));
// From version 20 the founder has a look from the wardrobe.
if (m.isOutfit)
  attempt('look', () =>
    m.setFounder(world, {
      look: {
        skin: '#c98e62',
        hair: { style: 'bun', color: '#1c1c24' },
        top: { style: 'blazer', color: '#3b4a63' },
        bottom: { style: 'trousers', color: '#2f3542' },
        shoes: 'shoes',
        glasses: 'round',
        headwear: 'none',
        accessory: 'badge',
      },
    }),
  );
run(240);

writeFileSync(out, JSON.stringify(world) + '\n');
console.log(`version ${world.version}: ${world.agents.length} agents, ${world.tasks.length} tasks`);
