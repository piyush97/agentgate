import { compileGlobs } from '../glob.js';
export const guardrailEdited = {
    id: 'guardrail-edited',
    check(files, ctx) {
        const findings = [];
        const matchProtected = compileGlobs(ctx.config.protectedPaths);
        const protectedMatch = (p) => p !== null && matchProtected(p);
        for (const f of files) {
            if (protectedMatch(f.path) || protectedMatch(f.oldPath)) {
                findings.push({
                    rule: 'guardrail-edited',
                    file: f.path,
                    message: `Protected path changed (${f.status}): this file guards the gate, so a code owner must review it before merge.`,
                });
            }
        }
        return findings;
    },
};
