# Krikbuzz Live architecture

The demo is one permanent stream named `demo`. A `round` is one complete India–Australia T20. Reusing the stream keeps old reconnect cursors valid when a new game begins.

## Cloudflare deployment

A Worker serves the web client and forwards the API and sockets to a single SQLite-backed Durable Object for `demo`. Durable alarms run the simulator without viewers. The Node and edge servers share `server/routes.js`, `server/match-store.js`, the game engine and the AI guardrails. The edge store groups events by round and replays by sequence. A failed socket resumes from its own cursor. The model chooses keys only. See [deployment, quotas and failure modes](edge/README.md). This deployment uses one writer and one fan-out object. At 100,000 fans, shard connections among multiple relay objects and keep the writer authoritative. Bound replay and push work separately.

## Node and Docker deployment

```mermaid
flowchart TD
  Fan["Mobile PWA"] -->|HTTP and WebSocket| Edge["Host TLS or Nginx"]
  Edge --> A["Node hub A"]
  Edge -. optional .-> B["Node hub B"]
  A <--> DB[("SQLite WAL")]
  B <--> DB
  A <--> Bus["Redis pub/sub"]
  Bus <--> B
  A --> Jobs["Post-commit work"]
  B --> Jobs
  Jobs --> LLM["Model provider"]
  Jobs --> Push["Browser push service"]
  Jobs --> DB
```

The default deployment is one Node process and a local persistent disk. The optional second hub and Redis run on the same host using the same local filesystem. No network-mounted SQLite volume is required or recommended.

## From the simulator to the fan

1. Each process checks an 80 ms timer. Once the last stored ball is at least 2,400 ms old, the contender starts a SQLite `BEGIN IMMEDIATE` transaction. It checks the deadline again under the write lock. Two workers racing on the same database cannot append the same scheduled tick. Manual admin calls use the same transaction and can create extra deliveries.
2. `server/game.js` derives the next ball from the current round. `public/cricket.js` folds the same history into batter, bowler and team totals in the server and browser. A wide adds one run without advancing the legal count or changing strike. A wicket is bowled, odd runs swap strike, and the sixth legal ball changes ends. Balls, not the decimal over display, drive run rate.
3. The transaction inserts the ball with a factual local commentary line. It grades any completed over and persists a three-highlight summary when needed. The SQL commit occurs before fan-out. Errors roll back the whole tick. The simulator retries on its next check.
4. `server/hub.js` serializes a live delivery once for local sockets. Redis forwards it to the peer. A 250 ms check of the durable head repairs missed ball notifications. The optional AI edit, summary edit and push run after commit and fan-out. Model access never holds the scoring lock.
5. The client updates the current-round ledger, saves it locally and paints the scoreboard. It maintains a separate replay view while the live cursor advances. A catch-up notice totals the runs and wickets in missed deliveries present in the reconnect snapshot.

## Ordering, replay and overload

```mermaid
sequenceDiagram
  participant F as Fan
  participant H as Hub
  participant D as Ball log
  F->>H: Connect with since 40
  H->>D: Read next page after 40
  D-->>H: Balls 41 and 42
  Note over H: Ball 43 commits during replay
  H-->>F: 41 then 42
  H->>D: Continue to current head
  D-->>H: Ball 43
  H-->>F: 43
  Note over H: Cursor reaches head
  H-->>F: Live ball 44
```

A new page fetches `/api/matches/demo/state` in a read transaction. It opens a socket using the snapshot's final `seq`. A reconnect uses the last ball the page accepted, not the latest snapshot head. Missing `since` on WebSocket means tail only, explicit zero means full history. HTTP defaults to zero.

Each socket tracks the last queued delivery and whether a replay is running. The replay pump emits at most 96 rows per turn and yields to other clients. New notifications advance the high-water mark. Only a caught-up socket may use the direct send path. Duplicate or older sequence numbers are dropped. A nonconsecutive event triggers log replay. The browser reconnects on a gap, ignores duplicates and advances its cursor only for ball events. If a connection dies between queueing and receipt, the client still has its older cursor.

A buffered socket above 512 KiB pauses replay. If it makes no progress for 30 seconds it is closed with 1013 and can resume. A heartbeat terminates dead sockets. HTTP history reads a fixed head in 128-row pages and respects backpressure. A huge replay from zero costs bandwidth proportional to history. Use the current cursor for a new live view. Reconnecting chat and rank views refresh from saved state. They do not have the ball stream's exactly ordered replay guarantee.

## Records

