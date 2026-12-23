# Krikbuzz Live

[Open the live match](https://krikbuzz-live.charanpendem.workers.dev/) · [Check health](https://krikbuzz-live.charanpendem.workers.dev/api/health) · [View AI status](https://krikbuzz-live.charanpendem.workers.dev/api/status)

A mobile-first, simulated India–Australia T20 that starts with the server. Anyone can watch without an account. Fans can pick an over, compare results and chat.

**Try Match Rewind.** Select a delivery or drag the timeline. The score, batters and bowler roll back together. Select **Ask at this ball** to query only the evidence available at that moment. New balls keep arriving in the background. The counter on **Back to live** tells you how many. After a reconnect the app totals the runs and wickets you missed.

![Krikbuzz Live during a simulated chase](docs/match-centre.jpg)

[Setup and deployment](DEPLOY.md) · [Design and trade-offs](ARCHITECTURE.md) · [Walkthrough](WALKTHROUGH.md) · [Test evidence](TESTING.md)

## Cloudflare Free deployment

See the [Cloudflare walkthrough](edge/README.md) for the Worker, SQLite-backed Durable Object, Workers AI and public verification commands. It uses the same simulator, authentication, prediction rules and API as the Node server. It runs independently of Docker and needs no third-party LLM API key. The two-hub Redis setup and environment variable instructions below apply to Node. Both targets fall back to verified local text if AI is unavailable.

### Public WebSocket test

On 23 December 2026, a run from one Windows machine against the deployed Worker received **600 of 600** live ball messages across 60 simultaneous WebSocket connections. Deliveries 65–74 had a 295 ms p95 and a 460 ms maximum observed delay. The longest interval was 2,401 ms. The reconnect check verified ordered replay followed by live traffic. This sample predates the AI retry update. It covers one network and one run. One-way measurements depend on clock synchronization.

To repeat the test on this deployment, run `node scripts/load.js https://krikbuzz-live.charanpendem.workers.dev 60 10` from the project root.

## Run from a fresh clone

Install [Node.js 24 LTS](https://nodejs.org/en/download) (24.13 or newer within major 24). From the folder containing `package.json`, run these commands.

```sh
npm ci
npm test
npm start
```

Open [localhost:3000](http://localhost:3000). The first ball is automatic. The server appends a delivery roughly every 2.4 seconds, even with no connected fans. Stop with Ctrl+C. Restarting uses the same SQLite file. The only shipped match ID is `demo`.

For live AI, an administrator and background push, copy `.env.example` to `.env`, set the values explained in [DEPLOY.md](DEPLOY.md), then restart. Missing provider credentials activate explicit local fallbacks. Never commit `.env` or `data/`.

## Test logins

| Role | How to test |
|---|---|
| Guest | Open the root URL in a private window. The match, scorecard, rewind, leaderboard and questions are public. |
| Fan | Choose **Sign in → Create an account**. Use a unique address, e.g. a fresh alias of your email, and a new password of 8–128 characters. No verification email is sent. Use the same details for login. |
| Admin | The operator sets `ADMIN_EMAIL` and a unique `ADMIN_PASSWORD` of 16–128 characters before startup. Use a new address, then **Sign in** or call login. There is no shared admin password. |
| Automated | `npm test` provisions isolated temporary accounts and random passwords, including admin. It removes the databases afterward. |

## Feature status

| Requirement | Implementation and dependencies |
|---|---|
| M1 · Access | Salted scrypt hashes, random expiring bearer tokens, database roles and admin-only simulation. |
| M2 · Scoring | Per-ball ledger with permanent sequence numbers, wides, wickets, rotating strike, six legal balls per over, chase and match rollover. |
| M3 · Realtime | Native WebSocket client and `ws` server, ordered replay, heartbeat, reconnect backoff and bounded replay pages. See measurements below. |
| M4 · Predictions | One pick per fan per over in each game. Transactional lock, adjacent scoring, personal history and cumulative top 100. |
| M5 · Fan chat | Persistent history, five posts per rolling ten seconds, broadcast, lexical moderation plus model review when configured. |
| M6 · AI | Constrained model editing, recorded-fact answers with a sequence cutoff, explicit refusals. Requires a compatible API key and quota. Local mode uses templates, matching and lexical filters. |
| M7 · UX | Responsive layout, keyboard controls, screen-reader labels, focus indicators, loading, empty, offline and error states. |
| G1 · Two hubs | Redis pub/sub plus a common local WAL database. Docker Compose is a single-host topology. The simpler Render Blueprint uses one process. |
| G2 · Recap | Three recorded highlights per completed innings. A model selects highlights when configured. |
| Bonus | Service worker and last scorecard cache, voice input via supported browser speech recognition, opt-in Web Push with persisted VAPID keys. Browser permissions, HTTPS and `PUSH_CONTACT` are needed for full functionality. |

## Exercise the contract

Run `npm run check` for a self-contained 60-client test with temporary storage. To exercise a **running server you control**, run `npm run load -- http://localhost:3000 60 10`. Replace the origin with your public HTTPS root after deployment. Read [TESTING.md](TESTING.md) for interpretation.

All bodies are JSON. Prefix match routes below with `/api/matches/demo`. Use `Authorization: Bearer <token>` for signed-in actions.

| Method and path | Request and response |
|---|---|
| GET `/api/health` | `{"status":"ok"}` when the simulator is healthy |
| POST `/api/auth/signup` | `{email,password,name}` → `{token,user}`. Signup always creates a fan. |
| POST `/api/auth/login` | `{email,password}` → `{token,user}` |
| GET `/api/matches` | `{matches:[{id,seq,score,innings,over,round,nextPrediction,...}]}` |
| GET `/balls?since=42` | `{balls:[...]}`, every stored delivery strictly after 42 as of request start |
| POST `/predictions` | Fan. `{innings,over,bucket}`. Optional `round` prevents stale picks. Read `nextPrediction` first. Valid buckets are `0-5`, `6-10` and `11+`. |
| GET `/leaderboard` | `{leaderboard:[{userId,name,points,played,exact}]}` |
| POST `/chat` | Fan. `{text}` → stored message. Abuse returns 422. A sixth post in ten seconds returns 429. |
| POST `/ask` | `{question}` → `{answer}` with `seq` and `source` on supported answers. Optional `atSeq` enables historical questions. |
| POST `/simulate` | Admin only. Accepts `{}` and immediately commits a server-generated delivery. |

The socket URL is `/ws?matchId=demo&since=42` on the same host. Use `wss://` for HTTPS. Each delivery is a separate `{"type":"ball","seq":43,...}` frame. Other frame types include `commentary`, `summary`, `leaderboard` and `chat`. Advance your cursor only on ball frames. See [ARCHITECTURE.md](ARCHITECTURE.md) for the full schema.

Extra routes include `GET /api/status`, `GET /api/auth/me`, `POST /api/auth/logout`, and match-scoped `GET /state`, `GET /predictions`, `GET /chat` and `POST` or `DELETE /push`. Unauthorized requests receive 401, forbidden roles 403, missing matches 404, bad inputs 400 and duplicate or closed picks 409.

## AI usage log

| Use | What the tool does | Verification |
|---|---|---|
| Development | OpenAI Codex generated the implementation, tests, documentation and deployment configuration with the project brief. The stadium artwork is AI-generated. | Review all changes, run the suite and complete the walkthrough before submission. Record subsequent assistance here. |
| Cloudflare port | OpenAI Codex adapted storage, Workers AI, WebSockets, notifications and the Windows deployment path. | The local emulator exercises 60 clients, ordered recovery, restart, chat and auth. Verify real inference, notifications, timing and capacity after deployment. |
| AI recovery | OpenAI Codex added a second Workers AI model and sanitized failure categories after a production status check showed a failure. | Test doubles exercise capacity errors, timeouts, invalid output and quota limits. Inspect the deployed status and the source of actual answers separately. |
| Commentary | A configured model selects one of three one-line renderings constructed only from this delivery. | An allowed key is required. A stored local line is ready on every ball, even during provider failures. |
| Ask | A parser permits supported questions. The model decides whether to include a related recorded fact. | The server renders the answer from recomputed statistics. No model-generated number is displayed. |
| Chat | A lexical pass blocks explicit abuse, then the model classifies remaining text. | A blocked message is never stored or sent. Provider outages use the weaker lexical filter. |
| Innings | The model drops one of four candidate facts to produce three highlights. | Candidates use stored totals, boundaries, wicket and over data. Three local highlights are immediately available. |

Only the server calls the provider. The model can receive chat text, supported questions and relevant simulated match facts. Do not put private data in chat. Speech recognition can use the browser vendor’s service. Font and icon licenses are in [THIRD-PARTY.txt](THIRD-PARTY.txt).
