# Test record and release checks

## Local results · 23 December 2026

A clean export of commit `694b56b` was installed with `npm ci` and run on Linux, Node 24.24.0. All 11 tests passed. The provider test uses a controlled local HTTP double. Load results below are local loopback numbers from a short run, with no external LLM configured.

| Topology | Clients | Live deliveries per fan | Received | p95 | Slowest | Longest ball interval | Reconnect |
|---|---:|---:|---:|---:|---:|---:|---|
| One hub | 60 | 10 | 600/600 | 18 ms | 26 ms | 2,479 ms | Ordered plus next live ball |
| Two hubs, real Redis 6.2.14 | 60 | 10 | 600/600 | 8 ms | 15 ms | 2,419 ms | Ordered plus next live ball |

The second run used two separate HTTP/WebSocket listeners in one Node test process, two SQLite connections to the same file and two Redis clients per hub. Half the fans connected to each listener. One hub recorded 13 remote events. The test asserts that both connections are healthy and at least one event arrived over Redis. Short runs do not establish which topology is faster. The Docker stack and a paid public host were not launched here.

`npm run check` starts an isolated temporary match, measures ten live deliveries per client after all handshakes and checks sequence continuity throughout. The extra reconnect starts three balls behind. It compares the socket with `GET /balls?since=...` and waits for a fresh ball as well. The script fails on missing, duplicated or reordered deliveries, a measured delay of 1,000 ms or more, or a gap above 3,000 ms. The measured delay uses `Date.now() - createdAt`. Synchronize clocks before testing across machines. A remote result includes network and client scheduling delay.

## Repeatable commands

```sh
npm ci
npm test
npm run check
```

For two hubs use a **dedicated** Redis instance. Start Redis first, set `REDIS_URL` in the shell and run `npm run check`. On Windows PowerShell an example for local Redis is `$env:REDIS_URL="redis://127.0.0.1:6379"`. Do not point an isolated test at a production channel.

For a service you own, replace the example with the exact public origin.

```sh
npm run load -- https://YOUR-SERVICE.onrender.com 60 10
```

For a longer rehearsal, change the final 10 to 100. Watch server CPU, memory, disk, socket errors and AI quota. The script only reads the public match and opens sockets. Do not run it against other people's hosts.

## What the suite covers

- `test/game.test.js` covers strike changes, wides, a wicket, innings and game transitions, a tied game, run buckets, refusal and moderation.
- `test/contract.test.js` covers auth, forged roles, admin boundaries, restart persistence, competing duplicate picks, locking on a wide, grading, chat, rate limits, rewind questions, invalid push hosts and multi-page replay across a game boundary.
- `test/provider.test.js` delays a simulated model while two ball frames arrive, then exercises amendment, blocking, recap and rejection of invented data.
- Browser checks covered a live scoreboard, historical Q&A, replay navigation, the scorecard and prediction layout at phone widths 360, 390 and 480 pixels. Desktop and phone screens were checked on a local Chromium preview.

## Verify on the actual host

1. Open the site in a private window and a second browser. Scores should change together within three seconds without signing in. Compare the increasing sequence on `/api/status`.
2. Create a fan, log out and sign in again. Choose a bucket. Verify the second submission is locked. Wait until the predicted over finishes, then check personal points and the leaderboard.
3. Post a friendly message in one tab. Observe it in the other. A message containing “you idiot” should receive 422. Check the fifth allowed post and the sixth rejected within ten seconds.
4. Ask “Who is the top scorer?” and compare the scorecard. Ask about tomorrow’s weather and expect a refusal. Drag Match Rewind to an earlier delivery, select **Ask at this ball** and compare its evidence number with the earlier score. Return to live.
5. Check `/api/status` for model successes and inspect a few *previous* ball records for `source: "model"`. Configuration alone is insufficient. Inspect the provider dashboard for failures and credits.
6. After the first successful online visit, reload once. Use DevTools Network → Offline, reload and open Scorecard. Re-enable network. Also try a real connection loss for ten seconds without a reload and verify the catch-up message.
7. Use a normal browser window on a compatible device for notification and microphone permissions. Turn on alerts, close the match tab and wait for a simulated wicket. Try the microphone in Ask. Some browsers and private sessions disable these features.
8. Restart once before submission. Confirm the old sequence, account and predictions survive. Then run the public load command. Record the public date, URL, topology, sample and result separately. Keep provider and host alerts enabled.

Real provider latency, production TLS and proxy behavior, OS push delivery, microphone input, offline reload on the target device and continuous uptime through 31 January have to be checked after deployment.
