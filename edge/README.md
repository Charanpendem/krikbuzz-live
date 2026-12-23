# Deploy Krikbuzz to Cloudflare

This option serves the same public UI, HTTP endpoints and WebSocket feed from a workers.dev address. It uses the Workers Free plan, one SQLite-backed Durable Object, scheduled alarms and the built-in Workers AI binding. You can leave your PC off after deployment. Keep the account on Free. There is no uptime or latency guarantee.

## Windows Command Prompt

From the GitHub project root with Node 24, install the root dependencies once with `npm ci` if you have not already done so. Then run each line separately.

```cmd
cd edge
npm ci
npm test
npm run login
npm run deploy
```

Skip login if you already authorized Wrangler. The login command asks for account read, user read, Workers Scripts and Workers AI access. Accept only on the Cloudflare dashboard. If asked to register a free workers.dev name, use a unique public handle. Use the final HTTPS URL printed by Wrangler. Do not add a paid domain, select a paid plan, create a D1 database or upload the public folder separately.

The deploy command creates a random admin login on the first run, stores it locally at `%USERPROFILE%\.krikbuzz-live\cloudflare-admin.json` and submits only those two fields as Worker secrets. Keep this file private and back it up securely. Do not post screenshots of it or paste its contents into the repository. Reuse it for subsequent deployments. An operator can set a new random password in this private file and deploy again. Existing admin sessions for that address are revoked on rotation. A new machine without the file generates a new identity. Public signups always create fans. There is no shared test admin.

The Cloudflare database starts empty. The first API call starts the simulator. Cloudflare also schedules a ten-minute recovery check. Keep the account, Worker name, class name, migration history and object name unchanged for future releases. GitHub pushes run checks. Redeploy from this folder after changes. Do not delete the Worker or change its Durable Object namespace. Local tests use independent databases.

## Verify before submitting

1. Open the HTTPS root in an incognito window. Check the score moves after the initial load. Visit `/api/health` and verify the status is ok. Compare `/api/matches` twice several seconds apart. The sequence must increase.
2. Sign up as a fan, make a prediction, chat and use Ask. Test Match Rewind and reconnect with DevTools offline mode. For push, use an ordinary HTTPS window with notification permission. Voice input requires a supported browser and microphone permission.
3. Visit `/api/status` after a few deliveries. Check for a recent `ai.lastSuccess` timestamp. A configured binding alone does not establish that the model answered. Check an answer's source and try an unrelated question. The local emulator skips live inference, and the test uses a fake model to verify the output filter.
4. From the edge folder, replace the example URL below with your own. Use a clock synced with internet time. The load tool fails on missing or out-of-order deliveries, maximum latency of a second or more, or a ball interval above three seconds.

```cmd
node ..\scripts\load.js https://krikbuzz-live.YOUR-HANDLE.workers.dev 60 10
```

5. Commit the changes with GitHub Desktop and push to main. Check GitHub Actions, open both links signed out and submit the root URL. Test again the next day and periodically until 31 January 2027. Monitor the Workers, Durable Objects and Workers AI dashboards. If a quota is exhausted the app can lose functionality or stop until reset. The load test exercises your own deployment and does not guarantee future performance.

## How it works

Each alarm targets a 2.4-second interval. An active connection adds a short local timer, and both paths check the last committed timestamp. One object owns the sequence for demo. Each round has one compact SQLite row keyed by its first sequence. The server appends a packed delivery in the same transaction as pick settlement. On reconnect, each client gets the remainder of the matching round, then successive rounds in order. Its cursor reaches the current head before direct broadcasts resume. The HTTP stream stops at a fixed head. Start live viewers with the state endpoint and the most recent sequence. Asking for all history since zero can eventually mean hundreds of megabytes.

IBM Granite on Workers AI selects a key from grounded choices. If a model is unavailable, GLM-4.7-Flash can select from the same keys within the remaining time budget or on a later request. Both share the same account quota. Identical sets of commentary options reuse a selection for up to 15 minutes. A new delivery is broadcast immediately, with a deterministic fallback while waiting. A valid model result is saved and broadcast in a separate frame. Chat and Q&A send the supplied text to the model, never credentials. Quota exhaustion or an invalid response leaves the deterministic line, lexical moderation and recorded facts in place. PushForge builds Web Push payloads, with automatic VAPID key provisioning and the repository URL as contact. Use the Node Compose deployment for the Redis two-hub demonstration.

At 2.4 seconds, a full day is about 36,000 balls. Saving each ball plus one alarm costs about 72,000 base row writes a day. Other writes include commentary cache misses, summaries, users, chat, picks and sessions. Traffic can exceed the free plan. The free plan currently allows 100,000 row writes, five million rows read and 100,000 Durable Object requests a day. The object has a 1 GB limit. Workers AI has a separate 10,000-neuron daily allowance. There is no automatic history deletion. Watch actual usage. The single object and outbound socket queues are bottlenecks at large audiences.

Official references include [Workers Free](https://www.cloudflare.com/products/workers/), [Durable Object pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/), [storage limits](https://developers.cloudflare.com/durable-objects/platform/limits/), [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) and [Granite](https://developers.cloudflare.com/workers-ai/models/granite-4.0-h-micro/).


## Check AI recovery

From the edge folder, run `node check-ai.js` to sample the public deployment or pass the HTTPS root as a command-line argument. The script waits up to about five and a half minutes for a running match to report the new timeout settings. This accommodates [Cloudflare's deferred updates](https://developers.cloudflare.com/durable-objects/deployments/durable-objects-code-updates/). It checks commentary and asks for the score at the last sampled delivery. It re-reads those same deliveries to allow asynchronous commentary to settle. The free local paths and cached lines keep the UI responsive, so test for a model response separately.

Open `/api/status`. The `ai.configured` flag means the binding is present. A non-null `ai.lastSuccess` records the last accepted model choice in this object instance. `lastModel` identifies the model. Check `models[].lastError` for a sanitized category and a Cloudflare code when available. These timestamps reset on restart. A past failure can coexist with a more recent success.

- If both models are available, Ask gives Granite up to four seconds to answer and gives GLM the remainder of an eight-second deadline for the same question. If only one model is available it gets the full deadline. Both use the same verified facts, pinned to the requested delivery. A timeout pauses that model for eight seconds. Local answers are still returned if neither model supplies an accepted choice. Ball broadcasts never await Ask.
- `lastError.operation` identifies the affected feature. A commentary or chat request can time out while Ask succeeds. The source on the individual answer tells you what served that question. `lastModel` reports the most recent successful choice across all features. Cached commentary counts toward `modelLines`.
- An account-wide quota or access problem affects both models. Check Workers AI usage and account status in the Cloudflare dashboard. The free daily allowance resets at 00:00 UTC, or 05:30 IST.
- `invalid_selection` means the model output was discarded. Only an allowed key is accepted.
- Check actual commentary in `/api/matches/demo/state` and a supported question via POST to `/api/matches/demo/ask`. A source of `model` means a validated model selection was used, including cached selections for identical commentary options. A source of `local` identifies a deterministic answer. A refusal may omit the source.

[Workers AI error codes](https://developers.cloudflare.com/workers-ai/platform/errors/) · [GLM-4.7-Flash](https://developers.cloudflare.com/workers-ai/models/glm-4.7-flash/)
