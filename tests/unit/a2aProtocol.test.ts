import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import agentCard from '@/../public/.well-known/agent.json';
import { tracer } from '@/lib/telemetry/openInference';

describe('Linux Foundation Agent-to-Agent (A2A) Protocol v1.0', () => {
  it('public/.well-known/agent.json has the Agent Card fields', () => {
    expect(agentCard.protocol_version).toBe('1.0');
    expect(agentCard.agent_id).toBe('urn:stay:companion:voice-initiator-v1');
    expect(agentCard.name).toContain('Stay');
    expect(agentCard.endpoints.rpc).toContain('/api/a2a/rpc');
    expect(agentCard.capabilities.delegation.supports_task_delegation).toBe(true);
    expect(agentCard.capabilities.audio.input_format).toBe('audio/pcm;rate=24000;bits=16;encoding=little-endian');
    expect(agentCard.security).toEqual({ auth_type: 'bearer' });
  });

  it('the Agent Card names only what exists: every endpoint has a route, and there is no placeholder signature', () => {
    for (const url of Object.values(agentCard.endpoints)) {
      const path = new URL(url).pathname;
      expect(existsSync(join(process.cwd(), 'src/app', path, 'route.ts')), path).toBe(true);
    }
    expect(agentCard).not.toHaveProperty('signature');
  });

  it('OpenInference tracer generates valid spans and exports standard OTLP JSON', () => {
    const traceId = tracer.startTrace('session-test-01');
    expect(traceId).toMatch(/^tr-/);

    const rootSpan = tracer.startSpan(traceId, 'RootAgentTurn', 'AGENT', { 'agent.name': 'Stay' });
    const toolSpan = tracer.startSpan(traceId, 'ExecuteTaskShrinking', 'TOOL', { tool: 'shrink' }, rootSpan);

    tracer.endSpan(toolSpan, { firstStep: 'Take out notebook' });
    tracer.endSpan(rootSpan, { outcome: 'success' });

    const trace = tracer.getTrace(traceId);
    expect(trace).not.toBeNull();
    expect(trace?.spans.length).toBe(2);
    expect(trace?.spans[0].attributes['openinference.span.kind']).toBe('TOOL');
    expect(trace?.spans[1].attributes['openinference.span.kind']).toBe('AGENT');

    const otlp = tracer.exportTraceToOtlp(traceId);
    expect(otlp).not.toBeNull();
    expect((otlp as any).resourceSpans[0].scopeSpans[0].spans.length).toBe(2);
  });

});
