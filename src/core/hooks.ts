import type { AgentAsk, AgentStatus, CacheReading, DevEventBody } from './events';

/**
 * Maps coding-agent hook payloads onto provider-neutral agent events
 * (PRD §15, §16). Only metadata is read: event names, tool names and ids.
 * Prompts, tool inputs and outputs are never needed and should be stripped by
 * the forwarder before they leave the agent process.
 */

export interface AgentHookPayload {
  hook_event_name?: string;
  session_id?: string;
  tool_name?: string;
  tool_use_id?: string;
  notification_type?: string;
  subagent_type?: string;
  agent_id?: string;
  /** Codex `notify` payloads use `type`. */
  type?: string;
  /** Generic forwarders may pass a provider name. */
  provider?: string;
  /** How full the session's context window is, 0..1, worked out by the forwarder. */
  context?: number;
  /** The last reply's prompt-cache counts and time, or on a prompt just the time. */
  cache?: CacheReading;
  /** `StopFailure`: the kind of API error that ended the turn, e.g. `rate_limit`. */
  error?: string;
  /** `PreCompact`/`PostCompact`: what started the compaction, `manual` or `auto`. */
  trigger?: 'manual' | 'auto';
}

const SUBAGENT_TOOLS = new Set(['Task', 'Agent']);

/** Tools that stop and wait for you: a question to answer, a plan to approve. */
const ASKING_TOOLS = new Map<string, { ask: AgentAsk; detail: string }>([
  ['AskUserQuestion', { ask: 'question', detail: 'Has a question for you' }],
  ['ExitPlanMode', { ask: 'plan', detail: 'Has a plan for you to approve' }],
]);

/** Notifications that ask for your input; anything else that isn't a permission prompt asks nothing. */
const INPUT_NOTIFICATIONS = new Set(['elicitation_dialog', 'elicitation_url_dialog', 'agent_needs_input']);

/** `StopFailure` error kinds, as the cockpit says them. */
const STOP_FAILURES = new Map<string, string>([
  ['rate_limit', 'rate limit'],
  ['overloaded', 'API overloaded'],
  ['authentication_failed', 'sign-in failed'],
  ['oauth_org_not_allowed', 'organisation not allowed'],
  ['account_on_hold', 'account on hold'],
  ['billing_error', 'billing problem'],
  ['invalid_request', 'invalid request'],
  ['model_not_found', 'model not found'],
  ['server_error', 'server error'],
  ['max_output_tokens', 'reply too long'],
  ['cloud_credential_error', 'cloud credentials'],
  ['unknown', 'API error'],
]);

/** Keeps only the metadata fields VibeTour uses. */
export function sanitizeHookPayload(raw: unknown): AgentHookPayload {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: AgentHookPayload = {};
  const str = (v: unknown, max = 80) => (typeof v === 'string' ? v.slice(0, max) : undefined);
  out.hook_event_name = str(src.hook_event_name, 40);
  out.session_id = str(src.session_id, 80);
  out.tool_name = str(src.tool_name, 60);
  out.tool_use_id = str(src.tool_use_id, 80);
  out.notification_type = str(src.notification_type, 40);
  out.agent_id = str(src.agent_id, 80);
  out.type = str(src.type, 40);
  out.provider = str(src.provider, 30);
  const input = src.tool_input as Record<string, unknown> | undefined;
  out.subagent_type = str(src.subagent_type ?? src.agent_type ?? input?.subagent_type, 40);
  // Only the error's kind, never its details or the message shown in the conversation.
  if (typeof src.error === 'string' && /^[a-z][a-z_]{0,39}$/.test(src.error)) out.error = src.error;
  if (src.trigger === 'manual' || src.trigger === 'auto') out.trigger = src.trigger;
  if (typeof src.context === 'number' && src.context >= 0 && src.context <= 1) out.context = src.context;
  out.cache = sanitizeCache(src.cache);
  for (const k of Object.keys(out) as Array<keyof AgentHookPayload>) if (out[k] === undefined) delete out[k];
  return out;
}

