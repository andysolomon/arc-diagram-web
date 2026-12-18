import type { ThemeName } from "../engine/themes.ts";

export interface DiagramExample {
  readonly id: string;
  readonly name: string;
  readonly typeLabel: string;
  readonly interactive: boolean;
  readonly description: string;
  readonly recommendedTheme?: ThemeName | undefined;
  readonly source: string;
}

/**
 * Curated examples spanning 12 Mermaid diagram types.
 * Sequence diagrams use the curated interactive Arc renderer; all other types
 * render live through themed mermaid.js fallback.
 */
export const DIAGRAM_EXAMPLES: ReadonlyArray<DiagramExample> = [
  {
    id: "webhook-delivery",
    name: "Webhook delivery",
    typeLabel: "Sequence",
    interactive: true,
    description: "Interactive sequence with focal actor, HMAC verify, and async fan-out",
    source: `sequenceDiagram
  %% @arc title: Webhook delivery
  %% @arc actor App role=input tag=CLIENT sublabel=browser
  %% @arc actor Api role=focal tag=FOCAL sublabel="edge worker"
  %% @arc actor Queue role=store tag=QUEUE sublabel="SQS FIFO"
  %% @arc actor Worker role=backend tag=CONSUMER sublabel=container
  %% @arc focal-message: 2

  participant App as Client App
  participant Api as Ingest API
  participant Queue as Event Queue
  participant Worker as Delivery Worker

  App->>+Api: POST /webhooks/stripe
  Api->>Api: Verify HMAC signature
  Api->>+Queue: Enqueue event (dedup_id)
  Queue-->>-Api: 202 Accepted
  Api-->>-App: 200 OK

  loop Retry up to 3x
    Queue->>+Worker: Poll batch (10 msgs)
    Worker--)App: Push status update
    deactivate Worker
  end
`,
  },
  {
    id: "commerce-checkout",
    name: "Commerce checkout",
    typeLabel: "Sequence",
    interactive: true,
    recommendedTheme: "cobalt",
    description: "Boxed Commerce Core, autonumber, retry loop, multi-actor note, and legend",
    source: `sequenceDiagram
  %% @arc title: Commerce checkout
  %% @arc actor Web role=backend tag=APP sublabel=Storefront
  %% @arc actor Checkout role=focal tag=SVC sublabel="Order API"
  %% @arc actor Stripe role=external tag=EXT sublabel="Payment gateway"
  %% @arc actor Ledger role=backend tag=DB sublabel=Postgres
  %% @arc focal-message: 6

  autonumber
  box Commerce Core
    participant Web as Web App
    participant Checkout as Checkout
  end
  participant Stripe as Stripe
  participant Ledger as Ledger

  Web->>+Checkout: POST /orders + idempotency-key
  Checkout->>Checkout: Validate cart & reserve stock
  loop retry <= 2 on timeout
    Checkout->>+Stripe: POST /v1/charges
    Stripe-->>-Checkout: 200 · charge_id
  end
  Checkout->>+Ledger: INSERT payment_event
  Ledger->>-Checkout: committed
  Checkout-->>-Web: 201 · order confirmed
  Note over Checkout,Ledger: Outbox worker dispatches<br/>receipt email
`,
  },
  {
    id: "oauth-refresh",
    name: "OAuth token refresh",
    typeLabel: "Sequence",
    interactive: true,
    description: "Branching alt/else guard for refresh token rotation",
    source: `sequenceDiagram
  %% @arc title: OAuth token refresh
  %% @arc actor Browser role=input tag=CLIENT sublabel=SPA
  %% @arc actor Auth role=focal tag=FOCAL sublabel=auth service
  %% @arc actor Store role=store tag=STORE sublabel=redis
  %% @arc actor Idp role=external tag=EXTERNAL sublabel=upstream
  %% @arc focal-message: 3

  participant Browser as Web Client
  participant Auth as Auth Gateway
  participant Store as Session Store
  participant Idp as Identity Provider

  Browser->>+Auth: POST /oauth/refresh
  Auth->>+Store: GET refresh_token
  Store-->>-Auth: token record

  alt Token valid & unrevoked
    Auth->>+Idp: Exchange refresh grant
    Idp-->>-Auth: New access + refresh pair
    Auth->>Store: Rotate & revoke old token
    Auth-->>Browser: 200 Set-Cookie (HttpOnly)
  else Replay detected
    Auth->>Store: Revoke entire token family
    Auth--xBrowser: 401 Session terminated
  end
  deactivate Auth
`,
  },
  {
    id: "checkout-retry",
    name: "Checkout idempotency",
    typeLabel: "Sequence",
    interactive: true,
    description: "Grouped services, autonumbering, and idempotency notes",
    source: `sequenceDiagram
  %% @arc title: Checkout idempotency
  %% @arc actor Cart role=input tag=CLIENT sublabel=iOS app
  %% @arc actor Orders role=focal tag=FOCAL sublabel=orders svc
  %% @arc actor Ledger role=store tag=DB sublabel=postgres
  %% @arc actor Stripe role=external tag=EXTERNAL sublabel=payments
  %% @arc focal-message: 3

  autonumber
  participant Cart as Checkout UI
  participant Orders as Order Service
  participant Ledger as Postgres Ledger
  participant Stripe as Payment Rail

  Cart->>+Orders: POST /orders (Idempotency-Key)
  Orders->>+Ledger: INSERT lock row
  Ledger-->>-Orders: acquired
  Note over Orders: Key scoped to account + hash
  Orders->>+Stripe: Charge card
  Stripe-->>-Orders: payment_intent_succeeded
  Orders->>Ledger: Commit paid status
  Orders-->>-Cart: 201 Order confirmed
`,
  },
  {
    id: "flowchart-ingest",
    name: "Event ingest & DLQ",
    typeLabel: "Flowchart",
    interactive: false,
    description: "Flowchart with decision gates, retries, and dead-letter queue",
    source: `flowchart LR
  Client([Webhook Producer]) --> Edge[Edge Gateway]
  Edge --> Verify{Valid HMAC?}
  Verify -- No --> Reject[401 Unauthorized]
  Verify -- Yes --> Bus[(Event Bus)]
  Bus --> Worker[Consumer Pool]
  Worker --> Result{Processed?}
  Result -- OK --> Metrics[(ClickHouse)]
  Result -- Retryable --> Backoff[Exponential Backoff]
  Backoff --> Bus
  Result -- Poison --> DLQ[(Dead Letter Queue)]
`,
  },
  {
    id: "state-deployment",
    name: "Deploy pipeline state",
    typeLabel: "State",
    interactive: false,
    description: "State machine for canary rollout and automated rollback",
    source: `stateDiagram-v2
  [*] --> Queued
  Queued --> Building: trigger_ci
  Building --> Canary: artifact_signed
  Building --> Failed: build_error
  Canary --> Promoting: slo_healthy
  Canary --> RollingBack: error_budget_burn
  Promoting --> Live: traffic_100pct
  RollingBack --> RolledBack: previous_version_restored
  Live --> [*]
  Failed --> [*]
  RolledBack --> [*]
`,
  },
  {
    id: "er-billing",
    name: "Multi-tenant billing",
    typeLabel: "ER Diagram",
    interactive: false,
    description: "Entity-relationship schema for workspaces, subscriptions, and invoices",
    source: `erDiagram
  WORKSPACE ||--o{ MEMBER : has
  WORKSPACE ||--o{ SUBSCRIPTION : owns
  PLAN ||--o{ SUBSCRIPTION : defines
  SUBSCRIPTION ||--o{ INVOICE : generates
  INVOICE ||--|{ LINE_ITEM : contains

  WORKSPACE {
    uuid id PK
    string slug UK
    timestamp created_at
  }
  SUBSCRIPTION {
    uuid id PK
    string status
    timestamp current_period_end
  }
  INVOICE {
    uuid id PK
    int amount_cents
    string currency
  }
`,
  },
  {
    id: "class-renderer",
    name: "Renderer pipeline",
    typeLabel: "Class",
    interactive: false,
    description: "Class hierarchy for parser, layout, and exporters",
    source: `classDiagram
  class DiagramPipeline {
    +prepare(source: string)
    +render(theme: ThemeName)
  }
  class SequenceLayout {
    +actors: PositionedActor[]
    +messages: PositionedMessage[]
    +width: number
    +height: number
  }
  class Exporter {
    <<interface>>
    +export(diagram) string
  }
  class SvgExporter {
    +export(diagram) string
  }
  class DrawioExporter {
    +export(diagram) string
  }
  DiagramPipeline --> SequenceLayout
  DiagramPipeline --> Exporter
  Exporter <|.. SvgExporter
  Exporter <|.. DrawioExporter
`,
  },
  {
    id: "git-release",
    name: "Release branch flow",
    typeLabel: "Git Graph",
    interactive: false,
    description: "Git branching model with feature work and hotfix merge",
    source: `gitGraph
  commit id: "init"
  branch feat/canvas
  checkout feat/canvas
  commit id: "layout-grid"
  commit id: "arrow-snap"
  checkout main
  branch hotfix/svg-marker
  commit id: "fix-orient"
  checkout main
  merge hotfix/svg-marker tag: "v1.0.1"
  checkout feat/canvas
  commit id: "mobile-sheet"
  checkout main
  merge feat/canvas tag: "v1.1.0"
`,
  },
  {
    id: "gantt-launch",
    name: "Launch schedule",
    typeLabel: "Gantt",
    interactive: false,
    description: "Milestone roadmap across parser, canvas, and deployment",
    source: `gantt
  title arc-diagram Launch Plan
  dateFormat YYYY-MM-DD
  section Core Engine
    Mermaid v13 parser       :done, p1, 2026-04-01, 3d
    Sequence 4px layout      :done, p2, after p1, 4d
    Theme contrast suite     :done, p3, after p2, 2d
  section Focus Canvas
    Bidirectional sync       :active, w1, after p3, 4d
    Mobile & iPad views      :w2, after w1, 2d
  section Launch
    Cloudflare Worker deploy :milestone, m1, after w2, 1d
`,
  },
  {
    id: "timeline-incident",
    name: "Incident timeline",
    typeLabel: "Timeline",
    interactive: false,
    description: "Chronological response from alert through postmortem",
    source: `timeline
  title Edge Latency Incident
  T+00m : Pager alert fires : p99 crosses 850ms
  T+04m : Triage begins : Correlated with shard-04 deploy
  T+09m : Traffic drained : Canary rolled back to v42
  T+16m : Recovery confirmed : p99 returns to 42ms
  T+58m : Postmortem filed : Added circuit breaker check
`,
  },
  {
    id: "journey-onboarding",
    name: "First diagram journey",
    typeLabel: "User Journey",
    interactive: false,
    description: "User steps from opening canvas to exporting a diagram",
    source: `journey
  title First Diagram Experience
  section Authoring
    Open Focus Canvas: 5: Author
    Pick Sequence example: 5: Author
    Drag arrow on canvas: 5: Author
    Refine text in Mermaid: 4: Author
  section Exporting
    Switch to Chalk light: 5: Author
    Download drawio.svg: 5: Author
`,
  },
  {
    id: "mindmap-architecture",
    name: "Platform capabilities",
    typeLabel: "Mindmap",
    interactive: false,
    description: "Structured overview of themes, editors, and export targets",
    source: `mindmap
  root((arc-diagram))
    Authoring
      Mermaid syntax
      Bidirectional canvas
      12 diagram types
    Themes
      Arc dark & light
      Chalk
      Amber
      Cobalt
      Ink
    Exports
      SVG & auto dark-mode
      drawio.svg
      Standalone HTML
      2x PNG
`,
  },
  {
    id: "pie-traffic",
    name: "Export format share",
    typeLabel: "Pie",
    interactive: false,
    description: "Proportional breakdown of diagram export formats",
    source: `pie showData
  title Diagram Export Usage
  "SVG (Auto Dark/Light)" : 44
  "PNG (2x Retina)" : 26
  "drawio.svg (Editable)" : 18
  "Standalone HTML" : 12
`,
  },
  {
    id: "quadrant-tools",
    name: "Diagramming landscape",
    typeLabel: "Quadrant",
    interactive: false,
    description: "2x2 quadrant comparing code fidelity against visual polish",
    source: `quadrantChart
  title Authoring Speed vs Visual Polish
  x-axis Manual Dragging --> Code-First Text
  y-axis Raw Default --> Curated Design
  quadrant-1 Sweet Spot
  quadrant-2 High Craft Manual
  quadrant-3 Legacy Tools
  quadrant-4 Fast Plain Text
  arc-diagram: [0.86, 0.91]
  Plain Mermaid: [0.82, 0.36]
  Excalidraw: [0.28, 0.72]
  draw.io: [0.24, 0.44]
`,
  },
];

export const DEFAULT_EXAMPLE: DiagramExample = DIAGRAM_EXAMPLES[0]!;
