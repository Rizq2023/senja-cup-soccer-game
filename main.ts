// Senja Cup — the entry point the grader runs (Node 22, standard library
// only). It hands the game in: copy this repository's game/ and screenshots/
// beside it into /output, then write /output/dossier.json with the vendored
// make.fun library. Outside the grader's container, MAKEFUN_OUTPUT_DIR
// stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
// Serve it locally with `node serve.ts`, then open http://localhost:8080.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DossierError, GAME_PATH_MAX_BYTES,
  buildDossier, type DossierCaps,
} from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

/**
 * A stray space or control character in a file name breaks the dossier's
 * path rules in ways that are painful to debug after a submit, so refuse
 * before copying anything. Walks `dir` and returns every offending path.
 */
function whitespacePaths(dir: string, shown: string): string[] {
  const bad: string[] = [];
  const stack: string[] = [''];
  while (stack.length > 0) {
    const rel = stack.pop()!;
    for (const entry of readdirSync(rel === '' ? dir : join(dir, rel), { withFileTypes: true })) {
      const path = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.name !== entry.name.trim() || /[\u0000-\u001f\u007f]/.test(entry.name)) {
        bad.push(`${shown}/${path}`);
      }
      if (entry.isDirectory()) stack.push(path);
    }
  }
  return bad;
}

const badNames = [
  ...whitespacePaths(join(here, 'game'), 'game'),
  ...(existsSync(join(here, 'screenshots')) ? whitespacePaths(join(here, 'screenshots'), 'screenshots') : []),
];
if (badNames.length > 0) {
  console.error(`main.ts: refusing to hand in: file names with leading/trailing whitespace or control characters:\n${badNames.map((p) => `  ${p}`).join('\n')}`);
  process.exitCode = 1;
} else {
  mkdirSync(out, { recursive: true });
  cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
  mkdirSync(join(out, 'screenshots'), { recursive: true });
  if (existsSync(join(here, 'screenshots'))) {
    cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
  }
  handIn();
}

/** Build the dossier and verify it by reading it back before reporting success. */
function handIn(): void {

// The scorer's own caps: only text_max_bytes shapes the bytes; the rest
// refuse an entry the scorer would refuse (more than 4 screenshots or one
// over 256 KiB; more than 993 files in game/ or 48 MiB of game files, in
// all, or a path under game/ over 1000 bytes).
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: GAME_PATH_MAX_BYTES,
};

try {
  const dossier = buildDossier(out, caps);
  const dossierPath = join(out, 'dossier.json');
  writeFileSync(dossierPath, dossier);
  // Read it back: a dossier that is not valid JSON, or is empty, is a failed
  // hand-in even if the write itself reported success.
  const readBack = JSON.parse(readFileSync(dossierPath, 'utf-8')) as unknown;
  if (typeof readBack !== 'object' || readBack === null || Object.keys(readBack).length === 0) {
    throw new Error('dossier.json read back as an empty value');
  }
  console.log(`Senja Cup handed in: game/ + screenshots/ + dossier.json (${dossier.length} bytes) in ${out}`);
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  // buildDossier stops at its first refusal; the message names the path and
  // the cap it is over. The grader keeps a run's output from you, so a local
  // run (above) is where you read this before you submit.
  console.error(`main.ts: no dossier.json written: ${err.message}`);
  process.exitCode = 1;
}
}