| Table | Primary key or invariant | Purpose |
|---|---|---|
| `users` | Unique normalized email, integer id | Name, scrypt password hash with random salt, fan or admin |
| `sessions` | SHA-256 digest of a random bearer token | User and seven-day expiry. Logout removes it. |
| `balls` | Integer `seq` and index on `(round,seq)` | Delivery JSON, round and creation time. Only commentary attribution and text can be updated later. |
| `picks` | `(round,innings,over,userId)` | Bucket, nullable points and actual runs |
| `ranks` | User id | Accumulated points, completed predictions and exact hits |
| `attempts` | Rolling time index | In-flight and approved chat slots. Model rejection releases a slot. |
| `chat` | Integer id | Fan, text, time, moderation source |
| `summaries` | Round and innings | Summary with exactly three highlights |
| `push` and `settings` | Endpoint and setting name | Browser subscriptions and generated VAPID keys. Treat the database as private. |

A ball contains `type`, `matchId`, `seq`, `round`, `innings`, `over`, `ball`, `team`, `batter`, `bowler`, `runs`, `legal`, `wicket`, `extra`, `shot`, `zone`, `createdAt` in Unix milliseconds, `score`, `target`, `overEnd`, `inningsEnd`, `matchEnd`, `commentary` and `source`. The score includes `runs`, `wickets`, `legalBalls`, `overs` and `runRate`. The replay trajectory illustrates the simulator’s shot zone. It is not tracking data from a real match.

The first over is API over 1. The first legal delivery reads 0.1 on a scorecard. A wide and subsequent legal ball can share a displayed delivery label. Sequence numbers are always distinct. First innings ends at 120 legal balls or ten wickets. A chase can finish early upon reaching its target. A tied total after the second innings is a tie. There are no no-balls, byes, DLS adjustments or super overs in this simulator.

## Predictions and roles

The next open tuple is computed from the last committed delivery while holding the write lock. Even a wide locks the over it starts. The database key stops duplicate submissions across tabs and processes. Bucket distance 0, 1 or 2 yields 10, 3 or 0. An unfinished final over is graded on runs actually scored when the innings ends. Future picks for an over that never starts are voided. Rank totals span the demo's games and sort by points, exact hits, fewer graded picks, then user id.

Signup ignores any requested role. Admin bootstrap refuses to elevate an existing fan. Login checks a salted scrypt digest using timing-safe equality. Each protected call joins the bearer digest to the current database role. No admin or provider key is shipped to the client. Browser tokens are in local storage. A restrictive content security policy and escaping user text reduce script injection risk. For a larger service, use hardened session handling and distributed abuse controls.

## Grounding and failure modes

A question can name a delivery with `atSeq`. The server loads its round and removes all later deliveries before computing statistics. The grammar admits known questions, including top scorer, score, strike, last ball, wickets, boundaries and run rates. Unsupported requests receive a refusal. Top scorer covers both innings of the selected game. Strike, extras and run rate use the active innings. Wides never contribute to a batter’s total.

The model chooses among recorded facts or ball-derived phrasings. Only an allowed key is accepted. Free-form provider text never goes into the UI. A delayed amendment has the original ball's sequence and a different event type. Model calls have finite timeouts, a concurrency cap and a cooldown on authorization or quota failures. A crash can leave an unedited local line. There is no durable AI retry queue. Moderation degrades to lexical checks during provider outages. False positives and missed abuse remain possible.

Browser push uses a provider host allowlist and limited delivery batches. Subscriptions that return 404 or 410 are removed. A service worker caches same-origin app assets only. The last scorecard persists separately. Chat, tokens and API responses are excluded from the service-worker cache. Online permissions and network access are required to post.

## What breaks first at 100,000 fans?

At roughly 500 bytes per ball, broadcasting to 100,000 sockets produces about 50 MB in a single burst before framing, TLS, chat and commentary. A single process can exhaust file descriptors, memory or outbound capacity before the database struggles with the slow ball cadence. Simultaneous predictions create a separate SQLite single-writer bottleneck. Redis alone does not fix either limit.

Scale by measuring event-loop lag, socket buffer depth, p99 publish-to-receive time, reconnect rates and queue lengths. Split sockets across regional hubs, pre-encode each event, shard by match, bound backpressure and serve snapshots through a cache. Use replicated Postgres with unique match/sequence and prediction constraints, a single fenced writer per match and a transactional outbox into a durable stream. Partition grading into idempotent batches and move AI and push into bounded worker pools. Load-test reconnect storms, Redis outages and a rolling restart before claiming that capacity.
