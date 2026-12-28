import type { FastifyInstance } from 'fastify';
import type { PersonDto } from '@shared/api-types';
import { parse, zIdParam } from '../../lib/validate';
import { createPerson, deletePerson, listPersons, PersonInputSchema, PersonPatchSchema, updatePerson } from './service';

/**
 * Module « persons » — profils des personnes du foyer (voir API.md).
 * Toutes les requêtes sont filtrées sur le foyer de la session : une personne
 * d'un autre foyer répond 404.
 */
export async function personsRoutes(app: FastifyInstance) {
  app.get('/persons', async (req): Promise<PersonDto[]> => listPersons(app.db, req.auth.householdId));

  app.post('/persons', async (req): Promise<PersonDto> => {
    const body = parse(PersonInputSchema, req.body ?? {});
    return createPerson(app.db, req.auth.householdId, body);
  });

  app.patch('/persons/:id', async (req): Promise<PersonDto> => {
    const { id } = parse(zIdParam, req.params);
    const body = parse(PersonPatchSchema, req.body ?? {});
    return updatePerson(app.db, req.auth.householdId, id, body);
  });

  app.delete('/persons/:id', async (req, reply) => {
    const { id } = parse(zIdParam, req.params);
    await deletePerson(app.db, req.auth.householdId, id);
    return reply.code(204).send();
  });
}
