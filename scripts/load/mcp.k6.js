/**
 * Load test (k6) for the deterministic agent tool route: POST /api/mcp, tools/call. No model is involved: the answer comes from
 * Stay's own rules, small local model and templates. It runs against a server on this machine only.
 *
 *   npm ci && npx next build
 *   STAY_AGENT_API_TOKEN=load-only npx next start -p 3000                 # terminal 1
 *   k6 run -e STAY_AGENT_API_TOKEN=load-only scripts/load/mcp.k6.js       # terminal 2 (k6: https://grafana.com/docs/k6)
 *
 * The route allows 30 calls a minute per caller. So that the handler is measured and not the limiter, each request claims its own
 * address and session. That works only on a self-hosted server with no proxy in front, which is why the target must be local.
 * Report with the result: the machine (cores, memory), that k6 ran on the same machine, and the request size printed below.
 */
import http from 'k6/http';
import { check } from 'k6';
import exec from 'k6/execution';

const target = __ENV.LOAD_URL || 'http://127.0.0.1:3000/api/mcp';
if (!/^http:\/\/(127\.0\.0\.1|localhost|host\.docker\.internal)(:\d+)?\//.test(target)) {
  throw new Error('Refusing to run: the load test targets a local server only.');
}
const token = __ENV.STAY_AGENT_API_TOKEN;
if (!token) throw new Error('Pass -e STAY_AGENT_API_TOKEN=<the value the server was started with>.');

const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'break_down_task', arguments: { taskText: 'reply to the landlord email about the bins' } } });

export const options = {
  vus: Number(__ENV.LOAD_VUS || 20),
  duration: __ENV.LOAD_DURATION || '30s',
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
  thresholds: { checks: ['rate>0.99'] },
};

export function setup() {
  console.log(`request body: ${body.length} bytes`);
}

export default function () {
  const n = exec.scenario.iterationInTest;
  const res = http.post(target, body, {
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      'x-forwarded-for': `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`,
      'x-stay-session-id': `load-${n}`,
    },
  });
  check(res, { 'status 200 with a first step': (r) => r.status === 200 && r.body.includes('firstStep') });
}
