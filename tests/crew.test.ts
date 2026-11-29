import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';
import { primaryScopeError } from '../src/shared/crew/contract.ts';

type Reply = { statusCode: number; json(): any; body: string };

test(
  'crew agents are created, edited, archived and kept per owner',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 120_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_crew_${suffix}`;
    const bossSchema = `test_crew_boss_${suffix}`;
    const root = await mkdtemp(join(tmpdir(), 'crew-test-'));
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const environment = {
      DATABASE_URL: process.env.DATABASE_URL,
      PGBOSS_SCHEMA: process.env.PGBOSS_SCHEMA,
      NOD_DATA_ROOT: process.env.NOD_DATA_ROOT,
    };
    const databaseUrl = new URL(process.env.TEST_DATABASE_URL!);
    databaseUrl.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = databaseUrl.href;
    process.env.PGBOSS_SCHEMA = bossSchema;
    process.env.NOD_DATA_ROOT = root;
    const db = await import('../src/server/db.ts');
    const { createApp } = await import('../src/server/app.ts');
    const { dataRoot, ownerId, port } = await import('../src/server/config.ts');
    const { accessCookie, accessKey } = await import('../src/server/access.ts');
    const { registerCrew } = await import('../src/server/crew/index.ts');
    const { ensureCrewSchema } = await import('../src/server/crew/schema.ts');
    t.after(async () => {
      for (const [key, value] of Object.entries(environment))
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      await db.pool.end();
      await admin.query(`DROP SCHEMA IF EXISTS ${bossSchema} CASCADE`);
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
      await rm(root, { recursive: true, force: true });
    });

    const headers = {
      host: `localhost:${port}`,
      origin: `http://localhost:${port}`,
      cookie: `${accessCookie(port)}=${await accessKey(dataRoot)}`,
    };
    const unauthenticated = { host: headers.host, origin: headers.origin };
    const otherOwner = 'crew-other-owner';
    const readers = {
      connectedApps: async () => [
        { slug: 'gmail', name: 'Gmail' },
        { slug: 'gmail', name: 'Gmail' },
        { slug: 'outlook', name: 'Outlook' },
      ],
      mcpServers: async () => [{ connectionId: 'mcp-one', name: 'Notes server' }],
      skills: async () => [
        { name: 'summaries', description: 'Summarize sources.' },
        { name: 'letters', description: 'Draft letters.' },
      ],
    };

    async function service(connectedApps = readers.connectedApps) {
      const app = await createApp();
      await registerCrew(app, { pool: db.pool, ownerId, ...readers, connectedApps });
      const call = (
        method: 'GET' | 'POST' | 'PATCH',
        url: string,
        payload?: unknown,
        requestHeaders: Record<string, string> = headers,
      ) => app.inject({ method, url, headers: requestHeaders, payload: payload as never });
      return { app, call };
    }

    await db.initializeDatabase();
    const { app, call } = await service();
    t.after(() => app.close());
    const list = async () => (await call('GET', '/api/crew')).json();
    const clear = () => db.pool.query('DELETE FROM crew_agents');
    const create = (payload: Record<string, unknown>) => call('POST', '/api/crew/agents', payload);

    await t.test(
      'the crew table is created once, owns no upstream table and survives a second start',
      async () => {
        const snapshot = async () =>
          (
            await db.pool.query(
              `SELECT table_name,column_name,data_type,is_nullable,column_default
               FROM information_schema.columns
               WHERE table_schema=current_schema() AND table_name NOT LIKE 'crew\\_%'
               ORDER BY table_name,ordinal_position`,
            )
          ).rows;
        const columns = (
          await db.pool.query(
            `SELECT column_name FROM information_schema.columns
             WHERE table_schema=current_schema() AND table_name='crew_agents' ORDER BY column_name`,
          )
        ).rows.map((row) => row.column_name);
        assert.deepEqual(columns, [
          'accent',
          'archived_at',
          'created_at',
          'id',
          'is_primary',
          'model',
          'name',
          'owner_id',
          'persona',
          'role',
          'scope',
          'seen_at',
          'session_id',
          'updated_at',
          'voice',
        ]);
        const indexes = (
          await db.pool.query(
            `SELECT indexname,indexdef FROM pg_indexes
             WHERE schemaname=current_schema() AND tablename='crew_agents'
               AND indexname LIKE 'crew_agents_active%' ORDER BY indexname`,
          )
        ).rows;
        assert.deepEqual(
          indexes.map((row) => row.indexname),
          ['crew_agents_active_name', 'crew_agents_active_primary'],
        );
        assert.match(indexes[0].indexdef, /UNIQUE.*lower\(name\).*archived_at IS NULL/s);
        assert.match(indexes[1].indexdef, /UNIQUE.*is_primary.*archived_at IS NULL/s);
        const references = await db.pool.query(
          `SELECT 1 FROM pg_constraint WHERE contype='f'
           AND (conrelid='crew_agents'::regclass OR confrelid='crew_agents'::regclass)`,
        );
        assert.equal(references.rowCount, 0);
        const before = await snapshot();
        await db.initializeDatabase();
        assert.deepEqual(await snapshot(), before);
        await db.pool.query('DROP TABLE crew_agents');
        const without = await snapshot();
        await ensureCrewSchema(db.pool);
        await ensureCrewSchema(db.pool);
        assert.deepEqual(await snapshot(), without);
        assert.deepEqual(without, before);
      },
    );

    await t.test('every non-primary template creates a valid agent', async () => {
      await clear();
      const expected: Record<string, { name: string; accent: string; tools: string[] }> = {
        inbox: { name: 'Inbox', accent: 'sky', tools: ['apps', 'memory'] },
        job_hunter: {
          name: 'Job Hunter',
          accent: 'amber',
          tools: ['web', 'browser', 'workspace', 'memory'],
        },
        funding_scout: {
          name: 'Funding Scout',
          accent: 'lime',
          tools: ['web', 'browser', 'workspace', 'memory'],
        },
        researcher: {
          name: 'Researcher',
          accent: 'indigo',
          tools: ['web', 'workspace', 'memory', 'helpers'],
        },
        writer: { name: 'Writer', accent: 'rose', tools: ['workspace', 'memory'] },
      };
      const templates = (await call('GET', '/api/crew/templates')).json().templates;
      assert.equal(templates.length, 6);
      for (const id of Object.keys(expected)) {
        const reply = await create({ template: id });
        assert.equal(reply.statusCode, 201, reply.body);
      }
      const { agents, primary } = await list();
      assert.equal(primary, null);
      assert.equal(agents.length, 5);
      for (const [id, want] of Object.entries(expected)) {
        const agent = agents.find((item: { name: string }) => item.name === want.name);
        const template = templates.find((item: { id: string }) => item.id === id);
        assert.ok(agent, want.name);
        assert.equal(agent.accent, want.accent);
        assert.equal(agent.role, template.role);
        assert.equal(agent.persona, template.persona);
        assert.deepEqual(agent.scope.tools, want.tools);
        assert.equal(agent.scope.skills, 'all');
        assert.deepEqual(agent.scope.mcp, []);
        assert.equal(agent.isPrimary, false);
      }
      assert.deepEqual(agents.find((item: { name: string }) => item.name === 'Inbox').scope.apps, [
        'gmail',
        'outlook',
      ]);
      assert.equal((await create({ template: 'orchestrator' })).statusCode, 400);
    });

    await t.test(
      'options list each app once and the inbox template stores the mail apps',
      async () => {
        await clear();
        const options = (await call('GET', '/api/crew/options')).json();
        assert.deepEqual(options.apps, [
          { slug: 'gmail', name: 'Gmail' },
          { slug: 'outlook', name: 'Outlook' },
        ]);
        assert.deepEqual(options.mcp, [{ connectionId: 'mcp-one', name: 'Notes server' }]);
        assert.deepEqual(
          options.skills.map((skill: { name: string }) => skill.name),
          ['summaries', 'letters'],
        );
        const none = await service(async () => []);
        try {
          const reply = await none.call('POST', '/api/crew/agents', { template: 'inbox' });
          assert.equal(reply.statusCode, 201);
          assert.deepEqual(reply.json().agent.scope.apps, []);
        } finally {
          await none.app.close();
        }
        await clear();
        const reply = await create({ template: 'inbox' });
        assert.deepEqual(reply.json().agent.scope.apps, ['gmail', 'outlook']);
      },
    );

    await t.test(
      'an active name is unique ignoring case and an archived name is free',
      async () => {
        await clear();
        const first = (await create({ name: 'Scout' })).json().agent;
        const clash = await create({ name: 'sCOUT' });
        assert.equal(clash.statusCode, 409);
        assert.match(clash.json().error, /An active agent is already called sCOUT\./);
        const second = (await create({ name: 'Other' })).json().agent;
        const rename = await call('PATCH', `/api/crew/agents/${second.id}`, { name: ' scout ' });
        assert.equal(rename.statusCode, 409);
        assert.equal((await list()).agents.length, 2);
        assert.equal(
          (await list()).agents.find((item: { id: string }) => item.id === second.id).name,
          'Other',
        );
        assert.equal((await call('POST', `/api/crew/agents/${first.id}/archive`)).statusCode, 200);
        const reused = await create({ name: 'SCOUT' });
        assert.equal(reused.statusCode, 201);
        const restore = await call('POST', `/api/crew/agents/${first.id}/restore`);
        assert.equal(restore.statusCode, 409);
        const { archived } = await list();
        assert.equal(archived.length, 1);
        assert.equal(archived[0].id, first.id);
        assert.notEqual(archived[0].archivedAt, null);
      },
    );

    await t.test(
      'there is one primary agent, its scope is fixed and it cannot be archived',
      async () => {
        await clear();
        const first = await create({ template: 'orchestrator', primary: true });
        assert.equal(first.statusCode, 201, first.body);
        const primary = first.json().agent;
        assert.deepEqual(primary.scope, { apps: 'all', tools: 'all', skills: 'all', mcp: 'all' });
        assert.equal((await list()).primary.id, primary.id);
        const second = await create({ name: 'Second', primary: true });
        assert.equal(second.statusCode, 409);
        const count = () =>
          db.pool.query('SELECT count(*)::int AS n FROM crew_agents WHERE is_primary');
        assert.equal((await count()).rows[0].n, 1);
        const stored = (await db.pool.query('SELECT * FROM crew_agents WHERE id=$1', [primary.id]))
          .rows[0];
        const narrowed = await call('PATCH', `/api/crew/agents/${primary.id}`, {
          scope: { apps: [], tools: ['web'], skills: 'all', mcp: 'all' },
        });
        assert.equal(narrowed.statusCode, 400);
        assert.equal(narrowed.json().error, primaryScopeError);
        assert.deepEqual(
          (await db.pool.query('SELECT * FROM crew_agents WHERE id=$1', [primary.id])).rows[0],
          stored,
        );
        const restricted = await create({
          name: 'Restricted',
          primary: true,
          scope: { tools: ['web'] },
        });
        assert.equal(restricted.statusCode, 400);
        assert.equal(restricted.json().error, primaryScopeError);
        const renamed = await call('PATCH', `/api/crew/agents/${primary.id}`, {
          name: 'Chief',
          persona: 'Plain and short',
        });
        assert.equal(renamed.statusCode, 200);
        assert.equal(renamed.json().agent.name, 'Chief');
        assert.equal(renamed.json().agent.persona, 'Plain and short');
        const refused = await call('POST', `/api/crew/agents/${primary.id}/archive`);
        assert.equal(refused.statusCode, 400);
        assert.equal(refused.json().error, 'The primary agent cannot be archived.');
        assert.equal((await list()).primary.archivedAt, null);
      },
    );

    await t.test('an agent is archived and restored', async () => {
      await clear();
      const agent = (await create({ template: 'writer' })).json().agent;
      const archived = await call('POST', `/api/crew/agents/${agent.id}/archive`);
      assert.equal(archived.statusCode, 200);
      let state = await list();
      assert.equal(state.agents.length, 0);
      assert.equal(state.archived[0].id, agent.id);
      const restored = await call('POST', `/api/crew/agents/${agent.id}/restore`);
      assert.equal(restored.statusCode, 200);
      state = await list();
      assert.equal(state.archived.length, 0);
      assert.equal(state.agents[0].id, agent.id);
      assert.equal(state.agents[0].archivedAt, null);
    });

    await t.test('invalid fields are refused and save nothing', async () => {
      await clear();
      const agent = (await create({ name: 'Keeper' })).json().agent;
      const before = (await db.pool.query('SELECT * FROM crew_agents')).rows;
      const base = { name: 'Valid', role: 'Role', persona: 'Persona', accent: 'teal' };
      const invalid: Array<[string, Record<string, unknown>]> = [
        ['empty name', { name: '' }],
        ['blank name', { name: '   ' }],
        ['41 character name', { name: 'a'.repeat(41) }],
        ['121 character role', { role: 'r'.repeat(121) }],
        ['4001 character persona', { persona: 'p'.repeat(4001) }],
        ['unknown accent', { accent: 'green' }],
        ['unknown tool group', { scope: { tools: ['telepathy'] } }],
        ['settings group', { scope: { tools: ['settings'] } }],
        ['computer group', { scope: { tools: ['web', 'computer'] } }],
        ['unknown voice', { voice: 'not-a-voice' }],
        ['bad app id', { scope: { apps: ['has space'] } }],
        ['too many skills', { scope: { skills: Array.from({ length: 101 }, (_, i) => `s${i}`) } }],
        ['unknown field', { owner_id: otherOwner }],
        ['unknown scope field', { scope: { web: true } }],
      ];
      for (const [label, extra] of invalid) {
        const created = await create({ ...base, ...extra });
        assert.equal(created.statusCode, 400, `create: ${label}`);
        const patched = await call('PATCH', `/api/crew/agents/${agent.id}`, { ...base, ...extra });
        assert.equal(patched.statusCode, 400, `patch: ${label}`);
      }
      assert.equal(
        (
          await create({
            ...base,
            template: 'writer',
            primary: false,
            scope: { tools: ['computer'] },
          })
        ).statusCode,
        400,
      );
      assert.deepEqual((await db.pool.query('SELECT * FROM crew_agents')).rows, before);
    });

    await t.test('every crew route needs the owner key and keeps owners apart', async () => {
      await clear();
      const mine = (await create({ name: 'Mine' })).json().agent;
      const foreign = (
        await db.pool.query(
          `INSERT INTO crew_agents(owner_id,name,accent,is_primary) VALUES($1,'Theirs','rose',false)
           RETURNING id`,
          [otherOwner],
        )
      ).rows[0].id;
      await db.pool.query(
        `INSERT INTO crew_agents(owner_id,name,accent,is_primary) VALUES($1,'Chief','slate',true)`,
        [otherOwner],
      );
      const rows = async () =>
        (
          await db.pool.query('SELECT * FROM crew_agents WHERE owner_id=$1 ORDER BY id', [
            otherOwner,
          ])
        ).rows;
      const before = await rows();
      const state = await list();
      assert.equal(state.primary, null);
      assert.deepEqual(
        state.agents.map((item: { id: string }) => item.id),
        [mine.id],
      );
      const attempts: Array<[Reply, string]> = [
        [await call('PATCH', `/api/crew/agents/${foreign}`, { name: 'Taken' }), 'patch'],
        [await call('POST', `/api/crew/agents/${foreign}/archive`), 'archive'],
        [await call('POST', `/api/crew/agents/${foreign}/restore`), 'restore'],
        [await call('PATCH', `/api/crew/agents/${randomUUID()}`, { name: 'Nobody' }), 'unknown'],
        [await call('PATCH', '/api/crew/agents/not-an-id', { name: 'Nobody' }), 'malformed'],
      ];
      for (const [reply, label] of attempts) assert.equal(reply.statusCode, 404, label);
      assert.deepEqual(await rows(), before);
      const routes: Array<['GET' | 'POST' | 'PATCH', string, unknown?]> = [
        ['GET', '/api/crew'],
        ['GET', '/api/crew/templates'],
        ['GET', '/api/crew/options'],
        ['POST', '/api/crew/agents', { name: 'Anonymous' }],
        ['PATCH', `/api/crew/agents/${mine.id}`, { name: 'Anonymous' }],
        ['POST', `/api/crew/agents/${mine.id}/archive`],
        ['POST', `/api/crew/agents/${mine.id}/restore`],
      ];
      for (const [method, url, payload] of routes)
        assert.equal((await call(method, url, payload, unauthenticated)).statusCode, 401, url);
      assert.equal((await list()).agents[0].name, 'Mine');
      assert.equal((await list()).archived.length, 0);
    });
  },
);
