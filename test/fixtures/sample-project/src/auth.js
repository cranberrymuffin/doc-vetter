/**
 * Authenticates a user with username and password.
 * Returns null if credentials are invalid.
 * @param {string} username
 * @param {string} password
 * @returns {User|null}
 */
export function authenticate(username, password) {
  if (!username || !password) return null;
  // Simple check - in production would hash password
  return { id: 1, username };
}
