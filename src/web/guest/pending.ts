/** Réservation à reprendre sur ce téléphone. Le stockage peut être bloqué (navigation privée) : ce n'est pas grave. */
const key = (slug: string) => `booking:${slug}`;

export function remember(slug: string, token: string) {
  try {
    localStorage.setItem(key(slug), token);
  } catch { /* le lien de la page suffit */ }
}

export function recall(slug: string): string | null {
  try {
    return localStorage.getItem(key(slug));
  } catch {
    return null;
  }
}
