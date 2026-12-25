/**
 * Deploy arc-diagram-web to Cloudflare Workers via Alchemy StaticSite.
 * Shares the platform Cloudflare state store under its own stack name ("ArcDiagramWeb").
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import { StaticSite } from "@alchemy.run/cloudflare/Website";
import * as Alchemy from "alchemy";
import { Effect } from "effect";

const CLOUDFLARE_ACCOUNT_ID = "c0457f4f00b91d97692833320c5d21eb";

export default Alchemy.Stack(
  "ArcDiagramWeb",
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state({ accountId: CLOUDFLARE_ACCOUNT_ID }),
  },
  Effect.gen(function* () {
    const db = yield* Cloudflare.D1.Database("Shared", { migrations: "./migrations" });
    const app = yield* StaticSite("App", {
      name: "arc-diagram-web",
      cwd: "..",
      command: "npm run build",
      outdir: "dist",
      main: "./worker.ts",
      assets: {
        notFoundHandling: "single-page-application",
        // Shared diagrams and reviews come from the Worker, everything else straight from the build.
        runWorkerFirst: ["/api/*", "/d/*", "/r/*"],
      },
      env: {
        DB: db,
        // Links and reviews made from one address, per minute
        CREATES: Cloudflare.RateLimit("CREATES", { namespaceId: 4401, simple: { limit: 30, period: 60 } }),
      },
      compatibility: { date: "2025-11-17" },
    });
    return { url: app.url };
  }),
);
