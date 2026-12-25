/**
 * The Cloudflare Worker behind arc-diagram-web. It serves the built app from ../dist, and keeps the
 * diagrams people share and the reviews agents ask for in D1.
 */
import { handle } from "../src/server/api.ts";

interface Env {
  readonly ASSETS: Fetcher;
  readonly DB: D1Database;
  readonly CREATES: RateLimit;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await handle(request, {
        db: env.DB,
        assets: { fetch: (r) => env.ASSETS.fetch(r) },
        allow: async (who) => (await env.CREATES.limit({ key: who })).success,
      });
    } catch (cause) {
      console.error(cause);
      return Response.json({ error: "Something went wrong here. Try again." }, { status: 500 });
    }
  },
} satisfies ExportedHandler<Env>;