/** A cache reading needs a time; its counts must be whole and non-negative, its ttl 5 minutes or an hour. */
function sanitizeCache(raw: unknown): CacheReading | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const src = raw as Record<string, unknown>;
  const n = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  if (!n(src.at) || !(Number(src.at) > 0)) return undefined;
  const out: CacheReading = { at: src.at as number };
  const counts = [src.read, src.write, src.fresh];
  if (counts.every(n)) {
    out.read = Math.round(src.read as number);
    out.write = Math.round(src.write as number);
    out.fresh = Math.round(src.fresh as number);
  }
  if (typeof src.id === 'string' && src.id) out.id = src.id.slice(0, 80);
  if (src.ttl === 300 || src.ttl === 3600) out.ttl = src.ttl;
  return out;
}

function prettyTool(tool: string): string {
  if (/^mcp__/.test(tool)) return tool.split('__').slice(1).join(' ');
  return tool;
}

interface SubAgent {
  id: string;
  /** The delegating `Task`/`Agent` call, when the crew agent came from one. */
  toolUseId?: string;
  /** Claude Code's own id for it, once `SubagentStart` has said. */
  agentId?: string;
  type?: string;
}

/** The co-pilot's last reported state, kept so a compaction can hand it back. */
interface CopilotState {
  status: AgentStatus;
  detail?: string;
  ask?: AgentAsk;
  tool?: string;
}

/**
 * Stateful mapper: remembers which crew agent belongs to which delegating tool
 * call, so parallel sub-agents are retired correctly.
 */
export class AgentHookMapper {
  private readonly subagents = new Map<string, SubAgent[]>();
  /** Each session's tool call in flight, so a permission prompt can say what it is for. */
  private readonly pending = new Map<string, string>();
  /** Each co-pilot's last reported state, and the one it had before it started compacting. */
  private readonly states = new Map<string, CopilotState>();
  private readonly beforeCompact = new Map<string, CopilotState>();
  private counter = 0;

  map(payload: AgentHookPayload): DevEventBody[] {
    const events = this.mapEvent(payload);
    for (const e of events) {
      if (e.type === 'agent' && e.role === 'copilot') this.states.set(e.agentId, { status: e.status, detail: e.detail, ask: e.ask, tool: e.tool });
      else if (e.type === 'agent.remove') this.states.delete(e.agentId);
    }
    const { context, cache } = payload;
    if (context === undefined && cache === undefined) return events;
    // The readings belong to the co-pilot whose session sent them, never to its crew.
    return events.map((e) =>
      e.type === 'agent' && e.role === 'copilot' ? { ...e, ...(context !== undefined ? { context } : {}), ...(cache ? { cache } : {}) } : e,
    );
  }

