/**
 * Deploy arc-diagram-web to Cloudflare Workers via Alchemy.
 * Run `npm run cf:dev` for local Worker preview or `npm run cf:deploy` to deploy.
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import { Assets, Worker } from "@alchemy.run/cloudflare/Worker";
import * as Alchemy from "alchemy";
import { Effect } from "effect";

export default Alchemy.Stack(
  "ArcDiagramWeb",
  { providers: Cloudflare.providers() },
  Effect.gen(function* () {
    const app = yield* Worker("App", {
      name: "arc-diagram-web",
      main: "./worker.ts",
      compatibility: { date: "2025-11-17" },
      assets: yield* Assets("../dist", {
        not_found_handling: "single-page-application",
      }),
      url: true,
    });
    return { url: app.url };
  }),
);
