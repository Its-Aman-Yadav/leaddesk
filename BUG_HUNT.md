# Part 3 — Bug Hunt

## Original Snippet

```js
app.post('/api/login', async (req, res) => {
  const user = await db.users.findOne({ email: req.body.email, password: req.body.password });
  if (user) {
    res.cookie('auth', user._id);
    return res.json({ ok: true, user });
  }
  res.json({ ok: false, error: 'Wrong password for ' + req.body.email });
});
```

## Bugs & Security Problems (one line each)

1. **Plaintext password check/storage:** Compares `req.body.password` directly in MongoDB instead of verifying against a salted slow hash (`bcrypt`, `argon2`, or `scrypt`).
2. **NoSQL operator injection:** Passes raw `req.body.email` and `req.body.password` into `findOne`, letting attackers send `{ "$ne": "" }` to bypass authentication.
3. **No input validation or type checking:** Never verifies `req.body` exists or that `email` and `password` are non-empty strings, risking crashes and malformed queries.
4. **Forgeable auth cookie:** Stores the raw `user._id` directly in the cookie without HMAC signing or an opaque server-side session token, allowing trivial impersonation.
5. **Missing cookie security flags:** Omits `httpOnly`, `secure`, `sameSite: 'lax'`, `path: '/'`, and `maxAge`, exposing the cookie to XSS theft, HTTP interception, and CSRF.
6. **Sensitive data leak in response:** Returns the entire `user` document (including the password field/hash and internal metadata) instead of an explicit safe projection.
7. **Account enumeration & XSS risk:** Echoes `'Wrong password for ' + req.body.email`, revealing which emails exist and reflecting untrusted input that can trigger XSS if rendered unescaped.
8. **Wrong HTTP status code on failure:** Returns `200 OK` when login fails instead of `401 Unauthorized` (and `400`/`500` for bad input/server errors).
9. **No error handling:** Missing `try/catch` around `await db.users.findOne(...)` causes unhandled promise rejections on database errors.
10. **No rate limiting / brute-force defense:** Permits unlimited password guesses against an IP or account.
11. **Timing side-channel:** Exits early when the user is not found instead of always running a constant-time password verification step (e.g., against a dummy hash).
12. **Missing email normalization & typo in snippet:** Does not trim/lowercase `email` before lookup (note: the pasted email also auto-linked `app.post` into markdown; fixed below as `app.post`).

## Fixed Version (Express + MongoDB + bcrypt)

```js
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many login attempts. Try again later.' },
});

// Precomputed valid bcrypt hash used to keep response timing consistent when an account does not exist.
const DUMMY_HASH = '$2b$12$C6UzMDM.H6dfI/f/IKcEeO2kO9dX5m8Y5Z0lJ7c5z5K5Y5Z0lJ7c.';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

app.post('/api/login', loginLimiter, async (req, res) => {
  try {
    const rawEmail = req.body?.email;
    const rawPassword = req.body?.password;

    // Strict type check prevents NoSQL operator injection like { "$ne": "" }.
    if (
      typeof rawEmail !== 'string' ||
      typeof rawPassword !== 'string' ||
      !rawEmail.trim() ||
      !rawPassword
    ) {
      return res.status(400).json({ ok: false, error: 'Email and password are required.' });
    }

    const email = rawEmail.trim().toLowerCase();
    const user = await db.users.findOne(
      { email },
      { projection: { _id: 1, email: 1, name: 1, role: 1, passwordHash: 1 } }
    );

    // Always run bcrypt.compare to minimize user-enumeration timing leaks.
    const passwordValid = await bcrypt.compare(rawPassword, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !passwordValid) {
      return res.status(401).json({ ok: false, error: 'Invalid email or password.' });
    }

    // Create an opaque random session token; store only its SHA-256 hash in MongoDB.
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

    await db.sessions.insertOne({
      tokenHash,
      userId: user._id,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    });

    res.cookie('__Host-session', rawToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION_TTL_MS,
    });

    // Return only explicit, non-sensitive user fields.
    return res.status(200).json({
      ok: true,
      user: {
        id: user._id.toString(),
        email: user.email,
        name: user.name,
        role: user.role,
      },
    });
  } catch (err) {
    console.error('[POST /api/login] Error:', err);
    return res.status(500).json({ ok: false, error: 'Unable to sign in right now.' });
  }
});
```
