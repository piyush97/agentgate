const DEP_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];
const LIFECYCLE = [
    'preinstall',
    'install',
    'postinstall',
    'prepare',
    'preprepare',
    'postprepare',
    'prepack',
    'postpack',
    'prepublish',
    'prepublishOnly',
];
const SUSPICIOUS_SPEC = /^(?:https?:\/\/|git(?:\+https?|\+ssh)?:\/\/|github:|bitbucket:|gitlab:|file:|link:)/i;
const PIP_INDEX_OPT = /^(?:--extra-index-url|--index-url|-i|--find-links|-f|--trusted-host)(?:=|\s|$)/;
const PKG_JSON = /(?:^|\/)package\.json$/;
const REQ_TXT = /(?:^|\/)requirements[^/]*\.txt$/;
const PYPROJECT = /(?:^|\/)pyproject\.toml$/;
const GO_MOD = /(?:^|\/)go\.mod$/;
const CARGO_TOML = /(?:^|\/)Cargo\.toml$/;
const GEMFILE = /(?:^|\/)Gemfile$/;
function parseJson(text) {
    if (text === null)
        return null;
    try {
        const value = JSON.parse(text);
        return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : null;
    }
    catch {
        return null;
    }
}
const asObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {};
function checkOverrides(baseObj, headObj, label, file, overrideLabel, findings) {
    for (const [name, val] of Object.entries(headObj)) {
        const prev = baseObj[name];
        if (!Object.hasOwn(baseObj, name) || JSON.stringify(prev) !== JSON.stringify(val)) {
            findings.push({
                rule: 'dependency-added',
                file,
                message: `Dependency override changed (${label}: ${name}). Check the override is intended, then apply "${overrideLabel}" after review.`,
            });
        }
    }
}
function packageJson(f, ctx) {
    const headText = ctx.readFile('head', f.path);
    if (headText === null)
        return [];
    const head = parseJson(headText);
    if (head === null) {
        return [
            {
                rule: 'dependency-added',
                file: f.path,
                message: 'package.json is not valid JSON: fix the syntax so the gate can read the dependency list.',
            },
        ];
    }
    const base = parseJson(ctx.readFile('base', f.oldPath ?? f.path)) ?? {};
    const findings = [];
    for (const field of DEP_FIELDS) {
        const before = asObject(base[field]);
        for (const [name, range] of Object.entries(asObject(head[field]))) {
            const rangeStr = String(range);
            if (!Object.hasOwn(before, name)) {
                findings.push({
                    rule: 'dependency-added',
                    file: f.path,
                    message: `New dependency: ${name}@${rangeStr} (${field}). Check the package is intended, then apply "${ctx.config.overrideLabel}" after review.`,
                });
            }
            else if (before[name] !== range && SUSPICIOUS_SPEC.test(rangeStr)) {
                findings.push({
                    rule: 'dependency-added',
                    file: f.path,
                    message: `Dependency source changed to URL/local spec: ${name}@${rangeStr} (${field}). Check the package is intended, then apply "${ctx.config.overrideLabel}" after review.`,
                });
            }
        }
    }
    const beforeScripts = asObject(base['scripts']);
    for (const [name, command] of Object.entries(asObject(head['scripts']))) {
        if (LIFECYCLE.includes(name) && typeof command === 'string' && beforeScripts[name] !== command) {
            findings.push({
                rule: 'dependency-added',
                file: f.path,
                message: `Install lifecycle script changed: ${name}. It runs arbitrary code at install time, so review it before approving.`,
            });
        }
    }
    checkOverrides(asObject(base['overrides']), asObject(head['overrides']), 'overrides', f.path, ctx.config.overrideLabel, findings);
    checkOverrides(asObject(base['resolutions']), asObject(head['resolutions']), 'resolutions', f.path, ctx.config.overrideLabel, findings);
    checkOverrides(asObject(asObject(base['pnpm'])['overrides']), asObject(asObject(head['pnpm'])['overrides']), 'pnpm.overrides', f.path, ctx.config.overrideLabel, findings);
    return findings;
}
const nameOf = (text) => text.split(/[=<>~![; ]/, 1)[0].toLowerCase();
function requirements(f, ctx) {
    const removedStripped = new Set();
    const before = new Set();
    for (const l of f.removed) {
        const t = l.text.split('#')[0].trim();
        if (t === '')
            continue;
        removedStripped.add(t);
        const n = nameOf(t);
        if (n !== '' && !t.startsWith('-'))
            before.add(n);
    }
    const findings = [];
    for (const line of f.added) {
        const text = line.text.split('#')[0].trim();
        if (text === '')
            continue;
        if (PIP_INDEX_OPT.test(text)) {
            if (!removedStripped.has(text)) {
                findings.push({
                    rule: 'dependency-added',
                    file: f.path,
                    line: line.line,
                    message: `Package index option added (${text}): verify the index URL, then apply "${ctx.config.overrideLabel}" after review.`,
                });
            }
            continue;
        }
        if (text.startsWith('-'))
            continue;
        if (before.has(nameOf(text)))
            continue;
        findings.push({
            rule: 'dependency-added',
            file: f.path,
            line: line.line,
            message: `New dependency: ${text}. Check the package is intended, then apply "${ctx.config.overrideLabel}" after review.`,
        });
    }
    return findings;
}
const pep503 = (name) => name.trim().toLowerCase().replace(/[-_.]+/g, '-');
function stripTomlComment(line) {
    let quote = null;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (quote) {
            if (ch === '\\' && quote === '"') {
                i++;
            }
            else if (ch === quote) {
                quote = null;
            }
        }
        else if (ch === '"' || ch === "'") {
            quote = ch;
        }
        else if (ch === '#') {
            return line.slice(0, i);
        }
    }
    return line;
}
function parsePep508Name(spec) {
    const m = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(spec);
    return m ? pep503(m[1]) : null;
}
function parsePyprojectDeps(text) {
    const deps = new Set();
    let section = '';
    let inArray = false;
    for (const raw of text.split('\n')) {
        const line = stripTomlComment(raw).trim();
        if (line === '')
            continue;
        const secMatch = /^\[([^\]]+)\]$/.exec(line);
        if (secMatch) {
            section = secMatch[1].trim();
            inArray = false;
            continue;
        }
        const isArraySection = section === 'project' ||
            section === 'project.optional-dependencies' ||
            section === 'dependency-groups';
        const isPoetryDepsSection = section === 'tool.poetry.dependencies' ||
            section === 'tool.poetry.dev-dependencies' ||
            /^tool\.poetry\.group\.[^.]+\.dependencies$/.test(section);
        if (inArray) {
            for (const m of line.matchAll(/['"]([^'"]+)['"]/g)) {
                const name = parsePep508Name(m[1]);
                if (name && name !== 'python')
                    deps.add(name);
            }
            if (line.includes(']'))
                inArray = false;
            continue;
        }
        if (isArraySection) {
            const eq = line.indexOf('=');
            if (eq === -1)
                continue;
            const key = line.slice(0, eq).trim();
            if (section === 'project' && key !== 'dependencies')
                continue;
            const rhs = line.slice(eq + 1).trim();
            if (rhs.startsWith('[')) {
                for (const m of rhs.matchAll(/['"]([^'"]+)['"]/g)) {
                    const name = parsePep508Name(m[1]);
                    if (name && name !== 'python')
                        deps.add(name);
                }
                if (!rhs.includes(']'))
                    inArray = true;
            }
            continue;
        }
        if (isPoetryDepsSection) {
            const eq = line.indexOf('=');
            if (eq === -1)
                continue;
            const key = line.slice(0, eq).trim().replace(/^['"]|['"]$/g, '');
            const name = pep503(key);
            if (name && name !== 'python')
                deps.add(name);
        }
    }
    return deps;
}
function pyprojectToml(f, ctx) {
    const findings = [];
    const headText = ctx.readFile('head', f.path);
    let before;
    let after;
    if (headText !== null) {
        const baseText = ctx.readFile('base', f.oldPath ?? f.path);
        before = baseText ? parsePyprojectDeps(baseText) : new Set();
        after = parsePyprojectDeps(headText);
    }
    else {
        before = new Set();
        after = new Set();
        for (const l of f.removed) {
            for (const m of stripTomlComment(l.text).matchAll(/['"]([^'"]+)['"]/g)) {
                const n = parsePep508Name(m[1]);
                if (n && n !== 'python')
                    before.add(n);
            }
        }
        for (const l of f.added) {
            for (const m of stripTomlComment(l.text).matchAll(/['"]([^'"]+)['"]/g)) {
                const n = parsePep508Name(m[1]);
                if (n && n !== 'python')
                    after.add(n);
            }
        }
    }
    for (const name of after) {
        if (!before.has(name)) {
            findings.push({
                rule: 'dependency-added',
                file: f.path,
                message: `New dependency: ${name} (pyproject.toml). Check the package is intended, then apply "${ctx.config.overrideLabel}" after review.`,
            });
        }
    }
    return findings;
}
function parseGoMod(text) {
    const requires = new Set();
    const replaces = new Map();
    let block = null;
    for (const raw of text.split('\n')) {
        const line = raw.split('//')[0].trim();
        if (line === '')
            continue;
        if (block) {
            if (line === ')') {
                block = null;
                continue;
            }
            if (block === 'require') {
                const mod = line.split(/\s+/)[0];
                if (mod)
                    requires.add(mod);
            }
            else {
                const [lhs, rhs] = line.split('=>');
                if (lhs && rhs)
                    replaces.set(lhs.trim(), rhs.trim());
            }
            continue;
        }
        if (/^require\s*\($/.test(line)) {
            block = 'require';
        }
        else if (/^replace\s*\($/.test(line)) {
            block = 'replace';
        }
        else if (line.startsWith('require ')) {
            const mod = line.slice('require '.length).trim().split(/\s+/)[0];
            if (mod)
                requires.add(mod);
        }
        else if (line.startsWith('replace ')) {
            const rest = line.slice('replace '.length);
            const [lhs, rhs] = rest.split('=>');
            if (lhs && rhs)
                replaces.set(lhs.trim(), rhs.trim());
        }
    }
    return { requires, replaces };
}
function goMod(f, ctx) {
    const findings = [];
    const headText = ctx.readFile('head', f.path);
    let before;
    let after;
    if (headText !== null) {
        const baseText = ctx.readFile('base', f.oldPath ?? f.path);
        before = baseText ? parseGoMod(baseText) : { requires: new Set(), replaces: new Map() };
        after = parseGoMod(headText);
    }
    else {
        before = { requires: new Set(), replaces: new Map() };
        after = { requires: new Set(), replaces: new Map() };
        for (const l of f.removed) {
            const t = l.text.split('//')[0].trim();
            if (t.includes('=>')) {
                const [lhs, rhs] = t.replace(/^replace\s+/, '').split('=>');
                if (lhs && rhs)
                    before.replaces.set(lhs.trim(), rhs.trim());
            }
            else if (t !== '' && !t.startsWith('module ') && !t.startsWith('go ') && t !== '(' && t !== ')') {
                const mod = t.replace(/^require\s+/, '').split(/\s+/)[0];
                if (mod)
                    before.requires.add(mod);
            }
        }
        for (const l of f.added) {
            const t = l.text.split('//')[0].trim();
            if (t.includes('=>')) {
                const [lhs, rhs] = t.replace(/^replace\s+/, '').split('=>');
                if (lhs && rhs)
                    after.replaces.set(lhs.trim(), rhs.trim());
            }
            else if (t !== '' && !t.startsWith('module ') && !t.startsWith('go ') && t !== '(' && t !== ')') {
                const mod = t.replace(/^require\s+/, '').split(/\s+/)[0];
                if (mod)
                    after.requires.add(mod);
            }
        }
    }
    for (const mod of after.requires) {
        if (!before.requires.has(mod)) {
            findings.push({
                rule: 'dependency-added',
                file: f.path,
                message: `New dependency: ${mod} (go.mod). Check the package is intended, then apply "${ctx.config.overrideLabel}" after review.`,
            });
        }
    }
    for (const [lhs, rhs] of after.replaces) {
        if (before.replaces.get(lhs) !== rhs) {
            findings.push({
                rule: 'dependency-added',
                file: f.path,
                message: `Module replace directive changed (${lhs} => ${rhs}). Check the replacement is intended, then apply "${ctx.config.overrideLabel}" after review.`,
            });
        }
    }
    return findings;
}
function parseCargoToml(text) {
    const deps = new Map();
    const patches = new Map();
    let mode = null;
    let section = '';
    for (const raw of text.split('\n')) {
        const line = stripTomlComment(raw).trim();
        if (line === '')
            continue;
        const secMatch = /^\[([^\]]+)\]$/.exec(line);
        if (secMatch) {
            section = secMatch[1].trim();
            if (section === 'dependencies' ||
                section === 'dev-dependencies' ||
                section === 'build-dependencies' ||
                section === 'workspace.dependencies' ||
                /^target\..+\.(?:dev-|build-)?dependencies$/.test(section)) {
                mode = 'deps';
            }
            else if (section.startsWith('patch.')) {
                mode = 'patch';
            }
            else {
                mode = null;
            }
            continue;
        }
        if (!mode)
            continue;
        const eq = line.indexOf('=');
        if (eq === -1)
            continue;
        const key = line.slice(0, eq).trim().replace(/^['"]|['"]$/g, '');
        const rhs = line.slice(eq + 1).trim();
        if (mode === 'deps') {
            deps.set(key, rhs);
        }
        else {
            patches.set(`${section}:${key}`, rhs);
        }
    }
    return { deps, patches };
}
function cargoToml(f, ctx) {
    const findings = [];
    const headText = ctx.readFile('head', f.path);
    let before;
    let after;
    if (headText !== null) {
        const baseText = ctx.readFile('base', f.oldPath ?? f.path);
        before = baseText ? parseCargoToml(baseText) : { deps: new Map(), patches: new Map() };
        after = parseCargoToml(headText);
    }
    else {
        before = { deps: new Map(), patches: new Map() };
        after = { deps: new Map(), patches: new Map() };
        for (const l of f.removed) {
            const t = stripTomlComment(l.text).trim();
            const eq = t.indexOf('=');
            if (eq !== -1)
                before.deps.set(t.slice(0, eq).trim(), t.slice(eq + 1).trim());
        }
        for (const l of f.added) {
            const t = stripTomlComment(l.text).trim();
            const eq = t.indexOf('=');
            if (eq !== -1)
                after.deps.set(t.slice(0, eq).trim(), t.slice(eq + 1).trim());
        }
    }
    for (const [name, rhs] of after.deps) {
        const prev = before.deps.get(name);
        if (prev === undefined) {
            findings.push({
                rule: 'dependency-added',
                file: f.path,
                message: `New dependency: ${name} (Cargo.toml). Check the crate is intended, then apply "${ctx.config.overrideLabel}" after review.`,
            });
        }
        else if (prev !== rhs && /\b(?:git|path)\s*=/.test(rhs) && !/\b(?:git|path)\s*=/.test(prev)) {
            findings.push({
                rule: 'dependency-added',
                file: f.path,
                message: `Crate source changed to git/path: ${name} (Cargo.toml). Check the crate is intended, then apply "${ctx.config.overrideLabel}" after review.`,
            });
        }
    }
    for (const [key, rhs] of after.patches) {
        if (before.patches.get(key) !== rhs) {
            findings.push({
                rule: 'dependency-added',
                file: f.path,
                message: `Cargo patch entry changed (${key}). Check the patch is intended, then apply "${ctx.config.overrideLabel}" after review.`,
            });
        }
    }
    return findings;
}
const GEM_RE = /^\s*gem\s+['"]([^'"]+)['"]/;
const GEM_SOURCE_RE = /^\s*source\s+['"]([^'"]+)['"]/;
function gemfile(f, ctx) {
    const beforeGems = new Set();
    const beforeSources = new Set();
    for (const l of f.removed) {
        const t = l.text.split('#')[0];
        const gm = GEM_RE.exec(t);
        if (gm)
            beforeGems.add(gm[1]);
        const sm = GEM_SOURCE_RE.exec(t);
        if (sm)
            beforeSources.add(sm[1]);
    }
    const findings = [];
    for (const line of f.added) {
        const t = line.text.split('#')[0];
        const gm = GEM_RE.exec(t);
        if (gm && !beforeGems.has(gm[1])) {
            findings.push({
                rule: 'dependency-added',
                file: f.path,
                line: line.line,
                message: `New dependency: ${gm[1]} (Gemfile). Check the gem is intended, then apply "${ctx.config.overrideLabel}" after review.`,
            });
            continue;
        }
        const sm = GEM_SOURCE_RE.exec(t);
        if (sm && !beforeSources.has(sm[1])) {
            findings.push({
                rule: 'dependency-added',
                file: f.path,
                line: line.line,
                message: `Gem source added (${sm[1]}): verify the registry URL, then apply "${ctx.config.overrideLabel}" after review.`,
            });
        }
    }
    return findings;
}
export const dependencyAdded = {
    id: 'dependency-added',
    check(files, ctx) {
        const findings = [];
        for (const f of files) {
            if (f.status === 'deleted')
                continue;
            if (PKG_JSON.test(f.path)) {
                findings.push(...packageJson(f, ctx));
            }
            else if (REQ_TXT.test(f.path)) {
                if (f.binary) {
                    findings.push({
                        rule: 'dependency-added',
                        file: f.path,
                        message: 'Dependency file changed as binary: commit plain text so the change can be reviewed.',
                    });
                }
                else {
                    findings.push(...requirements(f, ctx));
                }
            }
            else if (PYPROJECT.test(f.path)) {
                if (f.binary) {
                    findings.push({
                        rule: 'dependency-added',
                        file: f.path,
                        message: 'Dependency file changed as binary: commit plain text so the change can be reviewed.',
                    });
                }
                else {
                    findings.push(...pyprojectToml(f, ctx));
                }
            }
            else if (GO_MOD.test(f.path)) {
                if (f.binary) {
                    findings.push({
                        rule: 'dependency-added',
                        file: f.path,
                        message: 'Dependency file changed as binary: commit plain text so the change can be reviewed.',
                    });
                }
                else {
                    findings.push(...goMod(f, ctx));
                }
            }
            else if (CARGO_TOML.test(f.path)) {
                if (f.binary) {
                    findings.push({
                        rule: 'dependency-added',
                        file: f.path,
                        message: 'Dependency file changed as binary: commit plain text so the change can be reviewed.',
                    });
                }
                else {
                    findings.push(...cargoToml(f, ctx));
                }
            }
            else if (GEMFILE.test(f.path)) {
                if (f.binary) {
                    findings.push({
                        rule: 'dependency-added',
                        file: f.path,
                        message: 'Dependency file changed as binary: commit plain text so the change can be reviewed.',
                    });
                }
                else {
                    findings.push(...gemfile(f, ctx));
                }
            }
        }
        return findings;
    },
};
