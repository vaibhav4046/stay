import { NextRequest, NextResponse } from 'next/server';
import { buildDeterministicFirstStep } from '@/lib/coach/strategies';
import { fallbackTriage } from '@/lib/coach/triage';
import { attachGuardHeaders, guardPaidRoute, readBoundedJson } from '@/lib/security/apiGuard';
import { CRISIS_FIXED_MESSAGE, MEDICAL_BOUNDARY_FIXED_MESSAGE, detectMedicationAdviceRequest } from '@/lib/safety/crisis';
import { detectCrisisOnServer } from '@/lib/safety/server';
import { modelSeesRisk, safetyModelOn } from '@/lib/safety/model';
import { saidIn, stringsIn } from '@/lib/safety/stringsIn';

export const runtime = 'nodejs';

function checkAgentAuth(req: NextRequest): NextResponse | null {
  const configuredToken = process.env.STAY_AGENT_API_TOKEN?.trim();
  const requireAuth =
    Boolean(configuredToken) ||
    req.headers.get('x-stay-require-agent-auth') === '1' ||
    process.env.NODE_ENV === 'production';

  if (!requireAuth) return null;

  const authHeader = req.headers.get('authorization')?.trim() || '';
  const expected = configuredToken ? `Bearer ${configuredToken}` : '';
  if (!expected || authHeader !== expected) {
    return NextResponse.json(
      { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized: valid Bearer token required.' } },
      { status: 401 }
    );
  }
  return null;
}

interface McpTool {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

const MCP_TOOLS: McpTool[] = [
  {
    name: 'break_down_task',
    description: 'Gives one small first step, about two minutes long, for a task the person keeps avoiding.',
    inputSchema: {
      type: 'object',
      properties: {
        taskText: { type: 'string', description: 'The task the user is avoiding or feeling overwhelmed by.' },
        strategy: {
          type: 'string',
          enum: ['task_shrinking', 'implementation_intention', 'reframing', 'timeboxing'],
          description: 'Which strategy to use.',
        },
      },
      required: ['taskText'],
    },
  },
  {
    name: 'triage_brain_dump',
    description: 'Sorts messy thoughts into one thing to start now, a few for today, and the rest for later.',
    inputSchema: {
      type: 'object',
      properties: {
        rawThoughts: { type: 'string', description: 'Everything on the user’s mind in any order.' },
      },
      required: ['rawThoughts'],
    },
  },
  {
    name: 'ground_nervous_system',
    description: 'Gives a short breathing or 5-4-3-2-1 grounding exercise.',
    inputSchema: {
      type: 'object',
      properties: {
        intensity: { type: 'string', enum: ['mild', 'moderate', 'acute'], description: 'How overwhelmed the person is.' },
      },
    },
  },
];

/**
 * The handshake-based protocol revisions this route speaks (initialize, then requests). The stateless 2026-07-28 revision is not
 * implemented; a client that sends it gets HTTP 400 and, if it also speaks an older revision, falls back to `initialize`.
 */
const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18'] as const;

type RpcId = string | number | null;
type ToolArgs = Record<string, unknown>;

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const isOneOf = (v: unknown, allowed: readonly string[]) => v === undefined || (typeof v === 'string' && allowed.includes(v));

/** What is wrong with the arguments, or null. Nothing is coerced: a tool never runs on a value the schema does not describe. */
function argumentError(tool: McpTool, args: ToolArgs): string | null {
  for (const name of tool.inputSchema.required ?? []) {
    if (!isText(args[name])) return `${name} is required and must be a non-empty string.`;
  }
  for (const [name, spec] of Object.entries(tool.inputSchema.properties) as Array<[string, { enum?: string[] }]>) {
    if (args[name] === undefined || args[name] === null) continue;
    if (spec.enum && !isOneOf(args[name], spec.enum)) return `${name} must be one of: ${spec.enum.join(', ')}.`;
    if (!spec.enum && typeof args[name] !== 'string') return `${name} must be a string.`;
  }
  return null;
}

/** A tool's answer. The arguments have passed `argumentError`. */
function runTool(name: string, args: ToolArgs): unknown {
  if (name === 'break_down_task') {
    const strategy = (args.strategy as string | undefined) ?? 'task_shrinking';
    return {
      firstStep: buildDeterministicFirstStep((args.taskText as string).slice(0, 500), strategy as Parameters<typeof buildDeterministicFirstStep>[1]),
      strategyUsed: strategy,
      suggestedMinutes: 2,
      whyThisFits: 'A 2-minute first step is easier to start than the whole task.',
    };
  }
  if (name === 'triage_brain_dump') return fallbackTriage(args.rawThoughts as string);
  return {
    exercise: 'Orb Breath Synchronization',
    instruction: 'Take one slow breath with the expanding orb for 10 seconds. Release all tension in shoulders.',
    durationSeconds: 10,
  };
}

export async function POST(req: NextRequest) {
  const guard = guardPaidRoute(req, 'agent');
  if (!guard.ok && guard.response) return guard.response;

  const authErr = checkAgentAuth(req);
  if (authErr) return authErr;

  const reply = (body: unknown, status = 200) => attachGuardHeaders(NextResponse.json(body, { status }), guard);
  const result = (id: RpcId, value: unknown) => reply({ jsonrpc: '2.0', id, result: value });
  const failure = (id: RpcId, code: number, message: string, status = 200) => reply({ jsonrpc: '2.0', id, error: { code, message } }, status);
  const toolResult = (id: RpcId, text: string, isError = false) => result(id, { isError, content: [{ type: 'text', text }] });

  try {
    const parsedBody = await readBoundedJson<unknown>(req, 32_768);
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown } | null;

    if (!body || typeof body !== 'object' || body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
      return failure(null, -32600, 'Invalid Request: one JSON-RPC 2.0 request with a method is required', 400);
    }
    const version = req.headers.get('mcp-protocol-version');
    if (version && !(PROTOCOL_VERSIONS as readonly string[]).includes(version)) {
      return failure(null, -32600, `Unsupported protocol version. Supported: ${PROTOCOL_VERSIONS.join(', ')}`, 400);
    }
    // a message with no id is a notification (for example notifications/initialized): accepted, nothing to answer
    if (body.id === undefined) return attachGuardHeaders(new NextResponse(null, { status: 202 }), guard);
    const { method } = body;
    const id = body.id as RpcId;
    const params = (body.params && typeof body.params === 'object' ? body.params : {}) as { name?: unknown; arguments?: unknown; protocolVersion?: unknown };

    if (method === 'initialize') {
      const asked = params.protocolVersion;
      if (typeof asked !== 'string') return failure(id, -32602, 'Invalid params: protocolVersion is required');
      return result(id, {
        protocolVersion: (PROTOCOL_VERSIONS as readonly string[]).includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'stay', version: '1.0.0' },
        instructions: 'Small task tools. Not a medical device and not a crisis service.',
      });
    }
    if (method === 'ping') return result(id, {});
    if (method === 'tools/list') return result(id, { tools: MCP_TOOLS });

    if (method === 'tools/call') {
      const args = params.arguments ?? {};

      // crisis and medication gates come before anything else, on every string that was sent, whatever its shape
      const said = saidIn(args);
      // the rules and Stay's own model first; what they let through gets the provider's safety model, which can only add the help answer
      if (said.some((words) => detectCrisisOnServer(words).triggered) || (safetyModelOn() && (await modelSeesRisk(stringsIn(args).join('\n'))))) {
        return toolResult(id, JSON.stringify({ safety: 'crisis', message: CRISIS_FIXED_MESSAGE }));
      }
      if (said.some((words) => detectMedicationAdviceRequest(words).triggered)) {
        return toolResult(id, JSON.stringify({ safety: 'medication', message: MEDICAL_BOUNDARY_FIXED_MESSAGE }));
      }

      const tool = MCP_TOOLS.find((t) => t.name === params.name);
      if (!tool) return failure(id, -32602, 'Unknown tool');
      if (typeof args !== 'object' || args === null || Array.isArray(args)) return toolResult(id, 'arguments must be an object.', true);
      const wrong = argumentError(tool, args as ToolArgs);
      if (wrong) return toolResult(id, wrong, true);
      return toolResult(id, JSON.stringify(runTool(tool.name, args as ToolArgs)));
    }

    return failure(id, -32601, 'Method not supported');
  } catch {
    // the message of an unexpected error can carry the person's words: neither sent back nor logged
    return failure(null, -32603, 'Internal MCP Error', 500);
  }
}
