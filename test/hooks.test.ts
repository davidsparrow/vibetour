import { describe, expect, it } from 'vitest';
import type { DevEventBody } from '../src/core/events';
import { AgentHookMapper, parseNeutralAgentEvent, sanitizeHookPayload } from '../src/core/hooks';
import { makeSession } from './helpers';

const SESSION = 'f00dcafe-1234-5678';

describe('AgentHookMapper', () => {
  it('follows a Claude Code session from start to end, crew included', () => {
    const { session, clock, emit } = makeSession();
    const mapper = new AgentHookMapper();
    const hook = (payload: Record<string, unknown>) => {
      const events = mapper.map(sanitizeHookPayload({ session_id: SESSION, ...payload }));
      for (const e of events) emit(e);
      clock.advance(250);
      return events;
    };
    const agents = () => session.latestSnapshot!.ide.agents;
    const claude = () => agents().find((a) => a.id === 'claude:f00dcafe');

    hook({ hook_event_name: 'SessionStart', source: 'startup' });
    expect(claude()).toMatchObject({ name: 'Claude', role: 'copilot', status: 'idle' });

    hook({ hook_event_name: 'UserPromptSubmit', prompt: 'refactor the billing module' });
    expect(claude()?.status).toBe('working');

    const pre = hook({ hook_event_name: 'PreToolUse', tool_name: 'Task', tool_use_id: 'toolu_01ABCDEFGH', tool_input: { subagent_type: 'test-runner', prompt: 'run all tests' } });
    expect(pre.map((e) => e.type)).toEqual(['agent', 'agent']);
    expect(claude()?.status).toBe('tool');
    const crew = agents().find((a) => a.parentId === 'claude:f00dcafe');
    expect(crew).toMatchObject({ name: 'QA', role: 'qa', status: 'working', detail: 'test-runner' });

    hook({ hook_event_name: 'PostToolUse', tool_name: 'Task', tool_use_id: 'toolu_01ABCDEFGH', tool_response: { content: 'all green' } });
    expect(agents().some((a) => a.parentId)).toBe(false);
    expect(claude()?.status).toBe('working');

    hook({ hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' });
    expect(claude()?.status).toBe('waiting');
    expect(session.latestSnapshot!.activity.waitingAgent).toBe('Claude');

    hook({ hook_event_name: 'Stop' });
    expect(claude()?.status).toBe('done');

    hook({ hook_event_name: 'SessionEnd', reason: 'exit' });
    expect(claude()).toBeUndefined();
  });

  it('retires parallel sub-agents by their own tool call, not by SubagentStop order', () => {
    const mapper = new AgentHookMapper();
    const a = mapper.map({ hook_event_name: 'PreToolUse', session_id: SESSION, tool_name: 'Task', tool_use_id: 'toolu_a', subagent_type: 'Explore' })[1] as Extract<DevEventBody, { type: 'agent' }>;
    const b = mapper.map({ hook_event_name: 'PreToolUse', session_id: SESSION, tool_name: 'Task', tool_use_id: 'toolu_b', subagent_type: 'test-runner' })[1] as Extract<DevEventBody, { type: 'agent' }>;
    expect(a.name).toBe('COMMS');
    expect(b.name).toBe('QA');
    // Claude Code fires SubagentStop before PostToolUse and does not say which one finished.
    expect(mapper.map({ hook_event_name: 'SubagentStop', session_id: SESSION })).toEqual([]);
    const post = mapper.map({ hook_event_name: 'PostToolUse', session_id: SESSION, tool_name: 'Task', tool_use_id: 'toolu_b' });
    expect(post).toContainEqual({ type: 'agent.remove', agentId: b.agentId });
    expect(post).not.toContainEqual({ type: 'agent.remove', agentId: a.agentId });
    expect(mapper.map({ hook_event_name: 'SomethingNew', session_id: SESSION })).toEqual([]);
  });

  it('keeps "your turn" after Stop: idle reminders and auth notices are not questions', () => {
    const mapper = new AgentHookMapper();
    const map = (payload: Record<string, unknown>) => mapper.map(sanitizeHookPayload({ session_id: SESSION, ...payload }));
    expect(map({ hook_event_name: 'Stop' })).toMatchObject([{ status: 'done' }]);
    expect(map({ hook_event_name: 'Notification', notification_type: 'idle_prompt', message: 'Claude is waiting for your input' })).toEqual([]);
    expect(map({ hook_event_name: 'Notification', notification_type: 'auth_success' })).toEqual([]);
    expect(map({ hook_event_name: 'Notification', notification_type: 'permission_prompt' })).toMatchObject([{ status: 'waiting' }]);
    expect(map({ hook_event_name: 'Notification' })).toMatchObject([{ status: 'waiting' }]);
  });

  it('stops for a question or a plan and says which, even when a permission prompt follows', () => {
    const { session, clock, emit } = makeSession();
    session.startJourney('california-coast', 'day-trip');
    const mapper = new AgentHookMapper();
    const hook = (payload: Record<string, unknown>) => {
      for (const e of mapper.map(sanitizeHookPayload({ session_id: SESSION, ...payload }))) emit(e);
      clock.advance(250);
    };
    const snap = () => session.latestSnapshot!;
    const claude = () => snap().ide.agents.find((a) => a.id === 'claude:f00dcafe');

    hook({ hook_event_name: 'UserPromptSubmit' });
    hook({ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'hunter2?' }] } });
    expect(claude()).toMatchObject({ status: 'waiting', ask: 'question', detail: 'Has a question for you' });
    clock.advance(5_000);
    expect(snap().motion).toMatchObject({ stopped: true, stopReason: 'waiting' });
    expect(snap().activity.waitingAsk).toBe('question');
    expect(snap().motion.caption).toMatch(/Claude has a question for you$/);
    expect(snap().attention).toEqual([expect.objectContaining({ kind: 'question', text: 'Claude has a question', target: { type: 'agent', agentId: 'claude:f00dcafe' } })]);
    // The stop card shows the alert that stopped the car.
    expect(snap().motion.stopAlert).toBe(snap().attention[0].id);
    expect(snap().ide.history[0].label).toBe('Claude has a question');

    hook({ hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion' });
    expect(claude()?.status).toBe('working');
    expect(snap().attention).toEqual([]);

    hook({ hook_event_name: 'PreToolUse', tool_name: 'ExitPlanMode' });
    hook({ hook_event_name: 'Notification', notification_type: 'permission_prompt' });
    expect(claude()).toMatchObject({ status: 'waiting', ask: 'plan' });
    expect(snap().attention[0]).toMatchObject({ kind: 'plan', text: 'Claude has a plan to approve' });
  });

  it('names the tool a permission prompt is for', () => {
    const mapper = new AgentHookMapper();
    const map = (payload: Record<string, unknown>) => mapper.map(sanitizeHookPayload({ session_id: SESSION, ...payload }));
    expect(map({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf hunter2' } })).toMatchObject([{ status: 'tool', detail: 'Using Bash' }]);
    expect(map({ hook_event_name: 'Notification', notification_type: 'permission_prompt' })).toEqual([
      { type: 'agent', agentId: 'claude:f00dcafe', name: 'Claude', role: 'copilot', status: 'waiting', ask: 'approval', tool: 'Bash', detail: 'Needs your approval to use Bash' },
    ]);
    // Once the tool has run, a later prompt can't be pinned on it.
    map({ hook_event_name: 'PostToolUse', tool_name: 'Bash' });
    expect(map({ hook_event_name: 'Notification', notification_type: 'permission_prompt' })).toMatchObject([{ ask: 'approval', detail: 'Needs your approval' }]);
  });

  it('waits for MCP input requests and ignores notices that ask nothing', () => {
    const mapper = new AgentHookMapper();
    const map = (payload: Record<string, unknown>) => mapper.map(sanitizeHookPayload({ session_id: SESSION, ...payload }));
    expect(map({ hook_event_name: 'Notification', notification_type: 'elicitation_dialog' })).toMatchObject([{ status: 'waiting', ask: 'question', detail: 'Needs your input' }]);
    for (const notification_type of ['elicitation_complete', 'elicitation_response', 'agent_completed', 'quota_auto_resume_fired', 'something_new']) {
      expect(map({ hook_event_name: 'Notification', notification_type }), notification_type).toEqual([]);
    }
  });

  it('pulls over when a turn ends on an API error, and says which', () => {
    const { session, clock, emit } = makeSession();
    session.startJourney('california-coast', 'day-trip');
    const mapper = new AgentHookMapper();
    const hook = (payload: Record<string, unknown>) => {
      const events = mapper.map(sanitizeHookPayload({ session_id: SESSION, ...payload }));
      for (const e of events) emit(e);
      clock.advance(250);
      return events;
    };
    hook({ hook_event_name: 'UserPromptSubmit' });
    const crew = hook({ hook_event_name: 'PreToolUse', tool_name: 'Task', tool_use_id: 'toolu_x', subagent_type: 'Explore' })[1] as Extract<DevEventBody, { type: 'agent' }>;
    const events = hook({ hook_event_name: 'StopFailure', error: 'rate_limit', error_details: '429 hunter2', last_assistant_message: 'API Error: hunter2' });
    expect(events).toEqual([
      { type: 'agent.remove', agentId: crew.agentId },
      { type: 'agent', agentId: 'claude:f00dcafe', name: 'Claude', role: 'copilot', status: 'error', detail: 'Stopped: rate limit' },
    ]);
    clock.advance(5_000);
    const snap = session.latestSnapshot!;
    expect(snap.motion.behavior).toBe('pull-over');
    expect(snap.activity.blockedDetail).toBe('Stopped: rate limit');
    expect(snap.attention).toEqual([expect.objectContaining({ kind: 'problem', text: 'Claude stopped · rate limit' })]);
    expect(snap.motion.stopAlert).toBe('agent:claude:f00dcafe');

    // Unknown kinds are read out plainly; prototype names are just names.
    expect(mapper.map(sanitizeHookPayload({ session_id: SESSION, hook_event_name: 'StopFailure', error: 'new_kind' }))).toMatchObject([{ detail: 'Stopped: new kind' }]);
    expect(mapper.map(sanitizeHookPayload({ session_id: SESSION, hook_event_name: 'StopFailure', error: 'constructor' }))).toMatchObject([{ detail: 'Stopped: constructor' }]);
    expect(mapper.map(sanitizeHookPayload({ session_id: SESSION, hook_event_name: 'StopFailure' }))).toMatchObject([{ detail: 'Stopped: API error' }]);
  });

  it('retires crew agents whose delegating call never reported back when the turn ends', () => {
    const mapper = new AgentHookMapper();
    const map = (payload: Record<string, unknown>) => mapper.map({ session_id: SESSION, ...payload });
    const denied = map({ hook_event_name: 'PreToolUse', tool_name: 'Task', tool_use_id: 'toolu_denied', subagent_type: 'Explore' })[1] as Extract<DevEventBody, { type: 'agent' }>;
    expect(map({ hook_event_name: 'Stop' })).toEqual([
      { type: 'agent.remove', agentId: denied.agentId },
      expect.objectContaining({ type: 'agent', status: 'done' }),
    ]);
    expect(map({ hook_event_name: 'Stop' })).toHaveLength(1);

    const interrupted = map({ hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_use_id: 'toolu_esc' })[1] as Extract<DevEventBody, { type: 'agent' }>;
    expect(map({ hook_event_name: 'UserPromptSubmit' })).toEqual([
      { type: 'agent.remove', agentId: interrupted.agentId },
      expect.objectContaining({ type: 'agent', status: 'working' }),
    ]);
  });

  it('stops for a PermissionRequest and says which tool; the permission_prompt notification for it changes nothing twice', () => {
    const { session, clock, emit } = makeSession();
    session.startJourney('california-coast', 'day-trip');
    const mapper = new AgentHookMapper();
    const hook = (payload: Record<string, unknown>) => {
      const events = mapper.map(sanitizeHookPayload({ session_id: SESSION, ...payload }));
      for (const e of events) emit(e);
      clock.advance(250);
      return events;
    };
    const snap = () => session.latestSnapshot!;
    const claude = () => snap().ide.agents.find((a) => a.id === 'claude:f00dcafe');

    hook({ hook_event_name: 'UserPromptSubmit' });
    hook({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf hunter2' } });
    const ask = hook({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm -rf hunter2' }, permission_suggestions: [{ type: 'addRules' }] });
    expect(ask).toEqual([{ type: 'agent', agentId: 'claude:f00dcafe', name: 'Claude', role: 'copilot', status: 'waiting', ask: 'approval', tool: 'Bash', detail: 'Needs your approval to use Bash' }]);
    const since = claude()!.since;
    clock.advance(5_000);
    expect(snap().motion).toMatchObject({ stopped: true, stopReason: 'waiting' });
    expect(snap().attention).toEqual([expect.objectContaining({ kind: 'approval', text: 'Claude needs approval · Bash' })]);
    expect(snap().ide.history.filter((h) => h.kind === 'agent')).toHaveLength(1);

    // The dialog's notification reports the same state: no second alert, no second Recent entry, same since.
    expect(hook({ hook_event_name: 'Notification', notification_type: 'permission_prompt' })).toEqual(ask);
    expect(claude()).toMatchObject({ status: 'waiting', ask: 'approval', tool: 'Bash', since });
    expect(snap().attention).toHaveLength(1);
    expect(snap().ide.history.filter((h) => h.kind === 'agent')).toHaveLength(1);
    expect(snap().ide.history[0].label).toBe('Claude needs approval for Bash');

    // MCP tools read as their server and tool; a plan or a question keeps its own ask.
    expect(mapper.map(sanitizeHookPayload({ session_id: SESSION, hook_event_name: 'PermissionRequest', tool_name: 'mcp__github__create_issue', mcp_server: 'github' }))).toMatchObject([{ ask: 'approval', tool: 'github create_issue', detail: 'Needs your approval to use github create_issue' }]);
    expect(mapper.map(sanitizeHookPayload({ session_id: SESSION, hook_event_name: 'PermissionRequest', tool_name: 'ExitPlanMode' }))).toMatchObject([{ ask: 'plan', detail: 'Has a plan for you to approve' }]);
    expect(mapper.map(sanitizeHookPayload({ session_id: SESSION, hook_event_name: 'PermissionRequest' }))).toMatchObject([{ ask: 'approval', tool: 'ExitPlanMode' }]);
  });

  it('pairs SubagentStart with the Task call before it, lets resumed agents join on their own, and retires by agent_id', () => {
    const { session, clock, emit } = makeSession();
    const mapper = new AgentHookMapper();
    const hook = (payload: Record<string, unknown>) => {
      const events = mapper.map(sanitizeHookPayload({ session_id: SESSION, ...payload }));
      for (const e of events) emit(e);
      clock.advance(250);
      return events;
    };
    const crew = () => session.latestSnapshot!.ide.agents.filter((a) => a.parentId === 'claude:f00dcafe');

    hook({ hook_event_name: 'UserPromptSubmit' });
    // A spawn seen both ways is one crew agent: SubagentStart adopts the pending Task call.
    const [, spawned] = hook({ hook_event_name: 'PreToolUse', tool_name: 'Task', tool_use_id: 'toolu_a', tool_input: { subagent_type: 'Explore', prompt: 'hunter2' } }) as Array<Extract<DevEventBody, { type: 'agent' }>>;
    expect(hook({ hook_event_name: 'SubagentStart', agent_id: 'agent-aaa', agent_type: 'Explore' })).toEqual([]);
    expect(crew()).toHaveLength(1);
    expect(session.latestSnapshot!.activity.agentsWorking).toBe(2);
    // SubagentStop with the id retires exactly that one; its PostToolUse then has nothing left to do.
    expect(hook({ hook_event_name: 'SubagentStop', agent_id: 'agent-aaa', agent_type: 'Explore', last_assistant_message: 'hunter2' })).toEqual([{ type: 'agent.remove', agentId: spawned.agentId }]);
    expect(crew()).toHaveLength(0);
    expect(hook({ hook_event_name: 'PostToolUse', tool_name: 'Task', tool_use_id: 'toolu_a' })).toEqual([{ type: 'agent', agentId: 'claude:f00dcafe', name: 'Claude', role: 'copilot', status: 'working', detail: 'Working' }]);

    // A Task call without a type gets its type from SubagentStart.
    const [, untyped] = hook({ hook_event_name: 'PreToolUse', tool_name: 'Task', tool_use_id: 'toolu_b' }) as Array<Extract<DevEventBody, { type: 'agent' }>>;
    expect(untyped).toMatchObject({ name: 'ENG', detail: undefined });
    expect(hook({ hook_event_name: 'SubagentStart', agent_id: 'agent-bbb', agent_type: 'test-runner' })).toEqual([{ type: 'agent', agentId: untyped.agentId, name: 'QA', role: 'qa', status: 'working', detail: 'test-runner', parentId: 'claude:f00dcafe' }]);
    expect(crew()).toEqual([expect.objectContaining({ id: untyped.agentId, name: 'QA' })]);

    // No Task call pending (a resumed agent, a teammate): it joins on its own, once, however often it reports in.
    const joined = hook({ hook_event_name: 'SubagentStart', agent_id: 'agent-ccc', agent_type: 'Plan' });
    expect(joined).toEqual([{ type: 'agent', agentId: 'claude:f00dcafe:sub:agent-ccc', name: 'NAV', role: 'nav', status: 'working', detail: 'Plan', parentId: 'claude:f00dcafe' }]);
    expect(hook({ hook_event_name: 'SubagentStart', agent_id: 'agent-ccc', agent_type: 'Plan' })).toEqual(joined);
    expect(crew()).toHaveLength(2);
    expect(session.latestSnapshot!.activity.agentsWorking).toBe(3);
    // Claude Code's internal agents (prompt suggestions, /btw) report an empty type: not crew.
    expect(hook({ hook_event_name: 'SubagentStart', agent_id: 'agent-internal', agent_type: '' })).toEqual([]);
    expect(hook({ hook_event_name: 'SubagentStop', agent_id: 'agent-internal', agent_type: '' })).toEqual([]);
    // An unknown id, or none, retires nothing: PostToolUse does that by tool call.
    expect(hook({ hook_event_name: 'SubagentStop', agent_id: 'agent-zzz' })).toEqual([]);
    expect(hook({ hook_event_name: 'SubagentStop' })).toEqual([]);
    expect(hook({ hook_event_name: 'SubagentStart' })).toEqual([]);
    expect(hook({ hook_event_name: 'PostToolUse', tool_name: 'Task', tool_use_id: 'toolu_b' })).toContainEqual({ type: 'agent.remove', agentId: untyped.agentId });
    expect(hook({ hook_event_name: 'SubagentStop', agent_id: 'agent-ccc' })).toEqual([{ type: 'agent.remove', agentId: 'claude:f00dcafe:sub:agent-ccc' }]);
    expect(crew()).toHaveLength(0);
  });

  it('flags the co-pilot as compacting from PreCompact to PostCompact, then hands back what it was doing', () => {
    const { session, clock, emit } = makeSession();
    const mapper = new AgentHookMapper();
    const hook = (payload: Record<string, unknown>) => {
      const events = mapper.map(sanitizeHookPayload({ session_id: SESSION, ...payload }));
      for (const e of events) emit(e);
      clock.advance(250);
      return events;
    };
    const claude = () => session.latestSnapshot!.ide.agents.find((a) => a.id === 'claude:f00dcafe')!;

    // Mid-turn, auto: compacting, then working again.
    hook({ hook_event_name: 'UserPromptSubmit' });
    hook({ hook_event_name: 'PostToolUse', tool_name: 'Read', context: 0.9 });
    expect(claude().compacting).toBeUndefined();
    expect(hook({ hook_event_name: 'PreCompact', trigger: 'auto', custom_instructions: null })).toEqual([{ type: 'agent', agentId: 'claude:f00dcafe', name: 'Claude', role: 'copilot', status: 'tool', detail: 'Compacting context', compacting: true }]);
    expect(claude()).toMatchObject({ status: 'tool', compacting: true });
    expect(session.latestSnapshot!.activity.context).toBeCloseTo(0.9);
    expect(hook({ hook_event_name: 'PostCompact', trigger: 'auto', compact_summary: 'hunter2' })).toEqual([{ type: 'agent', agentId: 'claude:f00dcafe', name: 'Claude', role: 'copilot', status: 'working', detail: 'Working', compacting: false }]);
    expect(claude()).toMatchObject({ status: 'working' });
    expect(claude().compacting).toBeUndefined();

    // After the turn, /compact: finished before, finished after, and no second "Claude finished" in Recent.
    hook({ hook_event_name: 'Stop', context: 0.92 });
    const entries = () => session.latestSnapshot!.ide.history.filter((h) => h.label.startsWith('Claude finished')).length;
    expect(entries()).toBe(1);
    hook({ hook_event_name: 'PreCompact', trigger: 'manual' });
    expect(claude()).toMatchObject({ status: 'tool', compacting: true });
    expect(hook({ hook_event_name: 'PostCompact', trigger: 'manual' })).toMatchObject([{ status: 'done', detail: 'Finished — your turn', compacting: false }]);
    expect(claude()).toMatchObject({ status: 'done', ask: undefined });
    expect(claude().compacting).toBeUndefined();
    expect(entries()).toBe(1);

    // A compaction whose end never arrives ends with the next context reading.
    hook({ hook_event_name: 'PreCompact', trigger: 'auto' });
    expect(claude().compacting).toBe(true);
    hook({ hook_event_name: 'StatusLine', context: 0.2 });
    expect(claude().compacting).toBeUndefined();
    expect(session.latestSnapshot!.activity.context).toBeCloseTo(0.2);
  });

  it('turns MessageDisplay into a pulse: the tachometer and the talk light, nothing on the air or in Recent', () => {
    const { session, clock, emit } = makeSession();
    const mapper = new AgentHookMapper();
    const hook = (payload: Record<string, unknown>) => {
      const events = mapper.map(sanitizeHookPayload({ session_id: SESSION, ...payload }));
      for (const e of events) emit(e);
      clock.advance(250);
      return events;
    };
    const snap = () => session.latestSnapshot!;
    const claude = () => snap().ide.agents.find((a) => a.id === 'claude:f00dcafe')!;

    hook({ hook_event_name: 'Stop' });
    clock.advance(30_000);
    const before = snap();
    const pulse = hook({ hook_event_name: 'MessageDisplay', turn_id: 't1', message_id: 'm1', index: 0, final: false, delta: 'the password is hunter2\n' });
    expect(pulse).toEqual([{ type: 'agent.pulse', agentId: 'claude:f00dcafe' }]);
    expect(JSON.stringify(pulse)).not.toContain('hunter2');
    expect(claude()).toMatchObject({ status: 'done', lastOutputAt: before.at });
    expect(snap().activity.agentActivity).toBeGreaterThan(before.activity.agentActivity);
    expect(snap().ide.history).toEqual(before.ide.history);
    // A pulse for a session no hook has introduced is nothing.
    expect(mapper.map(sanitizeHookPayload({ session_id: 'beefbeef', hook_event_name: 'MessageDisplay', delta: 'x' }))).toEqual([{ type: 'agent.pulse', agentId: 'claude:beefbeef' }]);
    emit({ type: 'agent.pulse', agentId: 'claude:beefbeef' });
    clock.advance(250);
    expect(snap().ide.agents.map((a) => a.id)).toEqual(['claude:f00dcafe']);
  });

  it('maps Codex turn-complete notifications', () => {
    const events = new AgentHookMapper().map(sanitizeHookPayload({ type: 'agent-turn-complete', 'last-assistant-message': 'secret diff' }));
    expect(events).toEqual([{ type: 'agent', agentId: 'codex', name: 'Codex', role: 'copilot', status: 'done', detail: 'Turn complete — your move' }]);
  });
});

describe('context readings', () => {
  it('gives the co-pilot the reading its hooks carry, and the status line updates it without counting as activity', () => {
    const { session, clock, emit } = makeSession();
    const mapper = new AgentHookMapper();
    const hook = (payload: Record<string, unknown>) => {
      const events = mapper.map(sanitizeHookPayload({ session_id: SESSION, ...payload }));
      for (const e of events) emit(e);
      clock.advance(250);
      return events;
    };
    const snap = () => session.latestSnapshot!;

    hook({ hook_event_name: 'UserPromptSubmit' });
    expect(snap().activity.context).toBeNull();

    const pre = hook({ hook_event_name: 'PreToolUse', tool_name: 'Task', tool_use_id: 'toolu_1', tool_input: { subagent_type: 'Explore' }, context: 0.31 });
    expect(pre).toMatchObject([{ role: 'copilot', context: 0.31 }, { parentId: 'claude:f00dcafe' }]);
    expect(pre[1]).not.toHaveProperty('context');
    hook({ hook_event_name: 'PostToolUse', tool_name: 'Task', tool_use_id: 'toolu_1', context: 0.42 });
    expect(snap().activity.context).toBeCloseTo(0.42);

    hook({ hook_event_name: 'Stop', context: 0.45 });
    clock.advance(60_000);
    const before = snap().activity;
    expect(hook({ hook_event_name: 'StatusLine', context: 0.47 })).toEqual([{ type: 'agent.context', agentId: 'claude:f00dcafe', context: 0.47 }]);
    expect(snap().activity.context).toBeCloseTo(0.47);
    expect(snap().activity.agentActivity).toBeLessThanOrEqual(before.agentActivity);
    expect(snap().ide.agents.find((a) => a.id === 'claude:f00dcafe')?.status).toBe('done');

    // A status line without a reading, or for a session that never sent a hook, changes nothing.
    expect(hook({ hook_event_name: 'StatusLine' })).toEqual([]);
    expect(mapper.map(sanitizeHookPayload({ hook_event_name: 'StatusLine', session_id: 'beefbeef', context: 0.9 }))).toHaveLength(1);
    emit({ type: 'agent.context', agentId: 'claude:beefbeef', context: 0.9 });
    clock.advance(250);
    expect(snap().activity.context).toBeCloseTo(0.47);
  });

  it('keeps only readings between 0 and 1', () => {
    expect(sanitizeHookPayload({ hook_event_name: 'Stop', context: 0.5 }).context).toBe(0.5);
    for (const context of [-0.1, 1.5, '0.5', Number.NaN, null]) expect(sanitizeHookPayload({ hook_event_name: 'Stop', context })).not.toHaveProperty('context');
  });
});

describe('cache readings', () => {
  const T = Date.UTC(2026, 9, 21, 9, 0);
  const reply = (id: string, at: number, read: number, write: number, ttl?: number) => ({ id, at, read, write, fresh: 2, ...(ttl ? { ttl } : {}) });

  it("adds up the session's hit share once per reply, keeps the latest call, and follows the Context gauge's session", () => {
    const { session, clock, emit } = makeSession();
    const mapper = new AgentHookMapper();
    const hook = (payload: Record<string, unknown>, sessionId = SESSION) => {
      const events = mapper.map(sanitizeHookPayload({ session_id: sessionId, ...payload }));
      for (const e of events) emit(e);
      clock.advance(250);
      return events;
    };
    const cache = () => session.latestSnapshot!.activity.cache;

    hook({ hook_event_name: 'SessionStart' });
    expect(cache()).toBeNull();
    // A prompt brings only the time: no hit share yet, and no lifetime to count down.
    hook({ hook_event_name: 'UserPromptSubmit', cache: { at: T } });
    expect(cache()).toEqual({ hit: null, at: T });

    // A cold first reply writes everything; the crew never gets the reading.
    const pre = hook({ hook_event_name: 'PostToolUse', tool_name: 'Read', context: 0.1, cache: reply('msg_1', T + 5_000, 0, 9_998, 3600) });
    expect(pre.filter((e) => e.type === 'agent' && e.role !== 'copilot').some((e) => 'cache' in e)).toBe(false);
    expect(cache()).toEqual({ hit: 0, at: T + 5_000, ttl: 3600 });
    // Parallel tool calls bring the same reply back: it counts once.
    hook({ hook_event_name: 'PostToolUse', tool_name: 'Grep', context: 0.1, cache: reply('msg_1', T + 5_000, 0, 9_998, 3600) });
    expect(cache()?.hit).toBe(0);
    // The next reply reads it all back and writes only its new turn; a reply that writes nothing keeps the lifetime.
    hook({ hook_event_name: 'PostToolUse', tool_name: 'Edit', context: 0.11, cache: reply('msg_2', T + 9_000, 10_000, 0) });
    expect(cache()).toEqual({ hit: 0.5, at: T + 9_000, ttl: 3600 });
    hook({ hook_event_name: 'Stop', context: 0.12, cache: reply('msg_3', T + 12_000, 10_000, 1_998, 3600) });
    expect(cache()?.hit).toBeCloseTo(20_000 / 32_000, 3);
    expect(session.latestSnapshot!.ide.agents.find((a) => a.id === 'claude:f00dcafe')?.cache).toEqual(cache());

    // Another session with a fuller window takes both readouts; a new session starts from nothing.
    hook({ hook_event_name: 'Stop', context: 0.6, cache: reply('msg_9', T + 20_000, 900, 98, 300) }, 'beefbeef-1');
    expect(cache()).toEqual({ hit: 0.9, at: T + 20_000, ttl: 300 });
  });

  it('keeps only well-formed readings', () => {
    expect(sanitizeHookPayload({ hook_event_name: 'Stop', cache: { id: 'msg_1', at: T, read: 5, write: 1, fresh: 2, ttl: 3600 } }).cache).toEqual({ id: 'msg_1', at: T, read: 5, write: 1, fresh: 2, ttl: 3600 });
    // A reading needs a time; bad counts are dropped together; a lifetime is 5 minutes or an hour.
    for (const cache of [{ read: 5 }, { at: -1 }, { at: 'now' }, 'cache', null]) expect(sanitizeHookPayload({ hook_event_name: 'Stop', cache })).not.toHaveProperty('cache');
    expect(sanitizeHookPayload({ hook_event_name: 'Stop', cache: { at: T, read: -5, write: 1, fresh: 2, ttl: 60 } }).cache).toEqual({ at: T });
    expect(sanitizeHookPayload({ hook_event_name: 'Stop', cache: { at: T, id: 'x'.repeat(200) } }).cache?.id).toHaveLength(80);
  });
});

describe('sanitizeHookPayload', () => {
  it('keeps metadata and drops prompts, tool inputs and outputs', () => {
    const clean = sanitizeHookPayload({
      hook_event_name: 'PreToolUse',
      session_id: SESSION,
      transcript_path: '/Users/me/.claude/projects/acme/123.jsonl',
      cwd: '/Users/me/acme',
      prompt: 'the password is hunter2',
      tool_name: 'Task',
      tool_use_id: 'toolu_1',
      tool_input: { subagent_type: 'code-reviewer', prompt: 'review hunter2.ts', command: 'cat .env' },
      tool_response: { stdout: 'API_KEY=sk-123' },
      message: 'hunter2',
    });
    expect(clean).toEqual({
      hook_event_name: 'PreToolUse',
      session_id: SESSION,
      tool_name: 'Task',
      tool_use_id: 'toolu_1',
      subagent_type: 'code-reviewer',
    });
    expect(JSON.stringify(clean)).not.toMatch(/hunter2|sk-123|acme|\.env/);
  });

  it("keeps a sub-agent's id and type, a compaction's trigger, and never reply text or summaries", () => {
    expect(sanitizeHookPayload({ hook_event_name: 'SubagentStart', session_id: SESSION, agent_id: 'agent-abc123', agent_type: 'Explore' })).toEqual({ hook_event_name: 'SubagentStart', session_id: SESSION, agent_id: 'agent-abc123', subagent_type: 'Explore' });
    expect(sanitizeHookPayload({ hook_event_name: 'SubagentStop', agent_id: 'def456', agent_type: '', agent_transcript_path: '/x/hunter2.jsonl', last_assistant_message: 'hunter2', stop_hook_active: false })).toEqual({ hook_event_name: 'SubagentStop', agent_id: 'def456', subagent_type: '' });
    expect(sanitizeHookPayload({ hook_event_name: 'PreCompact', trigger: 'manual', custom_instructions: 'keep hunter2' })).toEqual({ hook_event_name: 'PreCompact', trigger: 'manual' });
    expect(sanitizeHookPayload({ hook_event_name: 'PostCompact', trigger: 'auto', compact_summary: 'hunter2 did things' })).toEqual({ hook_event_name: 'PostCompact', trigger: 'auto' });
    expect(sanitizeHookPayload({ hook_event_name: 'PreCompact', trigger: 'later' })).toEqual({ hook_event_name: 'PreCompact' });
    expect(sanitizeHookPayload({ hook_event_name: 'MessageDisplay', turn_id: 't', message_id: 'm', index: 0, final: true, delta: 'hunter2' })).toEqual({ hook_event_name: 'MessageDisplay' });
    expect(sanitizeHookPayload({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'hunter2' }, permission_suggestions: [{ rules: ['hunter2'] }] })).toEqual({ hook_event_name: 'PermissionRequest', tool_name: 'Bash' });
  });

  it("keeps a StopFailure's error kind, never its details", () => {
    expect(sanitizeHookPayload({ hook_event_name: 'StopFailure', error: 'rate_limit', error_details: '429', last_assistant_message: 'API Error' })).toEqual({
      hook_event_name: 'StopFailure',
      error: 'rate_limit',
    });
    for (const error of ['Rate limit', 'rate-limit; rm -rf', 'x'.repeat(41), 42]) expect(sanitizeHookPayload({ error })).not.toHaveProperty('error');
  });

  it('copes with junk', () => {
    expect(sanitizeHookPayload(null)).toEqual({});
    expect(sanitizeHookPayload('PreToolUse')).toEqual({});
    expect(sanitizeHookPayload({ hook_event_name: 42, tool_input: 'x' })).toEqual({});
    expect(sanitizeHookPayload({ hook_event_name: 'x'.repeat(500) }).hook_event_name).toHaveLength(40);
  });
});

describe('parseNeutralAgentEvent', () => {
  it('validates provider-neutral events', () => {
    expect(parseNeutralAgentEvent({ type: 'agent', agentId: 'a', name: 'Aider', status: 'tool', role: 'eng', detail: 'Editing' })).toMatchObject({
      status: 'tool',
      role: 'eng',
    });
    expect(parseNeutralAgentEvent({ type: 'agent', agentId: 'a', name: 'Aider', status: 'dancing' })).toBeUndefined();
    expect(parseNeutralAgentEvent({ type: 'agent', agentId: 'a', name: 'A', status: 'idle', context: 7 })).toMatchObject({ context: undefined });
    expect(parseNeutralAgentEvent({ type: 'agent.remove', agentId: 'a' })).toEqual({ type: 'agent.remove', agentId: 'a' });
    // What a waiting agent waits for, and the tool it wants approved.
    expect(parseNeutralAgentEvent({ type: 'agent', agentId: 'a', name: 'Aider', status: 'waiting', ask: 'approval', tool: 'shell' })).toMatchObject({ ask: 'approval', tool: 'shell' });
    expect(parseNeutralAgentEvent({ type: 'agent', agentId: 'a', name: 'Aider', status: 'waiting', ask: 'bribe' })).not.toHaveProperty('ask');
    expect(parseNeutralAgentEvent({ type: 'agent', agentId: 'a', name: 'Aider', status: 'working', ask: 'question' })).not.toHaveProperty('ask');
  });
});
