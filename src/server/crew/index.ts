import type { FastifyInstance } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { transaction } from '../transaction.ts';
import { uuidPattern } from './admission.ts';
import { ArchiveBlocked, assertNoBlockers, registerScheduleRoutes } from './schedules.ts';
import { createAgentSchema, seenSchema, updateAgentSchema } from '../../shared/crew/contract.ts';
import { markSeen } from './attention.ts';
import { createAgentControls, type AgentControlDependencies } from './chats.ts';
import { createCrewStore, isAgentId, type CrewReaders } from './store.ts';
import { exclusiveScope } from './scope-gate.ts';

export async function registerCrew(
  app: FastifyInstance,
  options: {
    pool: Pool;
    ownerId: string;
    controls?: Omit<AgentControlDependencies, 'pool' | 'ownerId'>;
  } & CrewReaders,
) {
  const store = createCrewStore(options.pool, options.ownerId, options);
  const controls =
    options.controls &&
    createAgentControls({ pool: options.pool, ownerId: options.ownerId, ...options.controls });
  const bodyLimit = 256 * 1024;
  const identifier = (request: { params: unknown }) => (request.params as { id: string }).id;
  app.get('/api/crew', async () => store.list());
  app.post('/api/crew/seen', async (request) =>
    markSeen(options.pool, options.ownerId, seenSchema.parse(request.body ?? {})),
  );
  app.get('/api/crew/templates', async () => store.listTemplates());
  app.get('/api/crew/options', async () => store.options());
  app.post('/api/crew/agents', { bodyLimit }, async (request, reply) => {
    const agent = await store.create(createAgentSchema.parse(request.body ?? {}));
    return reply.code(201).send({ agent });
  });
  app.patch('/api/crew/agents/:id', { bodyLimit }, async (request) => ({
    agent: await store.update(identifier(request), updateAgentSchema.parse(request.body ?? {})),
  }));
  app.post('/api/crew/agents/:id/archive', async (request, reply) => {
    const id = identifier(request);
    if (!isAgentId(id))
      throw Object.assign(new Error('This agent does not exist.'), { statusCode: 404 });
    const blocked = (client: Pick<PoolClient, 'query'>, agent: { id: string }) =>
      assertNoBlockers(client, options.ownerId, agent.id);
    try {
      return {
        agent: controls
          ? await exclusiveScope(id, () =>
              controls.archive(id, (client) => store.markArchived(client, id), blocked),
            )
          : await exclusiveScope(id, () =>
              transaction(async (client) => {
                if (uuidPattern.test(id)) await blocked(client, { id });
                return store.markArchived(client, id);
              }, options.pool),
            ),
      };
    } catch (error) {
      if (!(error instanceof ArchiveBlocked)) throw error;
      return reply.code(409).send({ error: error.message, blockers: error.blockers });
    }
  });
  registerScheduleRoutes(app, options.pool, options.ownerId);
  app.post('/api/crew/agents/:id/restore', async (request) => ({
    agent: await store.restore(identifier(request)),
  }));
  if (!controls) return;
  app.post('/api/crew/agents/:id/stop', async (request) => controls.stop(identifier(request)));
  app.post('/api/crew/agents/:id/reset', async (request) => controls.reset(identifier(request)));
}
