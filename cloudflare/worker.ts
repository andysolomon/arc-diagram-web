/**
 * Cloudflare Worker serving the static arc-diagram-web SPA assets.
 * Static files in ../dist are bound by Alchemy's Worker assets config.
 */
interface Env {
  readonly ASSETS?: Fetcher;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (env.ASSETS !== undefined) {
      return env.ASSETS.fetch(request);
    }
    return new Response("arc-diagram-web static assets unavailable", { status: 503 });
  },
} satisfies ExportedHandler<Env>;
