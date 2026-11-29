import type { FastifyInstance } from 'fastify';
import type { AboutResponse } from '../../shared/about/contract.ts';

export function registerAbout(app: FastifyInstance, options: { version: string | undefined }) {
  const version = options.version?.trim().slice(0, 100) || null;
  app.get('/api/about', async (): Promise<AboutResponse> => ({ version }));
}
