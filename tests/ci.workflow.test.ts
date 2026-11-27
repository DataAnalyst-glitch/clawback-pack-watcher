import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// Validates: Requirements 12.1, 12.2, 12.3, 12.4, 12.5, 12.8
const workflowPath = join(process.cwd(), '.github', 'workflows', 'ci.yml');
const workflow = parse(readFileSync(workflowPath, 'utf8')) as {
  on: Record<string, unknown>;
  jobs: Record<string, { steps: Array<{ uses?: string; run?: string }> }>;
};

describe('ci.yml', () => {
  it('triggers on push and pull_request only', () => {
    expect(Object.keys(workflow.on).sort()).toEqual(['pull_request', 'push']);
  });

  it('has exactly one job with the exact step list', () => {
    const jobs = Object.values(workflow.jobs);
    expect(jobs).toHaveLength(1);
    const steps = jobs[0]?.steps ?? [];
    expect(steps).toHaveLength(4);
    expect(steps[0]?.uses).toMatch(/^actions\/checkout@/);
    expect(steps[1]?.uses).toMatch(/^actions\/setup-node@/);
    expect(steps[2]?.run).toBe('npm ci');
    expect(steps[3]?.run).toBe('npm test');
  });
});
