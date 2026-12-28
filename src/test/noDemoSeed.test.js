import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const appSource = readFileSync(new URL('../App.jsx', import.meta.url), 'utf8');

describe('no hardcoded demo tasks for new accounts', () => {
  it('does not ship the Christina demo seed or master backlog', () => {
    expect(appSource).not.toContain('masterBacklog');
    expect(appSource).not.toContain('Finish Wellness & Growth App launch list');
    expect(appSource).not.toContain('Organize Legacy Within publishing files');
  });

  it('starts with an empty task list and never auto-inserts tasks on load', () => {
    expect(appSource).toContain('[tasks,setTasks]=useState([])');
    expect(appSource).not.toContain("from('tasks').insert(initial)");
    expect(appSource).not.toContain('missingBacklog');
  });

  it('clears tasks and logs when cloud load fails instead of showing demo data', () => {
    expect(appSource).toContain('setTasks([]);setLogs([]);');
    expect(appSource).toContain('Could not load cloud data: ');
  });
});
