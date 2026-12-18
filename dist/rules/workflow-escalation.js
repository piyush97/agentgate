const WORKFLOW = /^\.github\/(?:workflows\/[^/]+|actions\/.+\/action)\.ya?ml$/;
const PATTERNS = [
    [/\bpull_request_target\b/, 'pull_request_target runs with a write token and secrets'],
    [/\bworkflow_run\b/, 'workflow_run runs with base-branch write token and secrets'],
    [/permissions:\s*['"]?write-all['"]?\b/, 'write-all permissions granted'],
    [/(?:^|[\s{,])(?:contents|id-token|actions|packages|pull-requests|issues|deployments|security-events|statuses|checks|attestations):\s*['"]?write['"]?(?:[\s},#]|$)/, 'write permission granted'],
    [/\$\{\{\s*secrets\./, 'secret referenced'],
    [/\$\{\{\s*github\.(?:head_ref|event\.[\w.[\]*]*\.(?:title|body|ref|label|name|email|message))\b/, 'untrusted input interpolated into the workflow'],
    [/^\s*-?\s*uses:\s*['"]?(?!\.\/|docker:\/\/)[^@\s#'"]+@(?![0-9a-f]{40}(?:['"]?(?:\s|#|$)))[^\s'"]+/, 'action not pinned to a full commit SHA'],
];
export const workflowEscalation = {
    id: 'workflow-escalation',
    check(files, ctx) {
        const findings = [];
        for (const f of files) {
            if (!WORKFLOW.test(f.path))
                continue;
            for (const line of f.added) {
                if (/^\s*#/.test(line.text))
                    continue;
                for (const [pattern, detail] of PATTERNS) {
                    if (pattern.test(line.text)) {
                        findings.push({
                            rule: 'workflow-escalation',
                            file: f.path,
                            line: line.line,
                            message: `${detail}: fix it, or get security review and apply "${ctx.config.overrideLabel}".`,
                        });
                    }
                }
            }
        }
        return findings;
    },
};
