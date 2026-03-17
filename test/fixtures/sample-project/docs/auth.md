# Authentication

The `authenticate` function validates user credentials.

## Behavior
- Returns `null` if username or password is missing
- Returns a User object `{ id, username }` on success
- Does not throw — all errors are returned as null
