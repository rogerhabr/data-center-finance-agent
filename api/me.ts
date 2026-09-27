import type { VercelRequest, VercelResponse } from '@vercel/node';
import { authenticate, isAdmin } from './_lib/auth.js';
import { handler, json } from './_lib/http.js';

/** Who the caller is, as the server sees them. The client never asserts this. */
export default handler(async (req: VercelRequest, res: VercelResponse) => {
  const principal = await authenticate(req.headers.authorization);
  json(res, 200, {
    email: principal.email,
    name: principal.name,
    /**
     * Whether this caller may read the corpus.
     *
     * This used to be withheld, on the reasoning that the admin surface should
     * not be advertised to the client at all. That has been reversed
     * deliberately, because the corpus now has a screen and a screen has to
     * know whether to render.
     *
     * What the original reasoning was actually protecting is intact: the client
     * still never *asserts* this. The flag is the server's answer about the
     * caller, every admin route re-checks the token for itself, and a client
     * that lied about it would get a 404 from every one of them. The only thing
     * given up is that a signed-in colleague can see the field exists and reads
     * false for them — which tells them an admin role exists, and nothing about
     * who holds it or what it opens.
     */
    admin: isAdmin(principal.email),
  });
});
