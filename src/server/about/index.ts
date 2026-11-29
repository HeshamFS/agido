import type { FastifyInstance } from 'fastify';
import type { AboutResponse } from '../../shared/about/contract.ts';

export function registerAbout(app: FastifyInstance, options: { version: string | undefined }) {
  const version = options.version?.trim() || null;
  app.get('/api/about', async (): Promise<AboutResponse> => ({ version }));
}
