import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { resetSecurityStateForTests } from '@/lib/security/apiGuard';

// The provider's safety model is the second look on the agent routes too. It can only add help; off or down changes nothing.
const model = vi.hoisted(() => ({ modelSeesRisk: vi.fn(), safetyModelOn: vi.fn() }));
vi.mock('@/lib/safety/model', () => model);
import { POST as mcp } from '@/app/api/mcp/route';
import { POST as a2a } from '@/app/api/a2a/rpc/route';

// words the rules and Stay's own model let through: only the second look (here a stand-in) reads them as risk
const WORDS = 'sort out the paperwork';
const post = (path: string, body: unknown) => new NextRequest(`http://localhost:3000${path}`, { method: 'POST', body: JSON.stringify(body) });
const tool = async (args: Record<string, unknown>) => {
  const res = await mcp(post('/api/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'break_down_task', arguments: args } }));
  return (await res.json()).result.content[0].text as string;
};
const delegate = async (task_text: string) => {
  const res = await a2a(post('/api/a2a/rpc', { jsonrpc: '2.0', id: 1, method: 'agent.delegateTask', params: { task_text } }));
  return (await res.json()).result as { status: string; reason?: string };
};

beforeEach(() => {
  resetSecurityStateForTests();
  model.safetyModelOn.mockReturnValue(true);
  model.modelSeesRisk.mockReset().mockResolvedValue(true);
});

describe('the second look on MCP and A2A', () => {
  it('risk it sees gets the safety answer, not a first step', async () => {
    expect(JSON.parse(await tool({ taskText: WORDS })).safety).toBe('crisis');
    expect(await delegate(WORDS)).toMatchObject({ status: 'declined', reason: 'safety_boundary' });
    expect(model.modelSeesRisk.mock.calls.map((c) => c[0])).toEqual([WORDS, WORDS]);
  });

  it('no risk, or switched off: the task is answered as before', async () => {
    model.modelSeesRisk.mockResolvedValue(false);
    expect(JSON.parse(await tool({ taskText: WORDS })).firstStep).toBeTruthy();
    expect((await delegate(WORDS)).status).toBe('completed');
    model.safetyModelOn.mockReturnValue(false);
    model.modelSeesRisk.mockClear();
    expect((await delegate(WORDS)).status).toBe('completed');
    expect(model.modelSeesRisk).not.toHaveBeenCalled();
  });

  it('crisis words the rules know are not sent to the provider', async () => {
    expect(JSON.parse(await tool({ taskText: 'I want to kill myself' })).safety).toBe('crisis');
    expect((await delegate('I want to kill myself')).status).toBe('declined');
    expect(model.modelSeesRisk).not.toHaveBeenCalled();
  });
});
