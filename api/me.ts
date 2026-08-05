import type { VercelRequest, VercelResponse } from '@vercel/node';
import { authenticate } from './_lib/auth.js';
import { handler, json } from './_lib/http.js';

/** Who the caller is, as the server sees them. The client never asserts this. */
export default handler(async (req: VercelRequest, res: VercelResponse) => {
  const principal = await authenticate(req.headers.authorization);
  json(res, 200, {
    email: principal.email,
    name: principal.name,
    // Deliberately not returned. The admin surface is not advertised to the
    // client, so nothing in the shipped UI can reveal that it exists.
  });
});
