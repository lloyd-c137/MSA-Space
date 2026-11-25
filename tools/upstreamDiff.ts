// Compares the files MSA Space took from the game (UPSTREAM.json) with a local checkout of the game repository, so
// world/physics fixes made there can be reviewed and carried over by hand. Read-only: it changes nothing.
// Run: node tools/upstreamDiff.ts ../moonshot-csgo
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const game = process.argv[2] ?? process.env.MOONSHOT_CSGO;
if (!game || !existsSync(join(game, 'package.json'))) {
    console.error('Usage: node tools/upstreamDiff.ts <path to a moonshot-csgo checkout>');
    process.exit(2);
}
const record = JSON.parse(readFileSync(new URL('../UPSTREAM.json', import.meta.url), 'utf8')) as {
    commit: string;
    files: { path: string; sha256: string }[];
};
const sha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
const here = new URL('..', import.meta.url).pathname;

const upstreamChanged: string[] = [];
const upstreamGone: string[] = [];
const localChanged: string[] = [];
for (const { path, sha256 } of record.files) {
    const theirs = join(game, path);
    if (!existsSync(theirs)) upstreamGone.push(path);
    else if (sha(theirs) !== sha256) upstreamChanged.push(path);
    const ours = join(here, path);
    if (existsSync(ours) && sha(ours) !== sha256) localChanged.push(path);
}
console.log(`Copied from moonshot-csgo ${record.commit.slice(0, 7)}: ${record.files.length} files`);
const list = (title: string, paths: string[]) => {
    console.log(`\n${title}: ${paths.length}`);
    for (const path of paths)
        console.log(
            `  ${path}${localChanged.includes(path) && title.startsWith('Changed in the game') ? '  (also changed here: merge by hand)' : ''}`
        );
};
list('Changed in the game since the copy', upstreamChanged);
list('Removed from the game', upstreamGone);
list('Changed here since the copy', localChanged);
