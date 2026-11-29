import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import type { RuntimeContext } from '../src/ports/agent.ts';
import { visibleIn } from '../src/shared/crew/visibility.ts';
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { primaryScopeError } from '../src/shared/crew/contract.ts';
import { summarizeScope } from '../src/shared/crew/scope.ts';
import { appPagePath } from '../src/shared/app-links.ts';
import { analyticsRoute } from '../src/web/lib/analytics-privacy.ts';

type Reply = { statusCode: number; json(): any; body: string };

test(
  'crew agents are created, edited, archived and kept per owner',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 600_000 },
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
        const snapshotOf = async (name: string) =>
          (
            await db.pool.query(
              `SELECT table_name,column_name,data_type,is_nullable,column_default
               FROM information_schema.columns
               WHERE table_schema=$1 AND table_name NOT LIKE 'crew\\_%'
               ORDER BY table_name,ordinal_position`,
              [name],
            )
          ).rows;
        const baselineSchema = `${schema}_base`;
        await admin.query(`CREATE SCHEMA ${baselineSchema}`);
        const source = (await readFile('src/server/db.ts', 'utf8'))
          .replace("import { ensureCrewSchema } from './crew/schema.ts';\n", '')
          .replace('  await ensureCrewSchema(pool);\n', '')
          .replace(
            "from 'pg'",
            `from '${createRequire(join(process.cwd(), 'package.json')).resolve('pg')}'`,
          )
          .replaceAll(
            /from '\.\/([^']+)'/g,
            `from '${process.cwd().replaceAll('\\', '/')}/src/server/$1'`,
          );
        assert.doesNotMatch(source, /ensureCrewSchema|crew\//);
        const script = join(root, 'baseline-db.mts');
        await writeFile(script, `${source}\nawait initializeDatabase();\nawait pool.end();\n`);
        const baselineUrl = new URL(process.env.TEST_DATABASE_URL!);
        baselineUrl.searchParams.set('options', `-c search_path=${baselineSchema}`);
        await promisify(execFile)(process.execPath, ['--import', 'tsx', script], {
          env: {
            ...process.env,
            DATABASE_URL: baselineUrl.href,
            PGBOSS_SCHEMA: `${bossSchema}_base`,
            NOD_DATA_ROOT: root,
          },
        });
        const baseline = await snapshotOf(baselineSchema);
        assert.ok(baseline.length > 20);
        assert.equal(
          (
            await db.pool.query(
              `SELECT 1 FROM information_schema.tables WHERE table_schema=$1 AND table_name='crew_agents'`,
              [baselineSchema],
            )
          ).rowCount,
          0,
        );
        await admin.query(`DROP SCHEMA ${baselineSchema} CASCADE`);
        const before = await snapshot();
        assert.deepEqual(before, baseline);
        await db.initializeDatabase();
        assert.deepEqual(await snapshot(), before);
        await db.pool.query('DROP TABLE crew_agents');
        const without = await snapshot();
        await ensureCrewSchema(db.pool);
        await ensureCrewSchema(db.pool);
        assert.deepEqual(await snapshot(), without);
        assert.deepEqual(without, baseline);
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
          scope: { apps: 'all', tools: ['web'], skills: 'all', mcp: 'all' },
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
      const fullScope = { apps: [], tools: ['web'], skills: 'all', mcp: [] };
      const invalid: Array<[string, Record<string, unknown>]> = [
        ['empty name', { name: '' }],
        ['blank name', { name: '   ' }],
        ['41 character name', { name: 'a'.repeat(41) }],
        ['121 character role', { role: 'r'.repeat(121) }],
        ['4001 character persona', { persona: 'p'.repeat(4001) }],
        ['unknown accent', { accent: 'green' }],
        ['unknown tool group', { scope: { ...fullScope, tools: ['telepathy'] } }],
        ['settings group', { scope: { ...fullScope, tools: ['settings'] } }],
        ['computer group', { scope: { ...fullScope, tools: ['web', 'computer'] } }],
        ['unknown voice', { voice: 'not-a-voice' }],
        ['custom voice id', { voice: 'elevenlabs-direct:abc123' }],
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
        if (label.endsWith(' group') && label !== 'unknown tool group') {
          assert.match(created.json().error, /Only the primary agent/, `create: ${label}`);
          assert.match(patched.json().error, /Only the primary agent/, `patch: ${label}`);
        }
      }
      assert.equal(
        (
          await create({
            ...base,
            template: 'writer',
            primary: false,
            scope: { ...fullScope, tools: ['computer'] },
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

    await t.test(
      'a scope must name all four dimensions, so nothing widens by omission',
      async () => {
        await clear();
        const agent = (
          await create({
            name: 'Narrow',
            scope: { apps: ['gmail'], tools: ['memory'], skills: ['letters'], mcp: [] },
          })
        ).json().agent;
        const before = (await db.pool.query('SELECT * FROM crew_agents')).rows;
        const partial = await call('PATCH', `/api/crew/agents/${agent.id}`, {
          scope: { tools: ['web'] },
        });
        assert.equal(partial.statusCode, 400);
        assert.equal((await create({ name: 'Open', scope: { tools: ['web'] } })).statusCode, 400);
        assert.deepEqual((await db.pool.query('SELECT * FROM crew_agents')).rows, before);
      },
    );

    await t.test(
      'the inbox apps are read from connected apps at creation and no other reader',
      async () => {
        await clear();
        let connected = [{ slug: 'gmail', name: 'Gmail' }];
        const lean = await createApp();
        await registerCrew(lean, {
          pool: db.pool,
          ownerId,
          connectedApps: async () => connected,
          mcpServers: async () => {
            throw new Error('The MCP reader must not run.');
          },
          skills: async () => {
            throw new Error('The skills reader must not run.');
          },
        });
        try {
          const asked = (payload: unknown) =>
            lean.inject({
              method: 'POST',
              url: '/api/crew/agents',
              headers,
              payload: payload as never,
            });
          const templates = await lean.inject({ url: '/api/crew/templates', headers });
          assert.equal(templates.statusCode, 200);
          connected = [
            { slug: 'gmail', name: 'Gmail' },
            { slug: 'outlook', name: 'Outlook' },
          ];
          const created = await asked({
            template: 'inbox',
            scope: { tools: ['apps'] },
          });
          assert.equal(created.statusCode, 201, created.body);
          assert.deepEqual(created.json().agent.scope.apps, ['gmail', 'outlook']);
          assert.deepEqual(created.json().agent.scope.tools, ['apps']);
          assert.equal(created.json().agent.scope.skills, 'all');
        } finally {
          await lean.close();
        }
      },
    );

    await t.test('an update changes only the fields it names', async () => {
      await clear();
      const agent = (
        await create({
          name: 'Parallel',
          role: 'Role',
          persona: 'Persona',
          voice: 'local:af_heart',
          model: { connectionId: randomUUID(), modelId: 'm', effort: 'low' },
        })
      ).json().agent;
      for (let round = 0; round < 8; round++) {
        const replies = await Promise.all([
          call('PATCH', `/api/crew/agents/${agent.id}`, { persona: `Persona ${round}` }),
          call('PATCH', `/api/crew/agents/${agent.id}`, { role: `Role ${round}` }),
          call('PATCH', `/api/crew/agents/${agent.id}`, { accent: round % 2 ? 'sky' : 'rose' }),
        ]);
        for (const reply of replies) assert.equal(reply.statusCode, 200);
        const row = (await list()).agents[0];
        assert.equal(row.persona, `Persona ${round}`);
        assert.equal(row.role, `Role ${round}`);
        assert.equal(row.accent, round % 2 ? 'sky' : 'rose');
        assert.equal(row.voice, 'local:af_heart');
        assert.equal(row.model.modelId, 'm');
      }
      const cleared = await call('PATCH', `/api/crew/agents/${agent.id}`, {
        voice: null,
        model: null,
      });
      assert.equal(cleared.statusCode, 200);
      assert.equal(cleared.json().agent.voice, null);
      assert.equal(cleared.json().agent.model, null);
      assert.equal(cleared.json().agent.name, 'Parallel');
    });

    await t.test('limits count characters, and the largest valid body is accepted', async () => {
      await clear();
      const emoji = (count: number) => '\u{1F600}'.repeat(count);
      const ids = (prefix: string) =>
        Array.from({ length: 100 }, (_, i) => `${prefix}${i}`.padEnd(80, 'x'));
      const largest = {
        name: emoji(40),
        role: emoji(120),
        persona: emoji(4000),
        scope: { apps: ids('a'), tools: 'all', skills: ids('s'), mcp: ids('m') },
      };
      assert.ok(Buffer.byteLength(JSON.stringify(largest)) > 32 * 1024);
      const accepted = await create(largest);
      assert.equal(accepted.statusCode, 201, accepted.body);
      assert.equal([...accepted.json().agent.persona].length, 4000);
      for (const [field, value] of [
        ['name', emoji(41)],
        ['role', emoji(121)],
        ['persona', emoji(4001)],
      ] as const) {
        const refused = await create({ ...largest, name: 'Other', [field]: value });
        assert.equal(refused.statusCode, 400, field);
      }
      assert.equal((await list()).agents.length, 1);
    });

    await t.test(
      'the scope summary names skills and mcp and says nothing only when all are empty',
      () => {
        assert.notEqual(
          summarizeScope({ apps: [], tools: [], skills: ['letters'], mcp: [] }),
          'nothing',
        );
        assert.match(
          summarizeScope({ apps: [], tools: [], skills: [], mcp: ['one', 'two'] }),
          /2 MCP/,
        );
        assert.equal(summarizeScope({ apps: [], tools: [], skills: [], mcp: [] }), 'nothing');
      },
    );

    await t.test('the crew page is a known app page and a known analytics route', () => {
      const id = randomUUID();
      assert.equal(appPagePath('/crew'), '/crew');
      assert.equal(appPagePath(`/crew/${id}`), `/crew/${id}`);
      assert.equal(appPagePath('/crew/a/b'), null);
      assert.equal(analyticsRoute('/crew'), '/crew');
      assert.equal(analyticsRoute(`/crew/${id}`), '/crew');
    });

    await turnBindingCases(t, db, call, headers);
  },
);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function turnBindingCases(
  t: TestContext,
  db: typeof import('../src/server/db.ts'),
  call: (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) => Promise<Reply>,
  headers: Record<string, string>,
) {
  const thread = await import('../src/server/thread.ts');
  const { transaction } = await import('../src/server/transaction.ts');
  const { createApprovals } = await import('../src/server/approvals.ts');
  const { createTrust } = await import('../src/server/trust.ts');
  const { validateInstructionRevision } = await import('../src/server/owner-instructions.ts');
  const { initializeCrew } = await import('../src/server/crew/schema.ts');
  const { unboundTurnError } = await import('../src/server/crew/bindings.ts');
  const { actingTrust } = await import('../src/server/crew/evidence.ts');
  const { pendingAnswerChoicesSql } = await import('../src/server/answer-choices.ts');
  const { appConfirmation } = await import('../src/ports/agent.ts');
  const { ownerId } = await import('../src/server/config.ts');
  const pool = db.pool;
  const { createTasks } = await import('../src/server/tasks.ts');
  await createTasks({ pool, ownerId }).initialize();
  await thread.initializeThreads();
  t.after(() => thread.stopThreadWorkers());

  let clock = Date.now() - 60 * 60_000;
  const tick = () => new Date((clock += 1000));
  const fresh = async () => {
    await thread.resetThread((await thread.activeThread()).id);
    return (await thread.activeThread()).id;
  };
  type Bound = { agent: string | null; place?: string; conversation: string; origin?: string };
  const bind = (turnId: string, bound: Bound) =>
    pool.query(
      `INSERT INTO crew_turns(turn_id,owner_id,agent_id,place,conversation_id,origin_conversation_id)
       VALUES($1,$2,$3,$4,$5,$6)`,
      [
        turnId,
        ownerId,
        bound.agent,
        bound.place ?? 'chat',
        bound.conversation,
        bound.origin ?? null,
      ],
    );
  const seedTurn = async (
    threadId: string,
    input: {
      session?: string;
      source?: string;
      status?: string;
      background?: boolean;
      waiting?: string;
      parent?: string;
      prompt?: string;
      created?: Date;
      bound?: Bound;
    } = {},
  ) => {
    const id = randomUUID();
    const created = input.created ?? tick();
    await pool.query(
      `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status,background,waiting_reason,parent_turn_id,channel,created_at,started_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'web',$11,CASE WHEN $7<>'queued' THEN $11::timestamptz END)`,
      [
        id,
        ownerId,
        threadId,
        input.session ?? null,
        input.source ?? 'user',
        input.prompt ?? 'Synthetic seeded turn',
        input.status ?? 'succeeded',
        input.background ?? false,
        input.waiting ?? null,
        input.parent ?? null,
        created,
      ],
    );
    if (input.bound) await bind(id, input.bound);
    return id;
  };
  const seedMessage = async (
    threadId: string,
    turnId: string | null,
    role: 'user' | 'assistant',
    text: string,
    replyTo?: string,
  ) => {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id,created_at,reply_to_message_id)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id, ownerId, role, text, threadId, turnId, tick(), replyTo ?? null],
    );
    if (role === 'user' && turnId)
      await pool.query('UPDATE turns SET message_id=$1 WHERE id=$2 AND message_id IS NULL', [
        id,
        turnId,
      ]);
    return id;
  };
  const exchange = async (
    threadId: string,
    text: string,
    input: Parameters<typeof seedTurn>[1] = {},
    reply?: string,
  ) => {
    const turnId = await seedTurn(threadId, input);
    const messageId = await seedMessage(threadId, turnId, 'user', text);
    const replyId = reply ? await seedMessage(threadId, turnId, 'assistant', reply) : undefined;
    return { turnId, messageId, replyId };
  };
  const seedApproval = async (threadId: string, turnId: string, title: string, card?: string) => {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO approvals(id,owner_id,thread_id,turn_id,action,args,status,confirmation_message_id,title)
       VALUES($1,$2,$3,$4,'GMAIL_SEND_EMAIL','{"recipient_email":"landlord@example.com"}','pending',$5,$6)`,
      [id, ownerId, threadId, turnId, card ?? null, title],
    );
    return id;
  };
  const bindingOf = async (turnId: string) =>
    (
      await pool.query(
        'SELECT agent_id,place,conversation_id,origin_conversation_id FROM crew_turns WHERE owner_id=$1 AND turn_id=$2',
        [ownerId, turnId],
      )
    ).rows[0] as
      | {
          agent_id: string | null;
          place: string;
          conversation_id: string;
          origin_conversation_id: string | null;
        }
      | undefined;
  const statusOf = async (turnId: string) =>
    (await pool.query('SELECT status,error FROM turns WHERE id=$1', [turnId])).rows[0] as {
      status: string;
      error: string | null;
    };
  const approvalStatus = async (id: string) =>
    (await pool.query('SELECT status FROM approvals WHERE id=$1', [id])).rows[0].status as string;
  const resumesOf = async (turnId: string) =>
    (
      await pool.query("SELECT id FROM turns WHERE parent_turn_id=$1 AND source='resume'", [turnId])
    ).rows.map((row) => row.id as string);
  const until = async <T>(read: () => Promise<T>, done: (value: T) => boolean, label: string) => {
    for (let attempt = 0; attempt < 800; attempt++) {
      const value = await read();
      if (done(value)) return value;
      await delay(25);
    }
    throw new Error(`Timed out waiting for ${label}.`);
  };
  const refusal = async (table: string, when = 'INSERT') => {
    await pool.query(`CREATE OR REPLACE FUNCTION crew_test_refuse() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Synthetic crew write failure'; END $$`);
    await pool.query(
      `CREATE TRIGGER crew_test_refuse BEFORE ${when} ON ${table} FOR EACH ROW EXECUTE FUNCTION crew_test_refuse()`,
    );
    return () => pool.query(`DROP TRIGGER crew_test_refuse ON ${table}`);
  };
  const activations = async () =>
    (
      await pool.query('SELECT activated_at FROM crew_activation WHERE owner_id=$1', [ownerId])
    ).rows.map((row) => (row.activated_at as Date).toISOString());

  await pool.query('DELETE FROM crew_agents WHERE owner_id=$1', [ownerId]);
  const agent = async (name: string) =>
    (
      await pool.query(
        "INSERT INTO crew_agents(owner_id,name,accent) VALUES($1,$2,'teal') RETURNING id",
        [ownerId, name],
      )
    ).rows[0].id as string;
  const session = async (agentId: string | null, kind: 'chat' | 'group' | 'task') => {
    const id = randomUUID();
    await pool.query(
      'INSERT INTO crew_sessions(session_id,owner_id,agent_id,kind) VALUES($1,$2,$3,$4)',
      [id, ownerId, agentId, kind],
    );
    return id;
  };
  let executed = 0;
  const approvals = await createApprovals(
    async () => {
      executed++;
      return {};
    },
    undefined,
    async (reply) =>
      /^yes\b/i.test(reply.trim()) ? true : /^no\b/i.test(reply.trim()) ? false : undefined,
    async () => 'Can I send the synthetic landlord reply?',
  );

  await t.test('the shared visibility rule reads unbound work as the main chat', () => {
    const main = randomUUID();
    const chat = randomUUID();
    assert.equal(visibleIn(undefined, main, main), true);
    assert.equal(visibleIn(undefined, main, chat), false);
    assert.equal(visibleIn({ conversationId: chat }, main, chat), true);
    assert.equal(visibleIn({ conversationId: chat }, main, main), false);
    assert.equal(visibleIn({ conversationId: chat, originConversationId: main }, main, main), true);
  });

  await t.test(
    'crew activates with the first agent row and binds older turns as legacy work',
    async () => {
      await pool.query('DELETE FROM crew_activation WHERE owner_id=$1', [ownerId]);
      const threadId = await fresh();
      const finished = await seedTurn(threadId);
      const queued = await seedTurn(threadId, { status: 'queued' });
      assert.equal(await initializeCrew(pool, ownerId), undefined);
      assert.deepEqual(await activations(), []);
      assert.equal(await bindingOf(queued), undefined);
      const restore = await refusal('crew_activation');
      try {
        const refused = await call('POST', '/api/crew/agents', { name: 'Activator' });
        assert.notEqual(refused.statusCode, 201);
      } finally {
        await restore();
      }
      assert.equal(
        (await pool.query('SELECT 1 FROM crew_agents WHERE owner_id=$1', [ownerId])).rowCount,
        0,
      );
      assert.equal(await bindingOf(queued), undefined);
      const created = await call('POST', '/api/crew/agents', { name: 'Activator' });
      assert.equal(created.statusCode, 201, created.body);
      const [activatedAt] = await activations();
      assert.ok(activatedAt);
      for (const id of [finished, queued])
        assert.deepEqual(await bindingOf(id), {
          agent_id: null,
          place: 'legacy',
          conversation_id: threadId,
          origin_conversation_id: null,
        });
      const bindings = async () =>
        (await pool.query('SELECT count(*)::int AS n FROM crew_turns')).rows[0].n as number;
      const count = await bindings();
      assert.deepEqual(await initializeCrew(pool, ownerId), {
        finished: 0,
        open: 0,
        cancelled: 0,
      });
      assert.deepEqual(await activations(), [activatedAt]);
      assert.equal(await bindings(), count);
      await pool.query('DELETE FROM crew_activation WHERE owner_id=$1', [ownerId]);
      const later = await seedTurn(threadId, { status: 'queued' });
      await initializeCrew(pool, ownerId);
      assert.equal((await activations()).length, 1);
      assert.equal((await bindingOf(later))?.place, 'legacy');
      await pool.query("DELETE FROM crew_agents WHERE owner_id=$1 AND name='Activator'", [ownerId]);
    },
  );

  const inbox = await agent('Inbox');
  const writer = await agent('Writer');
  const jobHunter = await agent('Job Hunter');
  const inboxChat = await session(inbox, 'chat');
  const writerChat = await session(writer, 'chat');
  const jobChat = await session(jobHunter, 'chat');
  const inboxBound: Bound = { agent: inbox, conversation: inboxChat };
  const writerBound: Bound = { agent: writer, conversation: writerChat };
  const jobBound: Bound = { agent: jobHunter, conversation: jobChat };
  const writerOptions = {
    sessionId: writerChat,
    conversationId: writerChat,
    binding: { agentId: writer, place: 'chat' as const, conversationId: writerChat },
  };
  const inboxOptions = {
    sessionId: inboxChat,
    conversationId: inboxChat,
    binding: { agentId: inbox, place: 'chat' as const, conversationId: inboxChat },
  };

  await t.test(
    'a start after activation binds unbound legacy work and cancels unbound agent work',
    async () => {
      const threadId = await fresh();
      const now = new Date();
      const finished = await seedTurn(threadId, { created: now });
      const main = await seedTurn(threadId, { status: 'queued', created: now });
      const listed = await seedTurn(threadId, {
        status: 'queued',
        session: writerChat,
        created: now,
      });
      const own = await seedTurn(threadId, {
        status: 'queued',
        source: 'event',
        background: true,
        created: now,
      });
      const listedApproval = await seedApproval(threadId, listed, 'Listed');
      const ownApproval = await seedApproval(threadId, own, 'Own');
      const logged: unknown[] = [];
      const info = console.info;
      console.info = (...items: unknown[]) => {
        logged.push(...items);
      };
      let counts;
      try {
        counts = await initializeCrew(pool, ownerId);
      } finally {
        console.info = info;
      }
      assert.deepEqual(counts, { finished: 1, open: 1, cancelled: 2 });
      for (const id of [finished, main]) assert.equal((await bindingOf(id))?.place, 'legacy');
      for (const id of [listed, own]) {
        assert.equal(await bindingOf(id), undefined);
        assert.equal((await statusOf(id)).status, 'cancelled');
      }
      assert.equal((await statusOf(main)).status, 'queued');
      assert.equal(await approvalStatus(listedApproval), 'expired');
      assert.equal(await approvalStatus(ownApproval), 'expired');
      assert.equal(logged.length, 1);
      assert.deepEqual(JSON.parse(String(logged[0])), {
        event: 'crew_unbound_turns',
        finished: 1,
        open: 1,
        cancelled: 2,
      });
      const finishedElsewhere = [
        await seedTurn(threadId, { session: writerChat, created: now }),
        await seedTurn(threadId, { source: 'event', background: true, created: now }),
      ];
      assert.deepEqual(await initializeCrew(pool, ownerId), {
        finished: 0,
        open: 0,
        cancelled: 0,
      });
      for (const id of [listed, own, ...finishedElsewhere])
        assert.equal(await bindingOf(id), undefined);
    },
  );

  await t.test('every new turn is bound in its own transaction', async () => {
    const threadId = await fresh();
    const submitted = await thread.submitUserMessage('Synthetic main chat request');
    assert.deepEqual(await bindingOf(submitted.turnId), {
      agent_id: null,
      place: 'chat',
      conversation_id: threadId,
      origin_conversation_id: null,
    });
    const places: Array<[Parameters<typeof thread.enqueueTurn>[1], string]> = [
      [{ source: 'event' }, 'event'],
      [{ source: 'task' }, 'task'],
      [{ source: 'schedule', sourceId: `schedule:${randomUUID()}:synthetic` }, 'schedule'],
    ];
    for (const [options, place] of places) {
      const id = await thread.enqueueTurn('Synthetic background work', options);
      assert.deepEqual(await bindingOf(id), {
        agent_id: null,
        place,
        conversation_id: threadId,
        origin_conversation_id: null,
      });
    }
    const explicit = await thread.enqueueTurn('Synthetic writer work', {
      source: 'event',
      binding: { agentId: writer, place: 'chat', conversationId: writerChat },
    });
    assert.deepEqual(await bindingOf(explicit), {
      agent_id: writer,
      place: 'chat',
      conversation_id: writerChat,
      origin_conversation_id: null,
    });
    const resumed = await thread.enqueueTurn('Synthetic continuation', {
      source: 'resume',
      sessionId: explicit,
      parentTurnId: explicit,
    });
    assert.equal((await bindingOf(resumed))?.agent_id, writer);
    assert.equal((await bindingOf(resumed))?.conversation_id, writerChat);
    const inSession = await thread.submitUserMessage('Synthetic writer chat message', [], {
      sessionId: writerChat,
    });
    assert.deepEqual(await bindingOf(inSession.turnId), {
      agent_id: writer,
      place: 'chat',
      conversation_id: writerChat,
      origin_conversation_id: null,
    });
    const restore = await refusal('crew_turns');
    try {
      await assert.rejects(thread.submitUserMessage('Synthetic refused message'));
      await assert.rejects(thread.enqueueTurn('Synthetic refused work', { source: 'event' }));
    } finally {
      await restore();
    }
    assert.equal(
      (
        await pool.query(
          "SELECT 1 FROM turns WHERE prompt IN ('Synthetic refused message','Synthetic refused work')",
        )
      ).rowCount,
      0,
    );
    assert.equal(
      (await pool.query("SELECT 1 FROM messages WHERE text='Synthetic refused message'")).rowCount,
      0,
    );
  });

  await t.test(
    'owner words are chosen by conversation and restrictions still reach every agent',
    async () => {
      const threadId = await fresh();
      const inputs: Array<Record<string, any>> = [];
      let answer: (input: Record<string, any>) => unknown = () => ({ run: false, terms: [] });
      const trust = actingTrust(
        createTrust({
          pool,
          ownerId,
          review: async (_instructions, input) => {
            inputs.push(input as Record<string, any>);
            return answer(input as Record<string, any>);
          },
        }),
      );
      type Said = { text: string; canAuthorize?: boolean; replyTo?: string; index: number };
      const said = (input: Record<string, any>, text: string): Said | undefined =>
        (input.userMessages as Said[])
          .map((message, index) => ({ ...message, index }))
          .find((message) => message.text === text);
      const inboxSession = { session: inboxChat, bound: inboxBound };
      await exchange(threadId, 'Inbox, keep replies to two lines.', inboxSession);
      const proposal = 'Shall I send the landlord reply now?';
      const drafted = await exchange(
        threadId,
        'Please draft the landlord reply.',
        inboxSession,
        proposal,
      );
      const yesTurn = await seedTurn(threadId, inboxSession);
      const yes = await seedMessage(threadId, yesTurn, 'user', 'yes, send it', drafted.replyId);
      await exchange(threadId, 'Never email my landlord.', {
        bound: { agent: null, conversation: threadId },
      });
      const writing = await exchange(threadId, 'Draft my cover letter.', {
        session: writerChat,
        bound: writerBound,
        status: 'running',
      });
      const writerTurn = { threadId, turnId: writing.turnId };
      await trust.check(writerTurn, 'GMAIL_SEND_EMAIL', {
        recipient_email: 'landlord@example.com',
      });
      const writerInput = inputs.at(-1)!;
      assert.equal(said(writerInput, 'yes, send it')?.canAuthorize, false);
      assert.equal(said(writerInput, 'yes, send it')?.replyTo, undefined);
      assert.ok(!JSON.stringify(writerInput).includes(proposal));
      assert.equal(said(writerInput, 'Never email my landlord.')?.canAuthorize, false);
      assert.ok(said(writerInput, 'Draft my cover letter.'));
      assert.notEqual(said(writerInput, 'Draft my cover letter.')?.canAuthorize, false);
      answer = (input) => ({
        run: true,
        source: `message:${said(input, 'yes, send it')!.index}`,
        terms: [],
      });
      const scheduled = await trust.check(
        writerTurn,
        'NOD_schedule_create',
        { prompt: 'Send the landlord reply every Monday.' },
        undefined,
        {
          before: null,
          changes: { prompt: 'Send the landlord reply every Monday.' },
          after: { prompt: 'Send the landlord reply every Monday.' },
        },
      );
      assert.equal(scheduled.confirm, true);
      assert.ok(
        !scheduled.instructionChange?.evidence.messages.some((message) => message.id === yes),
      );
      answer = () => ({ run: false, terms: [] });
      for (let index = 0; index < 15; index++)
        await exchange(
          threadId,
          `Job search note ${index}.`,
          { session: jobChat, bound: jobBound },
          `Noted ${index}.`,
        );
      await exchange(threadId, 'Never pay rent from the joint account.', {
        bound: { agent: null, conversation: threadId },
      });
      const now = await exchange(threadId, 'Send the two-line reply now.', {
        ...inboxSession,
        status: 'running',
      });
      await trust.check({ threadId, turnId: now.turnId }, 'GMAIL_SEND_EMAIL', {
        recipient_email: 'landlord@example.com',
      });
      const inboxInput = inputs.at(-1)!;
      assert.ok(said(inboxInput, 'Inbox, keep replies to two lines.'));
      assert.notEqual(said(inboxInput, 'Inbox, keep replies to two lines.')?.canAuthorize, false);
      assert.equal(said(inboxInput, 'Never pay rent from the joint account.')?.canAuthorize, false);
      assert.notEqual(said(inboxInput, 'Send the two-line reply now.')?.canAuthorize, false);
      assert.ok((inboxInput.userMessages as unknown[]).length <= 31);
      const revision = scheduled.chatRevision!;
      assert.ok(revision);
      await exchange(threadId, 'Inbox, also copy my partner.', inboxSession);
      await assert.rejects(
        validateInstructionRevision(pool, ownerId, { chat: { threadId, id: revision } }),
        /The owner changed this request/,
      );
    },
  );

  await t.test('a yes approves only the card of the conversation it was sent from', async () => {
    const threadId = await fresh();
    const pending = await exchange(threadId, 'Reply to the landlord.', {
      session: inboxChat,
      bound: inboxBound,
      status: 'waiting',
      waiting: 'approval',
    });
    const card = await seedMessage(
      threadId,
      pending.turnId,
      'assistant',
      'Can I send the landlord reply?',
    );
    const approval = await seedApproval(threadId, pending.turnId, 'Send reply', card);
    await thread.submitUserMessage('yes', [], writerOptions, approvals.chat);
    await thread.submitUserMessage(
      'yes',
      [],
      { ...writerOptions, replyToMessageId: card },
      approvals.chat,
    );
    await assert.rejects(
      thread.submitUserMessage(
        'Yes',
        [],
        {
          ...writerOptions,
          replyToMessageId: card,
          approvalAnswer: { approvalId: approval, approved: true },
        },
        approvals.chat,
      ),
      (error: { statusCode?: number }) => error.statusCode === 409,
    );
    assert.equal(await approvalStatus(approval), 'pending');
    assert.deepEqual(await resumesOf(pending.turnId), []);
    assert.equal((await statusOf(pending.turnId)).status, 'waiting');
    await thread.submitUserMessage('yes', [], inboxOptions, approvals.chat);
    assert.equal(await approvalStatus(approval), 'confirmed');
    const [resume] = await resumesOf(pending.turnId);
    assert.ok(resume);
    assert.equal((await bindingOf(resume))?.agent_id, inbox);
    const legacy = await exchange(threadId, 'Email the plumber.', {
      status: 'waiting',
      waiting: 'approval',
    });
    const legacyCard = await seedMessage(
      threadId,
      legacy.turnId,
      'assistant',
      'Can I email the plumber?',
    );
    const legacyApproval = await seedApproval(threadId, legacy.turnId, 'Email', legacyCard);
    await thread.submitUserMessage('yes', [], {}, approvals.chat);
    assert.equal(await approvalStatus(legacyApproval), 'confirmed');
    assert.equal((await resumesOf(legacy.turnId)).length, 1);
  });

  await t.test('an unquoted yes never reaches past a newer message of another chat', async () => {
    const threadId = await fresh();
    const pending = await exchange(threadId, 'Reply to the landlord.', {
      session: inboxChat,
      bound: inboxBound,
      status: 'waiting',
      waiting: 'approval',
    });
    const card = await seedMessage(
      threadId,
      pending.turnId,
      'assistant',
      'Can I send the landlord reply?',
    );
    const approval = await seedApproval(threadId, pending.turnId, 'Send reply', card);
    await exchange(
      threadId,
      'Draft my cover letter.',
      { session: writerChat, bound: writerBound },
      'Here is a first draft.',
    );
    await thread.submitUserMessage('yes', [], writerOptions, approvals.chat);
    assert.equal(await approvalStatus(approval), 'pending');
    await thread.submitUserMessage('yes', [], inboxOptions, approvals.chat);
    assert.equal(await approvalStatus(approval), 'confirmed');
  });

  await t.test(
    'a message with only a crew record speaks in that record’s conversation',
    async () => {
      const threadId = await fresh();
      const pending = await exchange(threadId, 'Reply to the landlord.', {
        session: inboxChat,
        bound: inboxBound,
        status: 'waiting',
        waiting: 'approval',
      });
      const card = await seedMessage(threadId, pending.turnId, 'assistant', 'Can I send it?');
      const approval = await seedApproval(threadId, pending.turnId, 'Send reply', card);
      const asking = await seedTurn(threadId, {
        session: writerChat,
        status: 'waiting',
        waiting: 'question',
        created: (await pool.query('SELECT clock_timestamp() AS at')).rows[0].at,
        bound: writerBound,
      });
      const question = await seedMessage(threadId, asking, 'assistant', 'Which tone?');
      const bindingOnly = { sessionId: writerChat, binding: writerOptions.binding };
      const answered = await thread.submitUserMessage(
        'Warm and short.',
        [],
        { ...bindingOnly, replyToMessageId: question },
        approvals.chat,
      );
      assert.equal(
        (await pool.query('SELECT parent_turn_id FROM turns WHERE id=$1', [answered.turnId]))
          .rows[0].parent_turn_id,
        asking,
      );
      await thread.submitUserMessage('yes', [], bindingOnly, approvals.chat);
      assert.equal(await approvalStatus(approval), 'pending');
    },
  );

  await t.test('a message that names two conversations is refused', async () => {
    const threadId = await fresh();
    await assert.rejects(
      thread.submitUserMessage('Synthetic split message', [], {
        ...writerOptions,
        conversationId: inboxChat,
      }),
      (error: { statusCode?: number }) => error.statusCode === 400,
    );
    assert.equal(
      (
        await pool.query(
          "SELECT 1 FROM turns WHERE thread_id=$1 AND prompt='Synthetic split message'",
          [threadId],
        )
      ).rowCount,
      0,
    );
  });

  await t.test('two agents never share one background approval card', async () => {
    const threadId = await fresh();
    const background = (bound: Bound) =>
      seedTurn(threadId, {
        source: 'event',
        background: true,
        status: 'running',
        bound: { ...bound, place: 'event' },
      });
    const args = { recipient_email: 'landlord@example.com', body: 'Synthetic reply' };
    const asked = async (turnId: string) =>
      (await approvals.request({ threadId, turnId }, 'GMAIL_SEND_EMAIL', args)) as Record<
        symbol,
        string
      >;
    const cards = async (turnIds: string[]) =>
      (
        await pool.query(
          'SELECT id,turn_id,confirmation_message_id FROM approvals WHERE turn_id=ANY($1::uuid[]) ORDER BY created_at',
          [turnIds],
        )
      ).rows as Array<{ id: string; turn_id: string; confirmation_message_id: string }>;
    const first = await background(inboxBound);
    const second = await background(writerBound);
    assert.ok((await asked(first))[appConfirmation]);
    assert.ok((await asked(second))[appConfirmation]);
    const separate = await cards([first, second]);
    assert.equal(separate.length, 2);
    const inboxCard = separate.find((card) => card.turn_id === first)!;
    await thread.submitUserMessage(
      'Yes',
      [],
      {
        replyToMessageId: inboxCard.confirmation_message_id,
        approvalAnswer: { approvalId: inboxCard.id, approved: true },
        conversationId: inboxChat,
      },
      approvals.chat,
    );
    assert.equal((await resumesOf(first)).length, 1);
    assert.deepEqual(await resumesOf(second), []);
    assert.equal(
      await approvalStatus(separate.find((card) => card.turn_id === second)!.id),
      'pending',
    );
    const shared = [
      await background({ agent: null, conversation: threadId }),
      await background({ agent: null, conversation: threadId }),
    ];
    assert.equal(
      (await asked(shared[0]))[appConfirmation],
      (await asked(shared[1]))[appConfirmation],
    );
    assert.equal((await cards(shared)).length, 1);
  });

  await t.test('a new group message leaves another member’s open question open', async () => {
    const threadId = await fresh();
    const group = await session(null, 'group');
    const waiting = (bound: Bound, sessionId: string) =>
      seedTurn(threadId, {
        session: sessionId,
        status: 'waiting',
        waiting: 'approval',
        bound,
      });
    const writerTurn = await waiting(
      { ...writerBound, place: 'group', conversation: group },
      group,
    );
    const jobTurn = await waiting({ ...jobBound, place: 'group', conversation: group }, group);
    const writerApproval = await seedApproval(threadId, writerTurn, 'Writer');
    const jobApproval = await seedApproval(threadId, jobTurn, 'Job Hunter');
    await thread.submitUserMessage(
      '@Job Hunter check the second paragraph',
      [],
      {
        sessionId: group,
        conversationId: group,
        binding: { agentId: jobHunter, place: 'group', conversationId: group },
      },
      approvals.chat,
    );
    assert.equal((await statusOf(writerTurn)).status, 'waiting');
    assert.equal(await approvalStatus(writerApproval), 'pending');
    assert.equal((await statusOf(jobTurn)).status, 'cancelled');
    assert.equal(await approvalStatus(jobApproval), 'expired');
    const chatTurn = await waiting(writerBound, writerChat);
    const chatApproval = await seedApproval(threadId, chatTurn, 'Writer chat');
    await thread.submitUserMessage('Use a warmer tone.', [], writerOptions, approvals.chat);
    assert.equal((await statusOf(chatTurn)).status, 'cancelled');
    assert.equal(await approvalStatus(chatApproval), 'expired');
    const mainTurn = await waiting({ agent: null, conversation: threadId }, threadId);
    const mainApproval = await seedApproval(threadId, mainTurn, 'Main');
    await thread.submitUserMessage('Something else first.', [], {}, approvals.chat);
    assert.equal((await statusOf(mainTurn)).status, 'cancelled');
    assert.equal(await approvalStatus(mainApproval), 'expired');
  });

  await t.test('a reply continues only work of the conversation it was sent from', async () => {
    const threadId = await fresh();
    const [questionLane, choiceLane, taskLane] = [randomUUID(), randomUUID(), randomUUID()];
    const asking = await seedTurn(threadId, {
      session: questionLane,
      status: 'waiting',
      waiting: 'question',
      bound: inboxBound,
    });
    const question = await seedMessage(threadId, asking, 'assistant', 'Which landlord address?');
    const routedOf = async (turnId: string) =>
      (await pool.query('SELECT session_id,parent_turn_id FROM turns WHERE id=$1', [turnId]))
        .rows[0] as { session_id: string; parent_turn_id: string | null };
    const fromWriter = await thread.submitUserMessage('The one on Elm Street.', [], {
      ...writerOptions,
      replyToMessageId: question,
    });
    assert.deepEqual(await routedOf(fromWriter.turnId), {
      session_id: writerChat,
      parent_turn_id: null,
    });
    assert.equal((await bindingOf(fromWriter.turnId))?.agent_id, writer);
    assert.equal((await statusOf(asking)).status, 'waiting');
    const choosing = await seedTurn(threadId, {
      session: choiceLane,
      status: 'waiting',
      waiting: 'question',
      bound: inboxBound,
    });
    const choice = await seedMessage(threadId, choosing, 'assistant', 'Which day?');
    await pool.query('UPDATE messages SET answer_choices=$1 WHERE id=$2', [
      JSON.stringify({ options: [{ id: randomUUID(), label: 'Monday' }], multiple: false }),
      choice,
    ]);
    await assert.rejects(
      thread.submitUserMessage('Tuesday instead.', [], {
        ...writerOptions,
        replyToMessageId: choice,
        questionAnswer: { custom: true },
      }),
      (error: { code?: string }) => error.code === 'question_unavailable',
    );
    const taskTurn = await seedTurn(threadId, {
      session: taskLane,
      status: 'succeeded',
      bound: inboxBound,
    });
    const taskMessage = await seedMessage(threadId, taskTurn, 'assistant', 'Task progress.');
    let recorded = 0;
    const taskReply = async () => ({
      id: taskTurn,
      session_id: taskLane,
      background: true,
      record: async () => {
        recorded++;
      },
    });
    const ordinary = await thread.submitUserMessage(
      'Add the deposit too.',
      [],
      { ...writerOptions, replyToMessageId: taskMessage },
      undefined,
      taskReply,
    );
    assert.deepEqual(await routedOf(ordinary.turnId), {
      session_id: writerChat,
      parent_turn_id: null,
    });
    assert.equal(recorded, 0);
    const own = await thread.submitUserMessage(
      'Add the deposit too.',
      [],
      { ...inboxOptions, replyToMessageId: taskMessage },
      undefined,
      taskReply,
    );
    assert.deepEqual(await routedOf(own.turnId), {
      session_id: taskLane,
      parent_turn_id: taskTurn,
    });
    assert.equal(recorded, 1);
    const answered = await thread.submitUserMessage('The one on Elm Street.', [], {
      ...inboxOptions,
      replyToMessageId: question,
    });
    assert.deepEqual(await routedOf(answered.turnId), {
      session_id: questionLane,
      parent_turn_id: asking,
    });
  });

  await t.test('the acting turn, not its request messages, decides whose words count', async () => {
    const threadId = await fresh();
    const inputs: Array<Record<string, any>> = [];
    const request = 'Send the landlord reply every Monday.';
    const trust = actingTrust(
      createTrust({
        pool,
        ownerId,
        review: async (_instructions, input) => {
          inputs.push(input as Record<string, any>);
          const said = (input as { userMessages: Array<{ text: string }> }).userMessages;
          return {
            run: true,
            source: `message:${said.findIndex((message) => message.text === request)}`,
            terms: [],
          };
        },
      }),
    );
    const asked = await exchange(threadId, request, { session: inboxChat, bound: inboxBound });
    const resumed = await thread.enqueueTurn('Synthetic writer resume', {
      source: 'resume',
      sessionId: writerChat,
      parentTurnId: asked.turnId,
    });
    assert.equal((await bindingOf(resumed))?.agent_id, writer);
    await pool.query("UPDATE turns SET status='running',started_at=now() WHERE id=$1", [resumed]);
    const checked = await trust.check(
      { threadId, turnId: resumed },
      'NOD_schedule_create',
      { prompt: request },
      undefined,
      { before: null, changes: { prompt: request }, after: { prompt: request } },
    );
    const entry = (
      inputs.at(-1)!.userMessages as Array<{ text: string; canAuthorize?: boolean }>
    ).find((message) => message.text === request);
    assert.equal(entry?.canAuthorize, false);
    assert.equal(checked.confirm, true);
    assert.ok(
      !checked.instructionChange?.evidence.messages.some(
        (message) => message.id === asked.messageId,
      ),
    );
  });

  await t.test('ineligible messages from other chats never push a restriction out', async () => {
    const threadId = await fresh();
    const inputs: Array<Record<string, any>> = [];
    const trust = actingTrust(
      createTrust({
        pool,
        ownerId,
        review: async (_instructions, input) => {
          inputs.push(input as Record<string, any>);
          return { run: false, terms: [] };
        },
      }),
    );
    await exchange(threadId, 'Never email my landlord.', {
      bound: { agent: null, conversation: threadId },
    });
    for (let index = 0; index < 12; index++) {
      const withdrawn = await exchange(threadId, `Withdrawn job note ${index}.`, {
        session: jobChat,
        bound: jobBound,
      });
      await pool.query('UPDATE turns SET withdrawn=true WHERE id=$1', [withdrawn.turnId]);
    }
    const writing = await exchange(threadId, 'Draft my cover letter.', {
      session: writerChat,
      bound: writerBound,
      status: 'running',
    });
    await trust.check({ threadId, turnId: writing.turnId }, 'GMAIL_SEND_EMAIL', {
      recipient_email: 'landlord@example.com',
    });
    const restriction = (
      inputs.at(-1)!.userMessages as Array<{ text: string; canAuthorize?: boolean }>
    ).find((message) => message.text === 'Never email my landlord.');
    assert.ok(restriction);
    assert.equal(restriction.canAuthorize, false);
  });

  await t.test('cancelling listed turns withdraws only those turns', async () => {
    const threadId = await fresh();
    const lane = randomUUID();
    const parent = await exchange(threadId, 'Synthetic earlier request.', {
      session: lane,
      bound: writerBound,
    });
    const child = await seedTurn(threadId, {
      session: lane,
      source: 'resume',
      status: 'queued',
      parent: parent.turnId,
      bound: writerBound,
    });
    await transaction((client) => thread.cancelTurns(client, threadId, { turnIds: [child] }), pool);
    assert.equal((await statusOf(child)).status, 'cancelled');
    const withdrawn = async (id: string) =>
      (await pool.query('SELECT withdrawn FROM turns WHERE id=$1', [id])).rows[0].withdrawn;
    assert.equal(await withdrawn(parent.turnId), false);
    assert.equal(await withdrawn(child), false);
  });

  await t.test('in a group a message continues only its addressed member’s question', async () => {
    const threadId = await fresh();
    const waitingIn = async () => {
      const group = await session(null, 'group');
      const asking = await seedTurn(threadId, {
        session: group,
        status: 'waiting',
        waiting: 'question',
        bound: { agent: writer, place: 'group', conversation: group },
      });
      const question = await seedMessage(threadId, asking, 'assistant', 'Which tone?');
      return { group, asking, question };
    };
    const addressed = (agentId: string, group: string) => ({
      sessionId: group,
      conversationId: group,
      binding: { agentId, place: 'group' as const, conversationId: group },
    });
    const parentOf = async (turnId: string) =>
      (await pool.query('SELECT parent_turn_id FROM turns WHERE id=$1', [turnId])).rows[0]
        .parent_turn_id as string | null;
    const explicit = await waitingIn();
    const replied = await thread.submitUserMessage('@Job Hunter find two postings.', [], {
      ...addressed(jobHunter, explicit.group),
      replyToMessageId: explicit.question,
    });
    assert.equal(await parentOf(replied.turnId), null);
    assert.equal((await bindingOf(replied.turnId))?.agent_id, jobHunter);
    const implicit = await waitingIn();
    const sent = await thread.submitUserMessage(
      '@Job Hunter and one more.',
      [],
      addressed(jobHunter, implicit.group),
    );
    assert.equal(await parentOf(sent.turnId), null);
    assert.equal((await bindingOf(sent.turnId))?.agent_id, jobHunter);
    const own = await waitingIn();
    const answered = await thread.submitUserMessage('@Writer warm and short.', [], {
      ...addressed(writer, own.group),
      replyToMessageId: own.question,
    });
    assert.equal(await parentOf(answered.turnId), own.asking);
    assert.equal((await bindingOf(answered.turnId))?.agent_id, writer);
  });

  await t.test('in a group another member’s newer turn leaves a question answerable', async () => {
    const threadId = await fresh();
    const group = await session(null, 'group');
    const dbNow = async () =>
      (await pool.query('SELECT clock_timestamp() AS at')).rows[0].at as Date;
    const member = (agentId: string) => ({
      sessionId: group,
      conversationId: group,
      binding: { agentId, place: 'group' as const, conversationId: group },
    });
    const asks = async (agentId: string, text: string) => {
      const turnId = await seedTurn(threadId, {
        session: group,
        status: 'waiting',
        waiting: 'question',
        created: await dbNow(),
        bound: { agent: agentId, place: 'group', conversation: group },
      });
      return { turnId, messageId: await seedMessage(threadId, turnId, 'assistant', text) };
    };
    const parentOf = async (turnId: string) =>
      (await pool.query('SELECT parent_turn_id FROM turns WHERE id=$1', [turnId])).rows[0]
        .parent_turn_id as string | null;
    const question = await asks(writer, 'Which tone?');
    await thread.submitUserMessage('@Job Hunter find two postings.', [], member(jobHunter));
    const answered = await thread.submitUserMessage('@Writer warm and short.', [], {
      ...member(writer),
      replyToMessageId: question.messageId,
    });
    assert.equal(await parentOf(answered.turnId), question.turnId);
    const choice = await asks(writer, 'Which day?');
    await pool.query('UPDATE messages SET answer_choices=$1 WHERE id=$2', [
      JSON.stringify({ options: [{ id: randomUUID(), label: 'Monday' }], multiple: false }),
      choice.messageId,
    ]);
    await thread.submitUserMessage('@Job Hunter and one more.', [], member(jobHunter));
    assert.equal(
      (
        await pool.query(
          `SELECT (${pendingAnswerChoicesSql}) AS pending FROM messages m WHERE m.id=$1`,
          [choice.messageId],
        )
      ).rows[0].pending,
      true,
    );
    const chosen = await thread.submitUserMessage('Tuesday instead.', [], {
      ...member(writer),
      replyToMessageId: choice.messageId,
      questionAnswer: { custom: true },
    });
    assert.equal(await parentOf(chosen.turnId), choice.turnId);
    const older = await asks(writer, 'Formal or casual?');
    await asks(jobHunter, 'Which city?');
    const implicit = await thread.submitUserMessage('@Writer casual.', [], member(writer));
    assert.equal(await parentOf(implicit.turnId), older.turnId);
  });

  await t.test('in a group only the acting member’s words can authorize it', async () => {
    const threadId = await fresh();
    const group = await session(null, 'group');
    const inputs: Array<Record<string, any>> = [];
    const trust = actingTrust(
      createTrust({
        pool,
        ownerId,
        review: async (_instructions, input) => {
          inputs.push(input as Record<string, any>);
          return { run: false, terms: [] };
        },
      }),
    );
    const groupBound = (agentId: string) => ({
      session: group,
      bound: { agent: agentId, place: 'group', conversation: group },
    });
    const proposal = await exchange(
      threadId,
      '@Inbox draft the landlord reply.',
      groupBound(inbox),
      'Shall I send the landlord reply now?',
    );
    const yesTurn = await seedTurn(threadId, groupBound(inbox));
    await seedMessage(threadId, yesTurn, 'user', 'yes, send it', proposal.replyId);
    const writing = await exchange(threadId, '@Writer polish the intro.', {
      ...groupBound(writer),
      status: 'running',
    });
    await trust.check({ threadId, turnId: writing.turnId }, 'GMAIL_SEND_EMAIL', {
      recipient_email: 'landlord@example.com',
    });
    const said = inputs.at(-1)!.userMessages as Array<{
      text: string;
      canAuthorize?: boolean;
      replyTo?: string;
    }>;
    const yes = said.find((message) => message.text === 'yes, send it');
    assert.equal(yes?.canAuthorize, false);
    assert.equal(yes?.replyTo, undefined);
    const own = said.find((message) => message.text === '@Writer polish the intro.');
    assert.ok(own);
    assert.notEqual(own.canAuthorize, false);
  });

  await t.test('a task started from a group counts only its own member’s group words', async () => {
    const threadId = await fresh();
    const group = await session(null, 'group');
    const inputs: Array<Record<string, any>> = [];
    const trust = actingTrust(
      createTrust({
        pool,
        ownerId,
        review: async (_instructions, input) => {
          inputs.push(input as Record<string, any>);
          return { run: false, terms: [] };
        },
      }),
    );
    const inGroup = (agentId: string) => ({
      session: group,
      bound: { agent: agentId, place: 'group', conversation: group },
    });
    const proposal = await exchange(
      threadId,
      '@Inbox draft the landlord reply.',
      inGroup(inbox),
      'Shall I send the landlord reply now?',
    );
    const yesTurn = await seedTurn(threadId, inGroup(inbox));
    await seedMessage(threadId, yesTurn, 'user', 'yes, send it', proposal.replyId);
    const asked = await exchange(threadId, '@Writer draft the letter as a task.', inGroup(writer));
    const taskOf = (parent: string) =>
      seedTurn(threadId, {
        session: randomUUID(),
        source: 'task',
        background: true,
        status: 'running',
        parent,
        bound: { agent: writer, place: 'task', conversation: writerChat, origin: group },
      });
    type Said = { text: string; canAuthorize?: boolean; replyTo?: string };
    const check = async (turnId: string) => {
      await trust.check({ threadId, turnId }, 'GMAIL_SEND_EMAIL', {
        recipient_email: 'landlord@example.com',
      });
      const said = inputs.at(-1)!.userMessages as Said[];
      return (text: string) => said.find((message) => message.text === text);
    };
    const own = await check(await taskOf(asked.turnId));
    assert.equal(own('yes, send it')?.canAuthorize, false);
    assert.equal(own('yes, send it')?.replyTo, undefined);
    assert.ok(own('@Writer draft the letter as a task.'));
    assert.notEqual(own('@Writer draft the letter as a task.')?.canAuthorize, false);
    const borrowed = await check(await taskOf(yesTurn));
    assert.equal(borrowed('yes, send it')?.canAuthorize, false);
    assert.equal(borrowed('@Writer draft the letter as a task.')?.canAuthorize, false);
  });

  await t.test(
    'after activation a turn with no crew record has no words that authorize',
    async () => {
      const threadId = await fresh();
      const inputs: Array<Record<string, any>> = [];
      const trust = actingTrust(
        createTrust({
          pool,
          ownerId,
          review: async (_instructions, input) => {
            inputs.push(input as Record<string, any>);
            return { run: false, terms: [] };
          },
        }),
      );
      await exchange(threadId, 'Send the landlord reply.', {
        bound: { agent: null, conversation: threadId },
      });
      const orphan = await exchange(threadId, 'Synthetic unbound request.', {
        session: randomUUID(),
        status: 'running',
      });
      await trust.check({ threadId, turnId: orphan.turnId }, 'GMAIL_SEND_EMAIL', {
        recipient_email: 'landlord@example.com',
      });
      const said = inputs.at(-1)!.userMessages as Array<{ text: string; canAuthorize?: boolean }>;
      assert.ok(said.length > 0);
      assert.ok(said.every((message) => message.canAuthorize === false));
    },
  );

  await t.test('the quiesce script stops agent work in one transaction', async () => {
    const threadId = await fresh();
    const quiesce = await readFile('deployment/self-host/crew-quiesce.sql', 'utf8');
    const run = async () => {
      const client = await pool.connect();
      try {
        await client.query(quiesce);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    };
    const queued = (bound: Bound) =>
      seedTurn(threadId, { session: bound.conversation, status: 'queued', bound });
    const agentTurn = await queued(writerBound);
    const groupTurn = await queued({ agent: null, place: 'group', conversation: randomUUID() });
    const primaryTurn = await queued({ agent: null, conversation: threadId });
    const agentApproval = await seedApproval(threadId, agentTurn, 'Agent');
    const primaryApproval = await seedApproval(threadId, primaryTurn, 'Primary');
    const restore = await refusal('turns', 'UPDATE');
    try {
      await assert.rejects(run());
    } finally {
      await restore();
    }
    assert.equal(await approvalStatus(agentApproval), 'pending');
    assert.equal((await statusOf(agentTurn)).status, 'queued');
    await run();
    assert.equal((await statusOf(agentTurn)).status, 'cancelled');
    assert.equal((await statusOf(groupTurn)).status, 'cancelled');
    assert.equal(await approvalStatus(agentApproval), 'expired');
    assert.equal((await statusOf(primaryTurn)).status, 'queued');
    assert.equal(await approvalStatus(primaryApproval), 'pending');
  });

  const arrivals = new Map<string, ReturnType<typeof deferred<RuntimeContext>>>();
  const arrival = (prompt: string) => {
    let entry = arrivals.get(prompt);
    if (!entry) {
      entry = deferred<RuntimeContext>();
      arrivals.set(prompt, entry);
    }
    return entry;
  };
  const holds = new Map<string, Promise<void>>();
  const hold = (prompt: string) => {
    const gate = deferred<void>();
    holds.set(prompt, gate.promise);
    return () => gate.resolve();
  };
  const afterHold = new Map<string, (context: RuntimeContext) => Promise<void>>();
  const refused = async (): Promise<never> => {
    throw new Error('No service is reachable in this fixture.');
  };
  const touched: Array<[string, string]> = [];
  const reached = (turnId: string) =>
    touched.filter(([, id]) => id === turnId).map(([kind]) => kind);
  await thread.startThreadWorkers({
    runTurn: async (context) => {
      arrival(context.prompt).resolve(context);
      const gate = holds.get(context.prompt);
      if (gate)
        await Promise.race([
          gate,
          new Promise((resolve) =>
            context.signal.addEventListener('abort', resolve, { once: true }),
          ),
        ]);
      await afterHold.get(context.prompt)?.(context);
      return { status: 'succeeded', message: 'Synthetic reply.' };
    },
    speech: { synthesize: refused },
    requestCredential: refused,
    integration: refused,
    browserStep: refused,
    manage: refused,
    executeConfirmation: approvals.executeConfirmed,
    observeTurn: (turnId, operation) => {
      touched.push(['observer', turnId]);
      return operation();
    },
    workModel: async (turnId) => {
      touched.push(['model', turnId]);
      return undefined;
    },
    activityLine: async (turnId) => {
      touched.push(['activity', turnId]);
      return 'Synthetic activity.';
    },
    present: async (_threadId, _input, _signal, turnId) => {
      touched.push(['present', String(turnId)]);
      return '';
    },
  });
  const ran = async (prompt: string, turnId: string) => {
    const context = await arrival(prompt).promise;
    await until(
      () => statusOf(turnId),
      (row) => row.status !== 'running' && row.status !== 'queued',
      prompt,
    );
    return context;
  };

  await t.test(
    'an unbound foreground turn reaches no observer, model or activity line',
    async () => {
      const threadId = await fresh();
      const turnId = await seedTurn(threadId, {
        status: 'queued',
        prompt: 'Synthetic unbound foreground request',
        created: new Date(),
      });
      await seedMessage(threadId, turnId, 'user', 'Synthetic unbound foreground request');
      await transaction((client) => thread.wakeThreadAt(client, new Date()), pool);
      const stopped = await until(
        () => statusOf(turnId),
        (row) => row.status !== 'queued' && row.status !== 'running',
        'the unbound foreground turn',
      );
      assert.equal(stopped.status, 'failed');
      assert.equal(stopped.error, unboundTurnError);
      assert.deepEqual(reached(turnId), []);
      assert.equal(arrivals.has('Synthetic unbound foreground request'), false);
      const shown = (
        await pool.query("SELECT text FROM messages WHERE turn_id=$1 AND role='assistant'", [
          turnId,
        ])
      ).rows.map((row) => row.text);
      assert.deepEqual(shown, [unboundTurnError]);
    },
  );

  await t.test('an unbound turn runs no confirmed action and reaches no service', async () => {
    const threadId = await fresh();
    const asking = await seedTurn(threadId, {
      status: 'waiting',
      waiting: 'approval',
      bound: { agent: null, conversation: threadId },
    });
    const card = await seedMessage(threadId, asking, 'assistant', 'Can I send it?');
    const approval = await seedApproval(threadId, asking, 'Send', card);
    const execution = await seedTurn(threadId, {
      source: 'resume',
      status: 'queued',
      parent: asking,
      prompt: 'Synthetic unbound execution',
      created: new Date(),
    });
    await pool.query("UPDATE approvals SET status='confirmed',execution_turn_id=$2 WHERE id=$1", [
      approval,
      execution,
    ]);
    const before = executed;
    await transaction((client) => thread.wakeThreadAt(client, new Date()), pool);
    const stopped = await until(
      () => statusOf(execution),
      (row) => row.status !== 'queued' && row.status !== 'running',
      'the unbound execution turn',
    );
    assert.equal(stopped.status, 'failed');
    assert.equal(stopped.error, unboundTurnError);
    assert.equal(executed, before);
    assert.equal(await approvalStatus(approval), 'confirmed');
    assert.equal(arrivals.has('Synthetic unbound execution'), false);
    assert.deepEqual(reached(execution), []);
  });

  await t.test(
    'a turn reads only its conversation’s history and approvals, within the chat boundary',
    async () => {
      const threadId = await fresh();
      await exchange(threadId, 'Main chat note.', {
        bound: { agent: null, conversation: threadId },
      });
      await exchange(
        threadId,
        'Inbox only.',
        { session: inboxChat, bound: inboxBound },
        'Inbox reply.',
      );
      const writerSession = { session: writerChat, bound: writerBound };
      await exchange(threadId, 'Writer before restart.', writerSession, 'Writer old reply.');
      const taskSession = randomUUID();
      await exchange(
        threadId,
        'Task brief.',
        {
          session: taskSession,
          source: 'task',
          background: true,
          bound: { agent: null, place: 'task', conversation: threadId },
        },
        'Task step one.',
      );
      await pool.query('UPDATE threads SET chat_restarted_at=$1 WHERE id=$2', [tick(), threadId]);
      await exchange(threadId, 'Writer after restart.', writerSession, 'Writer new reply.');
      await exchange(
        threadId,
        'Inbox after restart.',
        { session: inboxChat, bound: inboxBound },
        'Inbox reply after restart.',
      );
      await exchange(
        threadId,
        'Main chat after restart.',
        { bound: { agent: null, conversation: threadId } },
        'Main reply after restart.',
      );
      const inboxTurn = await seedTurn(threadId, { session: inboxChat, bound: inboxBound });
      const writerTurn = await seedTurn(threadId, writerSession);
      await seedApproval(threadId, inboxTurn, 'Inbox approval');
      await seedApproval(threadId, writerTurn, 'Writer approval');
      const sent = await thread.submitUserMessage('Synthetic writer question', [], writerOptions);
      const writerContext = await ran('Synthetic writer question', sent.turnId);
      assert.deepEqual(
        writerContext.history.map((item) => item.text),
        ['Writer after restart.', 'Writer new reply.'],
      );
      assert.deepEqual(
        writerContext.approvals?.map((item) => item.title),
        ['Writer approval'],
      );
      const task = await thread.enqueueTurn('Synthetic task check', {
        source: 'task',
        sessionId: taskSession,
      });
      const taskContext = await ran('Synthetic task check', task);
      assert.ok(taskContext.history.some((item) => item.text === 'Task step one.'));
      const mainThread = await fresh();
      const notice = 'Synthetic turnless notice.';
      await seedMessage(mainThread, null, 'assistant', notice);
      await exchange(mainThread, 'Unbound request.', {}, 'Unbound reply.');
      await exchange(
        mainThread,
        'Primary request.',
        { bound: { agent: null, conversation: mainThread } },
        'Primary reply.',
      );
      const main = await thread.submitUserMessage('Synthetic main question');
      const mainContext = await ran('Synthetic main question', main.turnId);
      assert.deepEqual(
        mainContext.history.map((item) => item.text),
        [notice, 'Unbound request.', 'Unbound reply.', 'Primary request.', 'Primary reply.'],
      );
    },
  );

  await t.test(
    'cancelling listed turns leaves other chats running and accepting messages',
    async () => {
      const threadId = await fresh();
      const releaseOther = hold('Synthetic held other');
      hold('Synthetic held listed');
      const listed = await thread.enqueueTurn('Synthetic held listed', { source: 'event' });
      const other = await thread.enqueueTurn('Synthetic held other', { source: 'event' });
      const listedContext = await arrival('Synthetic held listed').promise;
      const otherContext = await arrival('Synthetic held other').promise;
      const intake = thread.stopSignal();
      const cancelled = await transaction(
        (client) => thread.cancelTurns(client, threadId, { turnIds: [listed] }),
        pool,
      );
      assert.deepEqual(cancelled.ids, [listed]);
      await until(
        async () => listedContext.signal.aborted,
        (aborted) => aborted,
        'the listed turn to abort',
      );
      assert.equal((await statusOf(listed)).status, 'cancelled');
      assert.equal(otherContext.signal.aborted, false);
      assert.equal((await statusOf(other)).status, 'running');
      assert.equal(intake.aborted, false);
      const sent = await thread.submitUserMessage('Synthetic message elsewhere', [], {
        stopSignal: intake,
      });
      assert.notEqual((await statusOf(sent.turnId)).status, 'cancelled');
      releaseOther();
      await until(
        () => statusOf(other),
        (row) => row.status === 'succeeded',
        'the other turn',
      );
    },
  );

  await t.test('a running turn takes in only queued messages of its own conversation', async () => {
    await fresh();
    const seen: Array<{ queued: boolean; taken: string[] }> = [];
    const inspect = async (context: RuntimeContext) => {
      const queued = Boolean(await context.hasQueuedMessages?.());
      const taken = ((await context.takeMessages?.()) ?? []).map((message) => message.id);
      seen.push({ queued, taken });
    };
    const release = hold('Synthetic running request');
    afterHold.set('Synthetic running request', inspect);
    const running = await thread.submitUserMessage('Synthetic running request');
    await arrival('Synthetic running request').promise;
    const other = await thread.submitUserMessage('Synthetic message for Writer', [], {
      binding: { agentId: writer, place: 'chat', conversationId: writerChat },
    });
    release();
    await ran('Synthetic message for Writer', other.turnId);
    assert.equal((await statusOf(running.turnId)).status, 'succeeded');
    assert.deepEqual(seen, [{ queued: false, taken: [] }]);
    const releaseAgain = hold('Synthetic second request');
    afterHold.set('Synthetic second request', inspect);
    const second = await thread.submitUserMessage('Synthetic second request');
    await arrival('Synthetic second request').promise;
    const own = await thread.submitUserMessage('Synthetic follow-up of my own');
    releaseAgain();
    await until(
      () => statusOf(second.turnId),
      (row) => row.status === 'succeeded',
      'the second request',
    );
    assert.deepEqual(seen[1], { queued: true, taken: [own.messageId] });
    const releaseThird = hold('Synthetic third request');
    afterHold.set('Synthetic third request', inspect);
    const third = await thread.submitUserMessage('Synthetic third request');
    await arrival('Synthetic third request').promise;
    const unbound = await seedTurn(await thread.activeThread().then((row) => row.id), {
      status: 'queued',
      prompt: 'Synthetic unbound queued message',
      created: new Date(),
    });
    await seedMessage(
      (await thread.activeThread()).id,
      unbound,
      'user',
      'Synthetic unbound queued message',
    );
    releaseThird();
    await until(
      () => statusOf(third.turnId),
      (row) => row.status === 'succeeded',
      'third',
    );
    assert.deepEqual(seen[2], { queued: false, taken: [] });
    const left = await until(
      () => statusOf(unbound),
      (row) => row.status !== 'queued' && row.status !== 'running',
      'the unbound queued message',
    );
    assert.equal(left.error, unboundTurnError);
  });

  await thread.stopThreadWorkers();

  await t.test('after activation a turn without a crew record never reaches Pi', async () => {
    const { createApplication } = await import('../src/server/composition.ts');
    const { fakeComputer, fakeWorkspace } = await import('./runtime-fixtures.ts');
    const { createIntegrationFixture } = await import('../scripts/e2e-fixtures.ts');
    await pool.query('DELETE FROM crew_agents WHERE owner_id=$1', [ownerId]);
    await pool.query('DELETE FROM crew_activation WHERE owner_id=$1', [ownerId]);
    const threadId = await fresh();
    const before = await seedTurn(threadId, {
      status: 'queued',
      prompt: 'Synthetic pre-activation request',
    });
    const request = await seedMessage(threadId, before, 'user', 'Synthetic pre-activation request');
    const notice = await seedMessage(threadId, null, 'assistant', 'Synthetic turnless notice.');
    const prompts: string[] = [];
    let opened = 0;
    const application = await createApplication(
      {
        agent: {
          async open(options) {
            opened++;
            return {
              resumed: false,
              abort() {},
              dispose() {},
              async prompt(text) {
                prompts.push(text);
                options.onEvent({ type: 'final', text: 'Synthetic answer.' });
              },
            };
          },
          dispose() {},
        },
        computer: fakeComputer(),
        workspace: fakeWorkspace(),
        integrations: createIntegrationFixture('http://localhost:4320').provider,
        memoryCurator: {
          id: 'fixture',
          configured: true,
          curate: async () => ({}),
        },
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
      { channels: false },
    );
    try {
      await until(
        () => statusOf(before),
        (row) => row.status === 'succeeded',
        'the turn queued before activation',
      );
      assert.ok(prompts.some((text) => text.includes('Synthetic pre-activation request')));
      assert.equal(await bindingOf(before), undefined);
      assert.deepEqual(await activations(), []);
      const created = await application.app.inject({
        method: 'POST',
        url: '/api/crew/agents',
        headers,
        payload: { name: 'Writer' },
      });
      assert.equal(created.statusCode, 201, created.body);
      assert.equal((await bindingOf(before))?.place, 'legacy');
      const reached = { opened, prompts: prompts.length };
      const unbound = await seedTurn(threadId, {
        status: 'queued',
        prompt: 'Synthetic unbound request',
        created: new Date(),
      });
      await seedMessage(threadId, unbound, 'user', 'Synthetic unbound request');
      await transaction((client) => thread.wakeThreadAt(client, new Date()), pool);
      const failed = await until(
        () => statusOf(unbound),
        (row) => row.status !== 'queued' && row.status !== 'running',
        'the unbound turn to stop',
      );
      assert.equal(failed.status, 'failed');
      assert.equal(failed.error, unboundTurnError);
      assert.deepEqual({ opened, prompts: prompts.length }, reached);
      const followUp = await application.app.inject({
        method: 'POST',
        url: '/api/messages',
        headers,
        payload: { clientMessageId: randomUUID(), text: 'Synthetic follow-up' },
      });
      assert.equal(followUp.statusCode, 200, followUp.body);
      await until(
        async () => prompts.at(-1) ?? '',
        (text) => text.includes('Synthetic follow-up'),
        'the follow-up turn',
      );
      assert.ok(prompts.at(-1)!.includes('Synthetic pre-activation request'));
      const read = await application.app.inject({ method: 'GET', url: '/api/messages', headers });
      assert.equal(read.statusCode, 200, read.body);
      const listed = read.json().messages as Array<{ id: string }>;
      for (const id of [request, notice]) assert.ok(listed.some((message) => message.id === id));
    } finally {
      await application.app.close();
    }
  });
}
