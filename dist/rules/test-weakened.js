import { compileGlobs } from '../glob.js';
const SKIP = /\b(?:it|test|describe)(?:\.(?:concurrent|describe))?\.(?:skip|only|todo|fixme|failing)\s*[(.]|^\s*(?:[fx](?:it|describe|context|specify)|skip)(?:\s*\(\s*|\s+)['"`]|^\s*[fx](?:describe|context)\s+[A-Z]|\bpytest\.(?:skip|xfail)\s*\(|\bself\.skipTest\s*\(|\[(?:[^\]]*[\s,])?Ignore\b|#\[ignore\b|\b(?:xit|xtest|xdescribe)\s*\(|@pytest\.mark\.(?:skip|xfail)|@unittest\.skip|\bt\.Skip(?:Now|f)?\s*\(|@Disabled\b|@Ignore\b|\bActiveIssue\b|\[(?:Fact|Theory)\b[^\]]*\bSkip\s*=/;
const ASSERT = /\b(?:expect|assert\w*)\s*[.(]|\bself\.assert\w+\s*\(|\bt\.(?:Error|Errorf|Fatal|Fatalf|Fail|FailNow)\s*\(|\brequire\.\w+\s*\(|\b(?:Assert|CollectionAssert|StringAssert)\.\w+\s*[(<]|\b(?:debug_)?assert\w*!\s*\(|\b(?:EXPECT|ASSERT)_[A-Z_]+\s*\(|^\s*assert\s+(?!=[^=])/;
function stripCommentLine(text) {
    const trimmed = text.trimStart();
    if (trimmed.startsWith('//') ||
        trimmed.startsWith('#') ||
        trimmed.startsWith('--') ||
        trimmed.startsWith('/*') ||
        trimmed.startsWith('*')) {
        return '';
    }
    return text;
}
export function isTestPath(path, globs) {
    return compileGlobs(globs)(path);
}
export const testWeakened = {
    id: 'test-weakened',
    check(files, ctx) {
        const matchTest = compileGlobs(ctx.config.testGlobs);
        const isTest = (p) => p !== null && matchTest(p);
        const structuralFindings = [];
        const renamedFindings = [];
        const skipFindings = [];
        let net = 0;
        let worst = null;
        for (const f of files) {
            const pathIsTest = isTest(f.path);
            if (f.status === 'deleted' && pathIsTest) {
                structuralFindings.push({
                    rule: 'test-weakened',
                    file: f.path,
                    message: `Test file deleted: restore it, or have a reviewer apply "${ctx.config.overrideLabel}".`,
                });
            }
            else if (f.binary && pathIsTest) {
                structuralFindings.push({
                    rule: 'test-weakened',
                    file: f.path,
                    message: `Binary test file changed: commit the source file, or have a reviewer apply "${ctx.config.overrideLabel}".`,
                });
            }
            if (f.status === 'renamed' && isTest(f.oldPath) && !pathIsTest) {
                renamedFindings.push({
                    rule: 'test-weakened',
                    file: f.path,
                    message: `Test moved out of the test paths (${f.oldPath} -> ${f.path}): move it back, or have a reviewer apply "${ctx.config.overrideLabel}".`,
                });
            }
            if (!pathIsTest)
                continue;
            for (const line of f.added) {
                if (SKIP.test(line.text)) {
                    skipFindings.push({
                        rule: 'test-weakened',
                        file: f.path,
                        line: line.line,
                        message: `Test disabled or focused (${line.text.trim().slice(0, 120)}): remove the marker, or have a reviewer apply "${ctx.config.overrideLabel}".`,
                    });
                }
            }
            if (f.status !== 'deleted') {
                let added = 0;
                for (const l of f.added) {
                    if (ASSERT.test(stripCommentLine(l.text)))
                        added++;
                }
                let removed = 0;
                for (const l of f.removed) {
                    if (ASSERT.test(stripCommentLine(l.text)))
                        removed++;
                }
                net += added - removed;
                const loss = removed - added;
                if (loss > 0 && (worst === null || loss > worst.loss))
                    worst = { file: f.path, loss };
            }
        }
        const findings = [...structuralFindings, ...renamedFindings, ...skipFindings];
        if (net < 0 && worst !== null) {
            findings.push({
                rule: 'test-weakened',
                file: worst.file,
                message: `Net ${-net} assertion(s) removed across test files: add the assertions back, or have a reviewer apply "${ctx.config.overrideLabel}".`,
            });
        }
        return findings;
    },
};
