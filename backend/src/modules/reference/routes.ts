import type { FastifyInstance } from 'fastify';
import { referenceData } from '../../domain/reference';

export async function referenceRoutes(app: FastifyInstance) {
  app.get('/reference', async () => referenceData());
}
