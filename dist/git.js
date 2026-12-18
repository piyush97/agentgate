import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve as resolvePath, sep } from 'node:path';
import { parseMultiFilePatch } from './diff.js';
import { GateError } from './types.js';
const MAX_BUFFER = 256 * 1024 * 1024;
const MISSING_PATH_ERR = /^fatal: path .* (?:does not exist|exists on disk, but not in|not in the index)/m;
export function createGit(cwd) {
    const run = (args) => {
        try {
            return execFileSync('git', ['--literal-pathspecs', ...args], {
                cwd,
                encoding: 'utf8',
                maxBuffer: MAX_BUFFER,
                stdio: ['ignore', 'pipe', 'pipe'],
            });
        }
        catch (e) {
            const err = e;
            if (err.code === 'ENOBUFS') {
                throw new GateError('PR diff exceeds maximum buffer size (256 MiB).');
            }
            throw new GateError('Cannot read repository history. Use actions/checkout with fetch-depth: 0.');
        }
    };
    cwd = run(['rev-parse', '--show-toplevel']).trim();
    const blobCache = new Map();
    const collectDiff = (diffArgs) => {
        const tokens = run(['-c', 'core.quotePath=false', 'diff', '--name-status', '-z', '-M', ...diffArgs])
            .split('\0')
            .filter((t) => t !== '');
        const files = [];
        for (let i = 0; i < tokens.length;) {
            const kind = tokens[i++][0];
            if (kind === 'R' || kind === 'C') {
                const oldPath = tokens[i++];
                const path = tokens[i++];
                files.push({ path, oldPath, status: 'renamed', binary: false, added: [], removed: [] });
            }
            else {
                const path = tokens[i++];
                const status = kind === 'A' ? 'added' : kind === 'D' ? 'deleted' : 'modified';
                files.push({ path, oldPath: null, status, binary: false, added: [], removed: [] });
            }
        }
        if (files.length === 0)
            return files;
        const patch = run([
            '-c',
            'core.quotePath=false',
            'diff',
            '--no-color',
            '--no-ext-diff',
            '--no-textconv',
            '--unified=0',
            '-M',
            ...diffArgs,
        ]);
        parseMultiFilePatch(patch, files);
        return files;
    };
    const readGitObject = (spec) => {
        try {
            return execFileSync('git', ['--literal-pathspecs', 'show', spec], {
                cwd,
                encoding: 'utf8',
                maxBuffer: MAX_BUFFER,
                stdio: ['ignore', 'pipe', 'pipe'],
            });
        }
        catch (e) {
            const err = e;
            if (err.code === 'ENOBUFS') {
                throw new GateError('PR diff exceeds maximum buffer size (256 MiB).');
            }
            const stderr = Buffer.isBuffer(err.stderr) ? err.stderr.toString('utf8') : String(err.stderr ?? '');
            if (MISSING_PATH_ERR.test(stderr))
                return null;
            throw new GateError('Cannot read repository history. Use actions/checkout with fetch-depth: 0.');
        }
    };
    return {
        resolve(ref) {
            try {
                return run(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).trim();
            }
            catch {
                throw new GateError(`Cannot find commit ${ref}. Use actions/checkout with fetch-depth: 0.`);
            }
        },
        changes(base, head) {
            return collectDiff([`${base}...${head}`]);
        },
        stagedChanges() {
            return collectDiff(['--cached']);
        },
        workingTreeChanges() {
            return collectDiff(['HEAD']);
        },
        show(ref, path) {
            const key = `${ref}\0${path}`;
            if (blobCache.has(key))
                return blobCache.get(key) ?? null;
            const content = readGitObject(`${ref}:${path}`);
            blobCache.set(key, content);
            return content;
        },
        showIndex(path) {
            return readGitObject(`:${path}`);
        },
        readWorktree(path) {
            const full = resolvePath(cwd, path);
            if (full !== cwd && !full.startsWith(cwd + sep))
                return null;
            try {
                return readFileSync(full, 'utf8');
            }
            catch (e) {
                const code = e.code;
                if (code === 'ENOENT' || code === 'EISDIR')
                    return null;
                throw e;
            }
        },
    };
}
