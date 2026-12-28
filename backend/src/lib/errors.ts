/**
 * Erreurs HTTP métier. Les messages sont en FRANÇAIS et affichés tels quels.
 * Le gestionnaire d'erreurs global (app.ts) les convertit en ApiErrorBody.
 */
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const badRequest = (message: string, details?: unknown) => new HttpError(400, 'validation', message, details);
export const unauthorized = (message = 'Veuillez vous connecter.') => new HttpError(401, 'unauthorized', message);
export const forbidden = (message = "Vous n'avez pas les droits pour cette action.") => new HttpError(403, 'forbidden', message);
export const notFound = (message = 'Élément introuvable.') => new HttpError(404, 'not_found', message);
export const conflict = (message: string) => new HttpError(409, 'conflict', message);
export const tooLarge = (message = 'Fichier trop volumineux.') => new HttpError(413, 'too_large', message);
export const geminiUnavailable = (message = "L'assistant IA n'est pas disponible pour le moment.") =>
  new HttpError(503, 'gemini_unavailable', message);
