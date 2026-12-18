import { matchesGlob } from 'node:path';
const REGEX_META = new Set(['.', '+', '^', '$', '(', ')', '|', '[', ']', '\\', '/']);
function compileSimpleGlob(glob) {
    let out = '';
    let i = 0;
    while (i < glob.length) {
        if (glob[i] === '*' && glob[i + 1] === '*') {
            if (glob[i + 2] === '/') {
                out += '(?:.*/)?';
                i += 3;
                continue;
            }
            out += '.*';
            i += 2;
            continue;
        }
        if (glob[i] === '/' && glob[i + 1] === '*' && glob[i + 2] === '*' && i + 3 === glob.length) {
            out += '/.*';
            i += 3;
            continue;
        }
        const ch = glob[i];
        if (ch === '*') {
            out += '[^/]*';
        }
        else if (ch === '?') {
            out += '[^/]';
        }
        else if (REGEX_META.has(ch)) {
            out += `\\${ch}`;
        }
        else {
            out += ch;
        }
        i++;
    }
    return out;
}
export function compileGlobs(globs) {
    const regexParts = [];
    const fallbacks = [];
    for (const glob of globs) {
        if (glob.includes('[') || glob.includes('{') || glob.includes('(')) {
            fallbacks.push((p) => matchesGlob(p, glob));
        }
        else {
            regexParts.push(compileSimpleGlob(glob));
        }
    }
    const re = regexParts.length > 0 ? new RegExp(`^(?:${regexParts.join('|')})$`) : null;
    if (re && fallbacks.length === 0)
        return (p) => re.test(p);
    if (!re && fallbacks.length === 0)
        return () => false;
    if (!re)
        return (p) => fallbacks.some((fn) => fn(p));
    return (p) => re.test(p) || fallbacks.some((fn) => fn(p));
}
