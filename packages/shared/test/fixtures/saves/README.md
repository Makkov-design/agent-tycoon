# Save files of every version

Each file is a world exactly as a build of that save version wrote it. The test
`test/save-fixtures.test.ts` brings each one up to the current `WORLD_VERSION`. The files
are not formatted (see `.prettierignore`), because they must stay byte for byte as written.

| File                 | Save version | Written by                                                                               |
| -------------------- | ------------ | ---------------------------------------------------------------------------------------- |
| `v1-milestone1.json` | 1            | `492a947`, milestone 1 (the first saves)                                                 |
| `v1.json`            | 1            | `b812dc5`, the last build of version 1                                                   |
| `v2.json`            | 2            | `9749ac1` (#12, workspace ids)                                                           |
| `v3.json`            | 3            | `5e3bae4` (#16, usage accounting)                                                        |
| `v4.json`            | 4            | `1ac760b` (#18, task files, diff, checks)                                                |
| `v5.json`            | 5            | `8a9eb71` (#21, daily budget)                                                            |
| `v6.json`            | 6            | `8556e1a` (#27, random events and energy gone)                                           |
| `v7.json`            | 7            | `9e7cf64` (#30, game money gone)                                                         |
| `v8.json`            | 8            | `cd04747` (#34, hire = agent profile)                                                    |
| `v9.json`            | 9            | `e1a800e` (#36, train = knowledge)                                                       |
| `v10.json`           | 10           | `c1eb6d7` (#37, research = tools)                                                        |
| `v11.json`           | 11           | #81 (needs-you list, `Task.waiting`)                                                     |
| `v12.json`           | 12           | M16 (track record, `Agent.record`)                                                       |
| `v13.json`           | 13           | M13 (plan approval, `Task.plan`)                                                         |
| `v14.json`           | 14           | M14 (checks and owner review, `Task.check`)                                              |
| `v15.json`           | 15           | M15 (agents ask, `Task.question`)                                                        |
| `v16.json`           | 16           | M18 (the assistant: `World.assistant`, `assistantName`, `stats.assistant`)               |
| `v17.json`           | 17           | M19 (API key sign-in: `settings.apiKeySource`)                                           |
| `v18.json`           | 18           | Claude's words on a pause (`AgentPause.detail`)                                          |
| `v19.json`           | 19           | M26 (the founder: `World.founder`, `stats.founder`; the assistant gone)                  |
| `v20.json`           | 20           | M27 (the founder's look: `World.founder.look`)                                           |
| `v21.json`           | 21           | Decision 53 (`Task.run`, `Task.session`, `Task.attempts`, `Task.submitted`, `Task.base`) |
| `v22.json`           | 22           | Decision 55 (`Task.dispute`)                                                             |

Each build ran the same steps on the demo office with seed `20261008`, as far as that
build had the commands. It renamed the company "Fixture Studio", created two tasks, set a
$3 daily budget (version 5 on), and ran 240 seconds at normal speed. Then it hired: a
candidate from the market up to version 7, from version 8 on a QA engineer named Fixture
with model `claude-x`, effort `high` and notes. It trained the first agent: a skill up to
version 7, from version 9 the note "Stack". From version 10 it turned web fetch off. From
version 19 it named the founder "Fixture Founder" with the bold manner, and from version 20
dressed it (a bun, a blazer, round glasses, a badge). It ended with another 240 seconds.

`make.mjs` is that script; it rebuilds every file here byte for byte from its commit (see
its header for how to run it on an old build).

**A new save version adds its file here** in the same PR that bumps `WORLD_VERSION`: run
`make.mjs` on that build (adding the new command to its steps if there is one), then add what
the new version introduced to the test.
