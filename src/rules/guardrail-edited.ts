import { compileGlobs } from '../glob.ts';
import type { FileDiff, RawFinding, Rule, RuleContext } from '../types.ts';

export const guardrailEdited: Rule = {
  id: 'guardrail-edited',

  check(files: FileDiff[], ctx: RuleContext): RawFinding[] {
    const findings: RawFinding[] = [];
    const matchProtected = compileGlobs(ctx.config.protectedPaths);
    const protectedMatch = (p: string | null): boolean => p !== null && matchProtected(p);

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
