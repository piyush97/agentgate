const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
export function parseHunks(patch) {
    let binary = false;
    const added = [];
    const removed = [];
    let inHunk = false;
    let oldLine = 0;
    let newLine = 0;
    let pos = 0;
    const len = patch.length;
    while (pos <= len) {
        const nl = patch.indexOf('\n', pos);
        const end = nl === -1 ? len : nl;
        const raw = patch.slice(pos, end);
        pos = nl === -1 ? len + 1 : end + 1;
        if (raw.startsWith('diff --git')) {
            inHunk = false;
            continue;
        }
        if (!inHunk && raw.startsWith('Binary files ') && raw.endsWith(' differ')) {
            binary = true;
            continue;
        }
        const m = HUNK.exec(raw);
        if (m) {
            oldLine = Number(m[1]);
            newLine = Number(m[2]);
            inHunk = true;
            continue;
        }
        if (!inHunk)
            continue;
        if (raw.startsWith('\\'))
            continue;
        const tag = raw[0];
        if (tag === '-') {
            removed.push({ line: oldLine++, text: raw.slice(1) });
        }
        else if (tag === '+') {
            added.push({ line: newLine++, text: raw.slice(1) });
        }
        else if (tag === ' ') {
            oldLine++;
            newLine++;
        }
    }
    return { binary, added, removed };
}
function unescapeGitCString(quoted) {
    const bytes = [];
    for (let i = 0; i < quoted.length; i++) {
        const ch = quoted[i];
        if (ch !== '\\') {
            const encoded = Buffer.from(ch, 'utf8');
            for (const b of encoded)
                bytes.push(b);
            continue;
        }
        const next = quoted[++i];
        if (next === undefined)
            break;
        if (next >= '0' && next <= '7') {
            const oct = quoted.slice(i, i + 3);
            if (/^[0-7]{3}$/.test(oct)) {
                bytes.push(Number.parseInt(oct, 8));
                i += 2;
                continue;
            }
        }
        switch (next) {
            case 'a':
                bytes.push(7);
                break;
            case 'b':
                bytes.push(8);
                break;
            case 't':
                bytes.push(9);
                break;
            case 'n':
                bytes.push(10);
                break;
            case 'v':
                bytes.push(11);
                break;
            case 'f':
                bytes.push(12);
                break;
            case 'r':
                bytes.push(13);
                break;
            case '"':
                bytes.push(34);
                break;
            case '\\':
                bytes.push(92);
                break;
            default: {
                const encoded = Buffer.from(next, 'utf8');
                for (const b of encoded)
                    bytes.push(b);
            }
        }
    }
    return Buffer.from(bytes).toString('utf8');
}
function unquoteDiffHeader(line) {
    let i = 'diff --git '.length;
    const tokens = [];
    for (let t = 0; t < 2; t++) {
        while (i < line.length && line[i] === ' ')
            i++;
        if (i >= line.length)
            return null;
        if (line[i] === '"') {
            i++;
            const start = i;
            while (i < line.length) {
                if (line[i] === '\\') {
                    i += 2;
                    continue;
                }
                if (line[i] === '"')
                    break;
                i++;
            }
            tokens.push(unescapeGitCString(line.slice(start, i)));
            if (line[i] === '"')
                i++;
        }
        else {
            const start = i;
            if (t === 0) {
                const sep = line.indexOf(' b/', start);
                const qSep = line.indexOf(' "b/', start);
                const nextIdx = sep !== -1 && (qSep === -1 || sep < qSep) ? sep : qSep;
                if (nextIdx === -1)
                    return null;
                tokens.push(line.slice(start, nextIdx));
                i = nextIdx + 1;
            }
            else {
                tokens.push(line.slice(start));
                i = line.length;
            }
        }
    }
    if (tokens.length !== 2)
        return null;
    const left = tokens[0].startsWith('a/') ? tokens[0].slice(2) : tokens[0];
    const right = tokens[1].startsWith('b/') ? tokens[1].slice(2) : tokens[1];
    return [left, right];
}
export function parseMultiFilePatch(patch, files) {
    const byHeader = new Map();
    const byPair = new Map();
    for (const f of files) {
        const oldP = f.oldPath ?? f.path;
        byHeader.set(`diff --git a/${oldP} b/${f.path}`, f);
        byPair.set(`${oldP}\0${f.path}`, f);
    }
    let current;
    let inHunk = false;
    let oldLine = 0;
    let newLine = 0;
    let pos = 0;
    const len = patch.length;
    while (pos <= len) {
        const nl = patch.indexOf('\n', pos);
        const end = nl === -1 ? len : nl;
        const raw = patch.slice(pos, end);
        pos = nl === -1 ? len + 1 : end + 1;
        if (raw.startsWith('diff --git ')) {
            inHunk = false;
            current = byHeader.get(raw);
            if (!current) {
                const pair = unquoteDiffHeader(raw);
                if (pair)
                    current = byPair.get(`${pair[0]}\0${pair[1]}`);
            }
            continue;
        }
        if (!current)
            continue;
        if (!inHunk && raw.startsWith('Binary files ') && raw.endsWith(' differ')) {
            current.binary = true;
            continue;
        }
        const m = HUNK.exec(raw);
        if (m) {
            oldLine = Number(m[1]);
            newLine = Number(m[2]);
            inHunk = true;
            continue;
        }
        if (!inHunk)
            continue;
        if (raw.startsWith('\\'))
            continue;
        const tag = raw[0];
        if (tag === '-') {
            current.removed.push({ line: oldLine++, text: raw.slice(1) });
        }
        else if (tag === '+') {
            current.added.push({ line: newLine++, text: raw.slice(1) });
        }
        else if (tag === ' ') {
            oldLine++;
            newLine++;
        }
    }
}
