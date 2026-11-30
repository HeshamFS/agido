import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';
import { createIntegrationFixture } from '../scripts/e2e-fixtures.ts';
import { accessCookie, accessKey } from '../src/server/access.ts';
import { fakeComputer, fakeWorkspace } from './runtime-fixtures.ts';

const other = 'synthetic-other-owner';
const secret = 'bravosecret';

test(
  'every crew route added in M1b refuses a second owner and leaves its rows unchanged',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 300_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_isolation_${suffix}`;
    const bossSchema = `test_isolation_boss_${suffix}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    t.after(async () => {
      await admin.query(
        `DROP SCHEMA IF EXISTS ${bossSchema} CASCADE; DROP SCHEMA ${schema} CASCADE`,
      );
      await admin.end();
    });
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.href;
    process.env.PGBOSS_SCHEMA = bossSchema;
    const dataDirectory = await mkdtemp(join(tmpdir(), 'nod-isolation-'));
    process.env.NOD_DATA_ROOT = dataDirectory;
    t.after(() => rm(dataDirectory, { recursive: true, force: true }));
    const { createApplication } = await import('../src/server/composition.ts');
    const { pool } = await import('../src/server/db.ts');
    const { dataRoot, port, ownerId } = await import('../src/server/config.ts');
    const { activeThread } = await import('../src/server/thread.ts');
    const { crewTaskRules, crewTaskStart } = await import('../src/server/crew/tasks.ts');
    const { createCrewNotes } = await import('../src/server/crew/notes.ts');
    const { createCrewGuard } = await import('../src/server/crew/guard.ts');
    const { scheduleAdmission } = await import('../src/server/crew/schedules.ts');
    const { transaction } = await import('../src/server/transaction.ts');
    assert.notEqual(ownerId, other);
    const application = await createApplication(
      {
        agent: {
          async open(options) {
            return {
              resumed: false,
              abort() {},
              dispose() {},
              async prompt() {
                options.onEvent({ type: 'final', text: 'Synthetic answer.' });
              },
            };
          },
          dispose() {},
        },
        memoryCurator: { id: 'fixture', configured: false, curate: async () => ({}) },
        computer: fakeComputer(),
        workspace: fakeWorkspace(),
        integrations: createIntegrationFixture(`http://localhost:${port}`).provider,
        speech: {
          id: 'fixture',
          configured: false,
          synthesize: async () => ({
            bytes: Buffer.alloc(0),
            mimeType: 'audio/mpeg',
            fileName: 'unused.mp3',
          }),
        },
        keyStore: { id: 'fixture', configured: true, getKey: async () => Buffer.alloc(32, 7) },
        model: { provider: 'fixture', name: 'fixture', configured: true },
      },
      { workers: false, channels: false, heartbeat: false },
    );
    t.after(async () => {
      await application.app.close();
      await pool.end();
    });
    const headers = {
      host: `localhost:${port}`,
      origin: `http://localhost:${port}`,
      cookie: `${accessCookie(port)}=${await accessKey(dataRoot)}`,
    };
    const call = (method: string, path: string, payload?: unknown) =>
      application.app.inject({
        method: method as 'GET',
        url: path,
        headers,
        ...(payload === undefined ? {} : { payload: payload as never }),
      });

    const created = async (name: string) => {
      const response = await call('POST', '/api/crew/agents', { name, role: 'Synthetic role' });
      assert.equal(response.statusCode, 201, response.body);
      return response.json().agent.id as string;
    };
    const a1 = await created('Alpha One');
    const a2 = await created('Alpha Two');
    const groupResponse = await call('POST', '/api/crew/groups', {
      name: 'Alpha Group',
      members: [a1, a2],
    });
    assert.equal(groupResponse.statusCode, 201, groupResponse.body);
    const aGroup = groupResponse.json().group as {
      id: string;
      sessionId: string;
      revision: number;
    };
    const aThread = (await activeThread()).id;
    const aSchedule = randomUUID();
    await pool.query(
      `INSERT INTO schedules(id,owner_id,title,prompt,cron,time_zone,enabled)
       VALUES($1,$2,'Alpha schedule','Synthetic.','0 9 * * 1','UTC',false)`,
      [aSchedule, ownerId],
    );

    const b = {
      thread: randomUUID(),
      agent1: randomUUID(),
      agent2: randomUUID(),
      session1: randomUUID(),
      session2: randomUUID(),
      group: randomUUID(),
      groupSession: randomUUID(),
      turn: randomUUID(),
      message: randomUUID(),
      userMessage: randomUUID(),
      card: randomUUID(),
      schedule: randomUUID(),
      task: randomUUID(),
      taskTurn: randomUUID(),
    };
    await pool.query('INSERT INTO threads(id,owner_id) VALUES($1,$2)', [b.thread, other]);
    await pool.query('INSERT INTO crew_activation(owner_id) VALUES($1)', [other]);
    for (const [id, session, name] of [
      [b.agent1, b.session1, `Bravo ${secret} One`],
      [b.agent2, b.session2, `Bravo ${secret} Two`],
    ] as const) {
      await pool.query(
        `INSERT INTO crew_agents(id,owner_id,name,accent,session_id) VALUES($1,$2,$3,'teal',$4)`,
        [id, other, name, session],
      );
      await pool.query(
        "INSERT INTO crew_sessions(session_id,owner_id,agent_id,kind) VALUES($1,$2,$3,'chat')",
        [session, other, id],
      );
    }
    await pool.query(
      `INSERT INTO crew_groups(id,owner_id,name,session_id,members,lead_agent_id)
       VALUES($1,$2,$3,$4,$5::uuid[],$6)`,
      [b.group, other, `Bravo ${secret} Group`, b.groupSession, [b.agent1, b.agent2], b.agent1],
    );
    await pool.query(
      "INSERT INTO crew_sessions(session_id,owner_id,group_id,kind) VALUES($1,$2,$3,'group')",
      [b.groupSession, other, b.group],
    );
    await pool.query(
      `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status)
       VALUES($1,$2,$3,$4,'user',$5,'waiting')`,
      [b.turn, other, b.thread, b.groupSession, `${secret} prompt`],
    );
    await pool.query(
      `INSERT INTO crew_turns(turn_id,owner_id,agent_id,place,conversation_id) VALUES($1,$2,$3,'group',$4)`,
      [b.turn, other, b.agent1, b.groupSession],
    );
    await pool.query(
      `INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id) VALUES($1,$2,'user',$3,$4,$5)`,
      [b.userMessage, other, `${secret} user words`, b.thread, b.turn],
    );
    await pool.query(
      `INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id) VALUES($1,$2,'assistant',$3,$4,$5)`,
      [b.message, other, `${secret} answer`, b.thread, b.turn],
    );
    await pool.query(
      `INSERT INTO card_interactions(id,owner_id,thread_id,message_id,turn_id,session_id,options)
       VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)`,
      [
        b.card,
        other,
        b.thread,
        b.message,
        b.turn,
        b.groupSession,
        JSON.stringify([{ id: 'a', label: 'A' }]),
      ],
    );
    await pool.query(
      `INSERT INTO schedules(id,owner_id,title,prompt,cron,time_zone,enabled)
       VALUES($1,$2,$3,'Synthetic.','0 9 * * 1','UTC',false)`,
      [b.schedule, other, `${secret} schedule`],
    );
    await pool.query('INSERT INTO crew_schedules(schedule_id,owner_id,agent_id) VALUES($1,$2,$3)', [
      b.schedule,
      other,
      b.agent1,
    ]);
    await pool.query(
      'INSERT INTO crew_schedule_generations(schedule_id,owner_id,generation) VALUES($1,$2,1)',
      [b.schedule, other],
    );
    await pool.query('INSERT INTO crew_quiesced(schedule_id,owner_id) VALUES($1,$2)', [
      b.schedule,
      other,
    ]);
    await pool.query(
      `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status)
       VALUES($1,$2,$3,$4,'user',$5,'succeeded')`,
      [b.taskTurn, other, b.thread, b.task, `${secret} task prompt`],
    );
    await pool.query(
      `INSERT INTO crew_turns(turn_id,owner_id,agent_id,place,conversation_id,origin_conversation_id)
       VALUES($1,$2,$3,'task',$4,$5)`,
      [b.taskTurn, other, b.agent1, b.session1, b.thread],
    );
    await pool.query(
      "INSERT INTO crew_sessions(session_id,owner_id,agent_id,kind) VALUES($1,$2,$3,'task')",
      [b.task, other, b.agent1],
    );
    await pool.query(
      `INSERT INTO tasks(id,owner_id,turn_id,title,done_when,now_text,session_id,activity_key)
       VALUES($1,$2,$3,$4,'Synthetic.','Synthetic.',$1,$5)`,
      [b.task, other, b.taskTurn, `${secret} task`, `${aThread}:shared-key`],
    );

    const tables = (
      await pool.query<{ name: string }>(
        `SELECT table_name AS name FROM information_schema.columns
         WHERE table_schema=current_schema() AND column_name='owner_id' ORDER BY table_name`,
      )
    ).rows.map((row) => row.name);
    const snapshot = async () => {
      const rows: Record<string, string[]> = {};
      for (const table of tables)
        rows[table] = (
          await pool.query<{ row: string }>(
            `SELECT to_jsonb(x)::text AS row FROM "${table}" x WHERE owner_id=$1 ORDER BY 1`,
            [other],
          )
        ).rows.map((row) => row.row);
      return rows;
    };
    const before = await snapshot();
    assert.ok(before.crew_groups!.length === 1 && before.tasks!.length === 1);

    const uuid = randomUUID;
    const routes: Array<[string, string, string, unknown, number[]]> = [
      ['state of B group', 'GET', `/api/state?groupId=${b.group}`, undefined, [404]],
      ['state of B agent', 'GET', `/api/state?agentId=${b.agent1}`, undefined, [404]],
      ['messages of B group', 'GET', `/api/messages?groupId=${b.group}`, undefined, [404]],
      [
        'search B group',
        'GET',
        `/api/messages/search?q=${secret}&groupId=${b.group}`,
        undefined,
        [404],
      ],
      [
        'around in B group',
        'GET',
        `/api/messages/around/${b.message}?groupId=${b.group}`,
        undefined,
        [404],
      ],
      [
        'around B message in A group',
        'GET',
        `/api/messages/around/${b.message}?groupId=${aGroup.id}`,
        undefined,
        [404],
      ],
      [
        'send to B group',
        'POST',
        '/api/messages',
        { clientMessageId: uuid(), text: 'hello', groupId: b.group },
        [404],
      ],
      [
        'send to B agent',
        'POST',
        '/api/messages',
        { clientMessageId: uuid(), text: 'hello', agentId: b.agent1 },
        [404],
      ],
      [
        'react in B group',
        'POST',
        `/api/messages/${b.message}/reaction`,
        { reaction: '\u{1F44D}', groupId: b.group },
        [404],
      ],
      [
        'react to B message from A group',
        'POST',
        `/api/messages/${b.message}/reaction`,
        { reaction: '\u{1F44D}', groupId: aGroup.id },
        [404],
      ],
      [
        'select B card in B group',
        'POST',
        `/api/interactions/${b.card}/select`,
        { optionIds: ['a'], groupId: b.group },
        [404],
      ],
      [
        'select B card in A group',
        'POST',
        `/api/interactions/${b.card}/select`,
        { optionIds: ['a'], groupId: aGroup.id },
        [404, 503],
      ],
      [
        'create group of B agents',
        'POST',
        '/api/crew/groups',
        { name: 'Stolen', members: [b.agent1, b.agent2] },
        [404],
      ],
      [
        'create group mixing A and B',
        'POST',
        '/api/crew/groups',
        { name: 'Mixed', members: [a1, b.agent1] },
        [404],
      ],
      [
        'create group with B lead',
        'POST',
        '/api/crew/groups',
        { name: 'Led', members: [a1, a2], lead: b.agent1 },
        [400, 404],
      ],
      [
        'patch B group',
        'PATCH',
        `/api/crew/groups/${b.group}`,
        { name: 'Renamed', revision: 0 },
        [404],
      ],
      [
        'add B agent to A group',
        'PATCH',
        `/api/crew/groups/${aGroup.id}`,
        { members: [a1, b.agent1], lead: a1, revision: aGroup.revision },
        [404],
      ],
      [
        'B agent as A group lead',
        'PATCH',
        `/api/crew/groups/${aGroup.id}`,
        { lead: b.agent1, revision: aGroup.revision },
        [400, 404],
      ],
      ['stop B group', 'POST', `/api/crew/groups/${b.group}/stop`, {}, [404]],
      ['archive B group', 'POST', `/api/crew/groups/${b.group}/archive`, {}, [404]],
      [
        'seen B group',
        'POST',
        '/api/crew/seen',
        { targetId: b.group, conversationId: b.groupSession, messageId: b.message },
        [404],
      ],
      [
        'seen A group with B conversation',
        'POST',
        '/api/crew/seen',
        { targetId: aGroup.id, conversationId: b.groupSession, messageId: b.message },
        [200],
      ],
      [
        'seen A group with B message',
        'POST',
        '/api/crew/seen',
        { targetId: aGroup.id, conversationId: aGroup.sessionId, messageId: b.message },
        [404],
      ],
      [
        'assign B schedule to A agent',
        'PUT',
        `/api/crew/schedules/${b.schedule}/agent`,
        { agentId: a1 },
        [404],
      ],
      [
        'unassign B schedule',
        'PUT',
        `/api/crew/schedules/${b.schedule}/agent`,
        { agentId: null },
        [404],
      ],
      [
        'assign A schedule to B agent',
        'PUT',
        `/api/crew/schedules/${aSchedule}/agent`,
        { agentId: b.agent1 },
        [404],
      ],
      ['re-enable B schedule', 'PATCH', `/api/schedules/${b.schedule}`, { enabled: true }, [404]],
      [
        'run B schedule',
        'POST',
        `/api/schedules/${b.schedule}/run`,
        { requestId: uuid(), expectedRevision: 0 },
        [404],
      ],
      ['delete B schedule', 'DELETE', `/api/schedules/${b.schedule}`, undefined, [404]],
      ['open chat of B message', 'GET', `/api/crew/messages/${b.message}/chat`, undefined, [404]],
      [
        'open chat of B task message',
        'GET',
        `/api/crew/messages/${b.userMessage}/chat`,
        undefined,
        [404],
      ],
      ['stop B agent', 'POST', `/api/crew/agents/${b.agent1}/stop`, undefined, [404]],
      ['reset B agent', 'POST', `/api/crew/agents/${b.agent1}/reset`, undefined, [404]],
      ['archive B agent', 'POST', `/api/crew/agents/${b.agent1}/archive`, undefined, [404]],
      ['restore B agent', 'POST', `/api/crew/agents/${b.agent1}/restore`, undefined, [404]],
      ['patch B agent', 'PATCH', `/api/crew/agents/${b.agent1}`, { role: 'Taken' }, [404]],
    ];
    const outcomes: string[] = [];
    for (const [label, method, path, payload, expected] of routes) {
      const response = await call(method, path, payload);
      if (!expected.includes(response.statusCode) || response.body.includes(secret))
        outcomes.push(`${label}: ${response.statusCode} ${response.body.slice(0, 240)}`);
    }
    for (const [label, path] of [
      ['main state', '/api/state'],
      ['A group state', `/api/state?groupId=${aGroup.id}`],
      ['A agent state', `/api/state?agentId=${a1}`],
      ['crew roster', '/api/crew'],
      ['tasks', '/api/tasks'],
      ['schedules', '/api/schedules'],
      ['main search', `/api/messages/search?q=${secret}`],
      ['A group search', `/api/messages/search?q=${secret}&groupId=${aGroup.id}`],
    ] as const) {
      const response = await call('GET', path);
      if (response.statusCode !== 200 || response.body.includes(secret))
        outcomes.push(
          `${label}: ${response.statusCode} leaks or fails ${response.body.slice(0, 240)}`,
        );
      for (const id of Object.values(b))
        if (response.body.includes(id)) outcomes.push(`${label}: shows B id ${id}`);
    }

    const aTurn = randomUUID();
    await pool.query(
      `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status)
       VALUES($1,$2,$3,$3,'user','Synthetic.','running')`,
      [aTurn, ownerId, aThread],
    );
    await pool.query(
      `INSERT INTO crew_turns(turn_id,owner_id,agent_id,place,conversation_id) VALUES($1,$2,NULL,'chat',$3)`,
      [aTurn, ownerId, aThread],
    );
    const refusal = async (label: string, action: () => Promise<unknown>) => {
      try {
        await action();
        outcomes.push(`${label}: accepted`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        for (const id of Object.values(b))
          if (message.includes(id)) outcomes.push(`${label}: leaks ${message}`);
      }
    };
    await refusal('task start naming B agent', () =>
      crewTaskRules(pool, ownerId, aTurn, { action: 'start', agent: `Bravo ${secret} One` }),
    );
    await refusal('task start delegating to B agent id', () =>
      transaction((client) => crewTaskStart(client, ownerId, aTurn, randomUUID(), b.agent1), pool),
    );
    const keyed = await crewTaskRules(pool, ownerId, aTurn, { action: 'start', key: 'shared-key' });
    assert.equal(keyed.delegate, undefined);
    const enqueued: unknown[] = [];
    const notes = createCrewNotes({
      pool,
      ownerId,
      lockThread: async () => ({ id: aThread }),
      withTurnLock: async (_turn, operation, database) => operation(database),
      enqueueTurn: async (...args) => {
        enqueued.push(args);
        return randomUUID();
      },
    });
    await refusal('note to B agent', () =>
      notes.message(
        { threadId: aThread, turnId: aTurn, signal: new AbortController().signal },
        { action: 'message', to: `Bravo ${secret} One`, text: 'Synthetic note.' },
      ),
    );
    assert.equal(enqueued.length, 0);
    const admission = await transaction(
      (client) =>
        scheduleAdmission(client, ownerId, b.schedule, async () => ({ id: aThread }), false),
      pool,
    );
    if (!admission.refused && admission.agentId === b.agent1)
      outcomes.push('schedule admission of B schedule binds B agent');
    const guard = createCrewGuard(pool, ownerId);
    const paid: string[] = [];
    const guarded = guard.dispatchers({
      requestPayment: async (turn: { turnId: string }) => {
        paid.push(turn.turnId);
        return { status: 'requested' };
      },
    } as never) as unknown as {
      requestPayment(turn: { turnId: string }, ...rest: unknown[]): Promise<unknown>;
    };
    await refusal('payment from B delegated task turn', () =>
      guarded.requestPayment(
        { turnId: b.taskTurn },
        {},
        () => undefined,
        () => undefined,
      ),
    );

    assert.deepEqual(await snapshot(), before);
    assert.deepEqual(outcomes, []);
  },
);

