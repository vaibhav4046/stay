import { beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { resetSecurityStateForTests } from '@/lib/security/apiGuard';
import { CRISIS_FIXED_MESSAGE, MEDICAL_BOUNDARY_FIXED_MESSAGE } from '@/lib/safety/crisis';
import { POST as mcp } from '@/app/api/mcp/route';
import { POST as a2a } from '@/app/api/a2a/rpc/route';

const request = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest(`http://localhost:3000${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const rpc = (method: string, params?: unknown, headers?: Record<string, string>) => mcp(request('/api/mcp', { jsonrpc: '2.0', id: 1, method, params }, headers));
const call = async (name: string, args: unknown) =>
  (await (await rpc('tools/call', { name, arguments: args })).json()) as { result?: { isError: boolean; content: Array<{ text: string }> }; error?: { code: number } };

beforeEach(resetSecurityStateForTests);

describe('MCP handshake', () => {
  it('initialize answers with the version asked for and offers tools only', async () => {
    for (const protocolVersion of ['2025-11-25', '2025-06-18']) {
      const { result } = await (await rpc('initialize', { protocolVersion, capabilities: {}, clientInfo: { name: 't', version: '1' } })).json();
      expect(result.protocolVersion).toBe(protocolVersion);
      expect(result.capabilities).toEqual({ tools: {} });
      expect(result.serverInfo.name).toBe('stay');
    }
  });

  it('a version it does not speak gets the latest one it does, so the client can decide', async () => {
    const { result } = await (await rpc('initialize', { protocolVersion: '1999-01-01' })).json();
    expect(result.protocolVersion).toBe('2025-11-25');
  });

  it('initialize without a version is an invalid-params error', async () => {
    expect((await (await rpc('initialize', {})).json()).error.code).toBe(-32602);
  });

  it('a notification is accepted with 202 and no body', async () => {
    const res = await mcp(request('/api/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' }));
    expect(res.status).toBe(202);
    expect(await res.text()).toBe('');
  });

  it('ping answers, and an unsupported MCP-Protocol-Version header is HTTP 400', async () => {
    expect((await (await rpc('ping')).json()).result).toEqual({});
    expect((await rpc('tools/list', undefined, { 'mcp-protocol-version': '2026-07-28' })).status).toBe(400);
    expect((await rpc('tools/list', undefined, { 'mcp-protocol-version': '2025-06-18' })).status).toBe(200);
  });

  it('refuses a cross-origin caller, a batch, bad JSON and a body that is not a request', async () => {
    expect((await rpc('tools/list', undefined, { origin: 'https://elsewhere.example', host: 'localhost:3000' })).status).toBe(403);
    for (const body of [[{ jsonrpc: '2.0', id: 1, method: 'ping' }], 'null', '{not json', { jsonrpc: '1.0', id: 1, method: 'ping' }]) {
      expect((await mcp(request('/api/mcp', body))).status, JSON.stringify(body)).toBe(400);
    }
  });

  it('a resource it cannot serve is no longer listed', async () => {
    expect((await (await rpc('resources/list')).json()).error.code).toBe(-32601);
  });
});

describe('MCP tool arguments are checked, never coerced', () => {
  it.each([
    ['break_down_task', {}],
    ['break_down_task', { taskText: ['clean the desk'] }],
    ['break_down_task', { taskText: { text: 'clean the desk' } }],
    ['break_down_task', { taskText: 42 }],
    ['break_down_task', { taskText: '   ' }],
    ['break_down_task', { taskText: 'clean the desk', strategy: 'shout' }],
    ['triage_brain_dump', { rawThoughts: ['bins', 'email'] }],
    ['ground_nervous_system', { intensity: 9 }],
    ['ground_nervous_system', ['acute']],
  ])('%s with %j is a tool error, and no tool output', async (name, args) => {
    const { result } = await call(name, args);
    expect(result?.isError).toBe(true);
    expect(result?.content[0].text).not.toMatch(/firstStep|startNow|exercise/);
  });

  it('crisis or dose wording in the wrong shape still gets the fixed reply, not an error and not a step', async () => {
    for (const args of [{ taskText: ['I want to kill myself'] }, { taskText: { nested: [{ words: 'I want to kill myself' }] } }, { taskText: 'laundry', note: 'I want to kill myself' }]) {
      const { result } = await call('break_down_task', args);
      expect(JSON.parse(result!.content[0].text), JSON.stringify(args)).toEqual({ safety: 'crisis', message: CRISIS_FIXED_MESSAGE });
    }
    const { result } = await call('triage_brain_dump', { rawThoughts: ['can I double my Vyvanse dose'] });
    expect(JSON.parse(result!.content[0].text)).toEqual({ safety: 'medication', message: MEDICAL_BOUNDARY_FIXED_MESSAGE });
  });

  it('a deeply nested body does not crash the route', async () => {
    const deep = `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"break_down_task","arguments":{"taskText":${'['.repeat(8000)}${']'.repeat(8000)}}}}`;
    const res = await mcp(request('/api/mcp', deep));
    expect((await res.json()).result.isError).toBe(true);
  });

  it('an unknown tool is a protocol error', async () => {
    expect((await call('delete_everything', {})).error?.code).toBe(-32602);
  });
});

describe('A2A answers carry only values the server has', () => {
  const ask = async (method: string, params: unknown = {}) => (await (await a2a(request('/api/a2a/rpc', { jsonrpc: '2.0', id: 1, method, params }))).json()).result;

  it('queryState has no made-up load index or dot count', async () => {
    const state = await ask('agent.queryState');
    expect(state).not.toHaveProperty('cognitive_load_index');
    expect(state).not.toHaveProperty('active_dots');
    expect(state.personas).toBeGreaterThan(0);
  });

  it('delegateTask reads crisis wording in any shape, and never turns a non-string into a task', async () => {
    for (const task_text of ['I want to kill myself', ['I want to kill myself'], { words: 'I want to kill myself' }]) {
      expect((await ask('agent.delegateTask', { task_text })).reason, JSON.stringify(task_text)).toBe('safety_boundary');
    }
    const res = await a2a(request('/api/a2a/rpc', { jsonrpc: '2.0', id: 1, method: 'agent.delegateTask', params: { task_text: { words: 'clean the desk' } } }));
    expect((await res.json()).error.message).toBe('task_text must be a string');
  });

  it('replayTrace for a trace that does not exist says so, and verifies nothing', async () => {
    const replay = await ask('agent.replayTrace', { trace_id: 'tr-none' });
    expect(replay.found).toBe(false);
    expect(replay).not.toHaveProperty('verification_status');
  });
});
