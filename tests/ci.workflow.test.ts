import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// Validates: Requirements 12.1, 12.2, 12.3, 12.4, 12.5, 12.8
const workflowPath = join(process.cwd(), '.github', 'workflows', 'ci.yml');
const workflow = parse(readFileSync(workflowPath, 'utf8')) as {
  on: Record<string, unknown>;
  jobs: Record<string, { 'runs-on'?: string; steps: Array<{ uses?: string; run?: string; with?: Record<string, unknown> }> }>;
};

describe('ci.yml', () => {
  it('triggers on push and pull_request only', () => {
    expect(Object.keys(workflow.on).sort()).toEqual(['pull_request', 'push']);
  });

  it('has exactly one job with the exact step list', () => {
    const jobs = Object.values(workflow.jobs);
    expect(jobs).toHaveLength(1);
    const steps = jobs[0]?.steps ?? [];
    expect(steps).toHaveLength(7);
    expect(steps[0]?.uses).toMatch(/^actions\/checkout@/);
    expect(steps[1]?.uses).toMatch(/^actions\/setup-node@/);
    expect(steps.slice(2).map((step) => step.run)).toEqual([
      'npm ci',
      'npm run typecheck',
      'npm test',
      'npm run build',
      'npm run verify:board',
    ]);
  });
  // The readOnlyGuard tests expect Windows paths, and Map.groupBy needs Node 21 or later.
  it('runs on Windows with the Node major version in .nvmrc and package.json engines', () => {
    const job = Object.values(workflow.jobs)[0];
    expect(job?.['runs-on']).toBe('windows-latest');
    const nodeVersion = String(job?.steps[1]?.with?.['node-version']);
    expect(nodeVersion).toBe('22');
    expect(readFileSync(join(process.cwd(), '.nvmrc'), 'utf8').trim()).toBe(nodeVersion);
    const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as { engines: { node: string } };
    expect(pkg.engines.node).toBe('>=' + nodeVersion);
  });
});