test(
  'a task started from inside a delegated task is still delegated work and cannot request a payment',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 120_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_isolation_pay_${suffix}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    const pool = new pg.Pool({ connectionString: url.href });
    t.after(async () => {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    });
    const { ensureCrewSchema } = await import('../src/server/crew/schema.ts');
    const { crewTaskRules, crewTaskStart } = await import('../src/server/crew/tasks.ts');
    const { createCrewGuard, delegatedPaymentError } = await import('../src/server/crew/guard.ts');
    await pool.query(`
      CREATE TABLE threads (id uuid PRIMARY KEY, owner_id text NOT NULL);
      CREATE TABLE turns (id uuid PRIMARY KEY, owner_id text NOT NULL, thread_id uuid NOT NULL,
        session_id uuid NOT NULL, proactive boolean NOT NULL DEFAULT false);
      CREATE TABLE tasks (id uuid PRIMARY KEY, owner_id text NOT NULL, turn_id uuid, activity_key text);`);
    await ensureCrewSchema(pool);
    const owner = 'synthetic-payment-owner';
    const thread = randomUUID();
    const writer = randomUUID();
    const writerChat = randomUUID();
    await pool.query('INSERT INTO threads(id,owner_id) VALUES($1,$2)', [thread, owner]);
    await pool.query('INSERT INTO crew_activation(owner_id) VALUES($1)', [owner]);
    await pool.query(
      `INSERT INTO crew_agents(id,owner_id,name,accent,session_id) VALUES($1,$2,'Writer','teal',$3)`,
      [writer, owner, writerChat],
    );
    await pool.query(
      `INSERT INTO crew_agents(owner_id,name,accent,is_primary) VALUES($1,'Primary','teal',true)`,
      [owner],
    );
    const parentTask = randomUUID();
    const parent = randomUUID();
    await pool.query('INSERT INTO turns(id,owner_id,thread_id,session_id) VALUES($1,$2,$3,$4)', [
      parent,
      owner,
      thread,
      parentTask,
    ]);
    await pool.query(
      `INSERT INTO crew_turns(turn_id,owner_id,agent_id,place,conversation_id,origin_conversation_id)
       VALUES($1,$2,$3,'task',$4,$5)`,
      [parent, owner, writer, writerChat, thread],
    );
    const guard = createCrewGuard(pool, owner);
    const paid: string[] = [];
    const guarded = guard.dispatchers({
      requestPayment: async (turn: { turnId: string }) => {
        paid.push(turn.turnId);
        return { status: 'requested' };
      },
    } as never) as unknown as {
      requestPayment(turn: { turnId: string }, ...rest: unknown[]): Promise<unknown>;
    };
    await assert.rejects(
      guarded.requestPayment(
        { turnId: parent },
        {},
        () => undefined,
        () => undefined,
      ),
      { message: delegatedPaymentError('Writer') },
    );
    const rules = await crewTaskRules(pool, owner, parent, { action: 'start' });
    assert.equal(rules.delegate, undefined);
    const childTask = randomUUID();
    const binding = await crewTaskStart(pool, owner, parent, childTask);
    assert.ok(binding);
    const child = randomUUID();
    await pool.query('INSERT INTO turns(id,owner_id,thread_id,session_id) VALUES($1,$2,$3,$4)', [
      child,
      owner,
      thread,
      childTask,
    ]);
    await pool.query(
      `INSERT INTO crew_turns(turn_id,owner_id,agent_id,place,conversation_id,origin_conversation_id)
       VALUES($1,$2,$3,$4,$5,$6)`,
      [
        child,
        owner,
        binding.agentId,
        binding.place,
        binding.conversationId,
        binding.originConversationId ?? null,
      ],
    );
    const outcome = await guarded
      .requestPayment(
        { turnId: child },
        {},
        () => undefined,
        () => undefined,
      )
      .then(
        () => 'requested',
        (error: Error) => error.message,
      );
    assert.deepEqual(
      { origin: binding.originConversationId ?? null, outcome, paid },
      { origin: thread, outcome: delegatedPaymentError('Writer'), paid: [] },
    );
  },
);
