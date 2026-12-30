import { minify } from '@swc/html';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const root = process.argv[2] ?? 'dist';

async function* walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
            yield* walk(path);
        } else if (entry.name.endsWith('.html')) {
            yield path;
        }
    }
}

let files = 0;
let before = 0;
let after = 0;

for await (const path of walk(root)) {
    const source = await readFile(path);
    const { code, errors } = await minify(source, {
        collapseWhitespaces: 'conservative',
        removeComments: true,
        minifyCss: true,
        minifyJs: true,
        minifyJson: true
    });
    const fatal = errors?.filter(error => error.level === 'Error') ?? [];
    if (fatal.length > 0) {
        console.error(`Failed to minify ${path}:`, fatal.map(error => error.message).join('; '));
        process.exitCode = 1;
        continue;
    }
    await writeFile(path, code);
    files++;
    before += source.length;
    after += Buffer.byteLength(code);
}

const mb = bytes => (bytes / 1024 / 1024).toFixed(1);
console.log(`Minified ${files} HTML files: ${mb(before)} MiB -> ${mb(after)} MiB`);
