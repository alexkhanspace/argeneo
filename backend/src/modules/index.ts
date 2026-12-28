import type { FastifyInstance } from 'fastify';
import { authPrivateRoutes, authPublicRoutes } from './auth/routes';
import { referenceRoutes } from './reference/routes';
import { householdRoutes } from './household/routes';
import { personsRoutes } from './persons/routes';
import { catalogRoutes } from './catalog/routes';
import { recipesRoutes } from './recipes/routes';
import { aiRoutes } from './ai/routes';
import { weeksRoutes } from './weeks/routes';
import { shoppingRoutes } from './shopping/routes';
import { pantryRoutes } from './pantry/routes';
import { memoryRoutes } from './memory/routes';
import { voiceRoutes } from './voice/routes';
import { invitesRoutes } from './invites/routes';

/**
 * Montage de tous les modules. Chaque module déclare ses chemins relativement à
 * /api (ex. `app.get('/recipes', …)`). Tout ce qui est dans le scope privé exige
 * une session (req.auth rempli).
 */
export async function registerModules(app: FastifyInstance) {
  await app.register(authPublicRoutes, { prefix: '/api/auth' });

  await app.register(
    async (priv) => {
      priv.addHook('preHandler', priv.authenticate);
      await priv.register(authPrivateRoutes, { prefix: '/auth' });
      await priv.register(referenceRoutes);
      await priv.register(householdRoutes);
      await priv.register(personsRoutes);
      await priv.register(catalogRoutes);
      await priv.register(recipesRoutes);
      await priv.register(aiRoutes);
      await priv.register(weeksRoutes);
      await priv.register(shoppingRoutes);
      await priv.register(pantryRoutes);
      await priv.register(memoryRoutes);
      await priv.register(voiceRoutes);
      await priv.register(invitesRoutes);
    },
    { prefix: '/api' },
  );
}
