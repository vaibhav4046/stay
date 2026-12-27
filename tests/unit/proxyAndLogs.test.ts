import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getClientIp, resetSecurityStateForTests, verifySameOrigin } from '@/lib/security/apiGuard';
import { POST as chat } from '@/app/api/voice/chat/route';

const req = (headers: Record<string, string>) => new NextRequest('http://app.internal/api/x', { method: 'POST', headers });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  resetSecurityStateForTests();
});

describe('behind a load balancer', () => {
  it('takes the address the balancer added, not the one the caller wrote', () => {
    const r = req({ 'x-forwarded-for': '6.6.6.6, 203.0.113.9' });
    expect(getClientIp(r)).toBe('6.6.6.6'); // unchanged default (Vercel rewrites the header itself)
    vi.stubEnv('STAY_TRUSTED_PROXY_HOPS', '1');
    expect(getClientIp(r)).toBe('203.0.113.9');
  });

  it('accepts the public origin it is told about, whatever Host the proxy sends', () => {
    const r = () => req({ host: 'internal:3000', origin: 'https://stay.example.org' });
    expect(verifySameOrigin(r())?.status).toBe(403);
    vi.stubEnv('STAY_PUBLIC_ORIGIN', 'https://stay.example.org');
    expect(verifySameOrigin(r())).toBeNull();
    expect(verifySameOrigin(req({ host: 'internal:3000', origin: 'https://evil.example' }))?.status).toBe(403);
  });
});

describe('server logs', () => {
  it('never repeats what the person said when a model call goes wrong', async () => {
    vi.stubEnv('GROQ_API_KEY', 'test-key');
    const inBand = `event: error\ndata: ${JSON.stringify({ error: { code: 'tool_use_failed', failed_generation: '<function=app>{"task":"SENTINEL my diagnosis"}' } })}\n\n`;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(inBand, { status: 200, headers: { 'content-type': 'text/event-stream' } })));
    const logged: unknown[] = [];
    const spies = (['log', 'warn', 'error'] as const).map((m) => vi.spyOn(console, m).mockImplementation((...a) => void logged.push(...a)));
    const res = await chat(new NextRequest('http://localhost/api/voice/chat', { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: 'help me start my tax form' }] }) }));
    await res.text();
    spies.forEach((s) => s.mockRestore());
    expect(JSON.stringify(logged)).toContain('model_stream_error_in_band');
    expect(JSON.stringify(logged)).not.toContain('SENTINEL');
  });
});