  private mapEvent(payload: AgentHookPayload): DevEventBody[] {
    if (payload.type === 'agent-turn-complete') {
      return [{ type: 'agent', agentId: 'codex', name: 'Codex', role: 'copilot', status: 'done', detail: 'Turn complete — your move' }];
    }
    const name = payload.provider === 'codex' ? 'Codex' : 'Claude';
    const session = (payload.session_id ?? 'default').slice(0, 8);
    const agentId = `${name.toLowerCase()}:${session}`;
    const base = { type: 'agent' as const, agentId, name, role: 'copilot' as const };
    const tool = payload.tool_name ?? '';
    const subs = this.subagents.get(agentId) ?? [];

    switch (payload.hook_event_name) {
      case 'SessionStart':
        return [{ ...base, status: 'idle', detail: 'Session started' }];
      case 'UserPromptSubmit':
        this.pending.delete(agentId);
        return [...this.retireCrew(agentId), { ...base, status: 'working', detail: 'Working on your request' }];
      case 'PreToolUse': {
        if (tool) this.pending.set(agentId, tool);
        else this.pending.delete(agentId);
        const asking = ASKING_TOOLS.get(tool);
        if (asking) return [{ ...base, status: 'waiting', ask: asking.ask, detail: asking.detail }];
        if (SUBAGENT_TOOLS.has(tool)) {
          const sub: SubAgent = { id: `${agentId}:sub:${payload.tool_use_id?.slice(-12) ?? ++this.counter}`, toolUseId: payload.tool_use_id, type: payload.subagent_type };
          this.subagents.set(agentId, [...subs, sub]);
          return [{ ...base, status: 'tool', detail: 'Delegating to a crew agent' }, crewEvent(agentId, sub)];
        }
        return [{ ...base, status: 'tool', detail: tool ? `Using ${prettyTool(tool)}` : 'Using a tool' }];
      }
      case 'PermissionRequest': {
        // The approval ask itself, as it is raised: the same state the permission_prompt
        // Notification reports, so both firing for one prompt changes nothing twice.
        if (tool) this.pending.set(agentId, tool);
        const asking = ASKING_TOOLS.get(tool);
        if (asking) return [{ ...base, status: 'waiting', ask: asking.ask, detail: asking.detail }];
        return [this.approval(base, tool || this.pending.get(agentId))];
      }
      case 'PostToolUse': {
        this.pending.delete(agentId);
        const events: DevEventBody[] = [{ ...base, status: 'working', detail: 'Working' }];
        if (SUBAGENT_TOOLS.has(tool)) {
          // Match the exact delegating call; fall back to the oldest only without an id.
          const sub = payload.tool_use_id ? subs.find((x) => x.toolUseId === payload.tool_use_id) : subs[0];
          if (sub) {
            this.subagents.set(
              agentId,
              subs.filter((x) => x !== sub),
            );
            events.push({ type: 'agent.remove', agentId: sub.id });
          }
        }
        return events;
      }
      case 'SubagentStart': {
        // Without Claude Code's id for the agent there is nothing to pair or retire by.
        if (!payload.agent_id) return [];
        const known = subs.find((x) => x.agentId === payload.agent_id);
        if (known) {
          // A teammate reports in on every message: the same crew agent, still at work.
          if (payload.subagent_type && !known.type) known.type = payload.subagent_type;
          return [crewEvent(agentId, known)];
        }
        // Right after a PreToolUse Task for this session: that pending crew agent is this one.
        const pendingSub = subs.find((x) => !x.agentId);
        if (pendingSub) {
          pendingSub.agentId = payload.agent_id;
          if (payload.subagent_type && !pendingSub.type) {
            pendingSub.type = payload.subagent_type;
            return [crewEvent(agentId, pendingSub)];
          }
          return [];
        }
        // No delegating call seen (a resumed agent, an agent-team teammate): it joins on its own.
        // Claude Code's internal agents (prompt suggestions, /btw) report an empty type and are not crew.
        if (!payload.subagent_type) return [];
        const sub: SubAgent = { id: `${agentId}:sub:${payload.agent_id.slice(-12)}`, agentId: payload.agent_id, type: payload.subagent_type };
        this.subagents.set(agentId, [...subs, sub]);
        return [crewEvent(agentId, sub)];
      }
      case 'SubagentStop': {
        // With its id, exactly that crew agent leaves; the matching PostToolUse then finds
        // nothing left to retire. Without one, PostToolUse retires it by its tool call.
        const sub = payload.agent_id ? subs.find((x) => x.agentId === payload.agent_id) : undefined;
        if (!sub) return [];
        this.subagents.set(
          agentId,
          subs.filter((x) => x !== sub),
        );
        return [{ type: 'agent.remove', agentId: sub.id }];
      }
      case 'Notification': {
        const kind = payload.notification_type;
        if (kind && INPUT_NOTIFICATIONS.has(kind)) return [{ ...base, status: 'waiting', ask: 'question', detail: 'Needs your input' }];
        // Only a permission prompt (or an older Claude Code that doesn't say) waits for you.
        // idle_prompt repeats Stop a minute later ("still your turn"); auth_success,
        // quota and completion notices ask nothing. None of them should stop the car.
        if (kind && kind !== 'permission_prompt') return [];
        const inFlight = this.pending.get(agentId);
        const asking = inFlight ? ASKING_TOOLS.get(inFlight) : undefined;
        if (asking) return [{ ...base, status: 'waiting', ask: asking.ask, detail: asking.detail }];
        return [this.approval(base, inFlight)];
      }
      case 'MessageDisplay':
        // A batch of reply text reached the screen: the agent is talking. Only that it did.
        return [{ type: 'agent.pulse', agentId }];
      case 'Stop':
        this.pending.delete(agentId);
        return [...this.retireCrew(agentId), { ...base, status: 'done', detail: 'Finished — your turn' }];
      case 'StopFailure': {
        // The turn ended on an API error (Stop doesn't fire): Claude has stopped and needs you.
        this.pending.delete(agentId);
        const kind = payload.error ?? 'unknown';
        const why = STOP_FAILURES.get(kind) ?? kind.replace(/_/g, ' ');
        return [...this.retireCrew(agentId), { ...base, status: 'error', detail: `Stopped: ${why}` }];
      }
      case 'PreCompact': {
        const before = this.states.get(agentId);
        if (before && !this.beforeCompact.has(agentId)) this.beforeCompact.set(agentId, before);
        return [{ ...base, status: 'tool', detail: 'Compacting context', compacting: true }];
      }
      case 'PostCompact': {
        // Back to what it was doing before: mid-turn that is working; after /compact, finished.
        const before = this.beforeCompact.get(agentId);
        this.beforeCompact.delete(agentId);
        const restored: CopilotState = before && before.status !== 'tool' ? before : { status: 'working', detail: 'Working' };
        return [{ ...base, status: restored.status, detail: restored.detail, ...(restored.ask ? { ask: restored.ask } : {}), ...(restored.tool ? { tool: restored.tool } : {}), compacting: false }];
      }
      case 'SessionEnd':
        this.pending.delete(agentId);
        this.beforeCompact.delete(agentId);
        return [{ type: 'agent.remove', agentId }, ...this.retireCrew(agentId)];
      case 'StatusLine':
        // Sent by the forwarder's --statusline mode after each reply: a reading, not activity.
        return payload.context === undefined ? [] : [{ type: 'agent.context', agentId, context: payload.context }];
      default:
        return [];
    }
  }

