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
    const app = yield* StaticSite("App", {
      name: "arc-diagram-web",
      cwd: "..",
      command: "npm run build",
      outdir: "dist",
      main: "./worker.ts",
      assets: { notFoundHandling: "single-page-application" },
      compatibility: { date: "2025-11-17" },
    });
    return { url: app.url };
  }),
);
