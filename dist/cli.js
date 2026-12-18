#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { collect, collectLocal } from './collect.js';
import { runGate, verdictOf } from './engine.js';
import { toJson, toMarkdown } from './report.js';
import { GateError } from './types.js';
const USAGE = 'Usage: agentgate check (--base <ref> [--head <ref>] | --staged | --working-tree) [--config <path>] [--format md|json]';
export function main(argv, io) {
    let values;
    let positionals;
    try {
        const parsed = parseArgs({
            args: argv,
            strict: true,
            allowPositionals: true,
            options: {
                base: { type: 'string' },
                head: { type: 'string' },
                staged: { type: 'boolean' },
                'working-tree': { type: 'boolean' },
                config: { type: 'string' },
                format: { type: 'string' },
                help: { type: 'boolean', short: 'h' },
            },
        });
        values = parsed.values;
        positionals = parsed.positionals;
    }
    catch (e) {
        io.err(e.message);
        io.err(USAGE);
        return 2;
    }
    if (values.help) {
        io.out(USAGE);
        return 0;
    }
    if (positionals.length !== 1 || positionals[0] !== 'check') {
        io.err('agentgate: expected the "check" command');
        io.err(USAGE);
        return 2;
    }
    const modeCount = Number(Boolean(values.base)) + Number(Boolean(values.staged)) + Number(Boolean(values['working-tree']));
    if (modeCount !== 1) {
        io.err('agentgate check requires exactly one of --base <ref>, --staged, or --working-tree');
        io.err(USAGE);
        return 2;
    }
    if (values.head && !values.base) {
        io.err('agentgate: --head can only be used with --base');
        return 2;
    }
    const format = values.format ?? 'md';
    if (format !== 'md' && format !== 'json') {
        io.err(`agentgate: unknown --format "${format}", expected md or json`);
        return 2;
    }
    try {
        const { files, ctx } = values.staged
            ? collectLocal(io.cwd, 'staged', values.config)
            : values['working-tree']
                ? collectLocal(io.cwd, 'working-tree', values.config)
                : collect(io.cwd, values.base, values.head ?? 'HEAD', values.config);
        const findings = runGate(files, ctx);
        const verdict = verdictOf(findings);
        io.out(format === 'json' ? toJson(findings, verdict) : toMarkdown(findings, verdict));
        return verdict === 'block' ? 1 : 0;
    }
    catch (e) {
        if (e instanceof GateError) {
            io.err(e.message);
            return 2;
        }
        throw e;
    }
}
if (import.meta.main) {
    process.exitCode = main(process.argv.slice(2), { cwd: process.cwd(), out: console.log, err: console.error });
}