  /** Waiting for permission to use a tool, named when known. */
  private approval(base: { type: 'agent'; agentId: string; name: string; role: 'copilot' }, tool: string | undefined): DevEventBody {
    const named = tool ? prettyTool(tool) : undefined;
    return {
      ...base,
      status: 'waiting',
      ask: 'approval',
      detail: named ? `Needs your approval to use ${named}` : 'Needs your approval',
      ...(named ? { tool: named } : {}),
    };
  }

  /**
   * Removes crew agents whose delegating call never reported back (denied,
   * interrupted or failed): none can outlive the turn that started them.
   */
  private retireCrew(agentId: string): DevEventBody[] {
    const subs = this.subagents.get(agentId) ?? [];
    this.subagents.delete(agentId);
    return subs.map((x) => ({ type: 'agent.remove' as const, agentId: x.id }));
  }
}

/** A crew agent at work under its co-pilot, named for its type. */
function crewEvent(parentId: string, sub: SubAgent): DevEventBody {
  return { type: 'agent', agentId: sub.id, name: crewName(sub.type), role: crewRole(sub.type), status: 'working', detail: sub.type, parentId };
}

function crewName(type?: string): string {
  const t = (type ?? '').toLowerCase();
  if (/plan|architect/.test(t)) return 'NAV';
  if (/test|qa|review/.test(t)) return 'QA';
  if (/doc|search|explore|research|fetch/.test(t)) return 'COMMS';
  if (/deploy|ops|ci/.test(t)) return 'OPS';
  return 'ENG';
}

function crewRole(type?: string): 'nav' | 'qa' | 'comms' | 'ops' | 'eng' {
  return crewName(type).toLowerCase() as 'nav' | 'qa' | 'comms' | 'ops' | 'eng';
}

/** Validates a provider-neutral agent event posted by any integration. */
export function parseNeutralAgentEvent(raw: unknown): DevEventBody | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.slice(0, max) : undefined);
  if (r.type === 'agent.remove') {
    const agentId = str(r.agentId, 120);
    return agentId ? { type: 'agent.remove', agentId } : undefined;
  }
  if (r.type !== 'agent') return undefined;
  const agentId = str(r.agentId, 120);
  const name = str(r.name, 40);
  const statuses = ['working', 'tool', 'waiting', 'idle', 'done', 'error'];
  const roles = ['copilot', 'nav', 'eng', 'qa', 'comms', 'ops', 'crew'];
  if (!agentId || !name || typeof r.status !== 'string' || !statuses.includes(r.status)) return undefined;
  const ctx = typeof r.context === 'number' && r.context >= 0 && r.context <= 1 ? r.context : undefined;
  const asks = ['question', 'plan', 'approval'];
  const ask = r.status === 'waiting' && typeof r.ask === 'string' && asks.includes(r.ask) ? (r.ask as AgentAsk) : undefined;
  return {
    type: 'agent',
    agentId,
    name,
    status: r.status as 'working',
    role: typeof r.role === 'string' && roles.includes(r.role) ? (r.role as 'copilot') : undefined,
    detail: str(r.detail, 80),
    parentId: str(r.parentId, 120),
    context: ctx,
    ...(ask ? { ask } : {}),
    ...(ask === 'approval' && str(r.tool, 40) ? { tool: str(r.tool, 40) } : {}),
  };
}
