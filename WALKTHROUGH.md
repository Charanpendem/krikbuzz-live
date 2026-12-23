# Walkthrough and submission

The form shown in the brief closes **27 December 2026, 11:59 PM IST**. The two URLs lock when submitted. Check the live event page again before submission.

## Three-line draft

Adapt this to the features you actually deploy and understand. It fits the 600-character field.

```text
Krikbuzz Live streams a simulated T20 with predictions, chat and Match Rewind, where fans can ask questions at an earlier ball.
Node.js, SQLite and WebSockets keep delivery order intact. The model works with verified match facts and runs off the scoring path.
Next I would scale replay with regional hubs, a replicated event log and reconnect-storm tests.
```

## A 20-minute rehearsal

| Time | Demonstrate | File to open |
|---|---|---|
| 0–3 min | Public URL in a fresh window. Watch runs, wickets, legal balls and strike. | `server/game.js`, `public/cricket.js` |
| 3–6 min | Rewind, ask about an earlier ball, check the answer against the scorecard and jump to live. | `public/app.js`, `server/routes.js` |
| 6–9 min | Disable the network briefly. Explain the last accepted sequence and catch-up. | `edge/worker.js` or `server/hub.js` |
| 9–12 min | Submit a pick, show locking, the graded result and the SQL key. | `server/match-store.js` |
| 12–15 min | Demonstrate signup, a fan's 403 on simulation, rate limits and a blocked message. | `server/auth.js`, `test/contract.test.js` |
| 15–18 min | Compare an answer with an unsupported question, then explain a provider timeout. | `server/ai.js`, `test/provider.test.js` |
| 18–20 min | Show results from the actual host. Explain where a single process first saturates. | `scripts/load.js`, `ARCHITECTURE.md` |

## Explain these in your own words

**How does a fan recover missed deliveries?**

If the last accepted sequence was 40, the next connection asks for everything after 40. The server walks the log in order. New arrivals extend the end of that log while a client catches up. The browser ignores duplicates and reconnects if it sees a gap. Only ball messages move the cursor. A commentary correction changes the text attached to its original ball.

**How do you know the AI did not invent a score?**

At a selected replay point the server reads that game and discards later deliveries before calculating statistics. The model may choose an allowed presentation, and only the server can write numbers into the answer. Unrecognized questions get a refusal. In a local demonstration the batter had 18 at ball 20 when the live card already showed 19. The historical question still returned 18. Your simulated match will produce different numbers.

**Can a last-second prediction win a race with the first ball?**

The write lock serializes the two operations. If the pick is first it is legal. If even a wide is first, the new over is already locked. A database primary key prevents two picks for the same fan, game, innings and over. Scoring and the last ball of an over commit together.

**What happens if the provider goes down?**

The score and the local factual commentary are already durable. Model selection times out and the fan still gets the ball. A local filter continues to reject common abuse, but has less coverage than the provider. Monitor the model status and restore quota promptly.

**What will fail at 100,000 people?**

Start with the largest burst. A 500-byte event to 100,000 fans is roughly 50 MB before protocol overhead. Socket memory, egress, event-loop time and simultaneous reconnects put pressure on one process. A rush of prediction writes can saturate SQLite. Describe regional hubs, durable replay, partitioning by match and centralized transactional storage. Do not claim those changes were load-tested here.

## Before ticking the declaration

Read and run the code. Change a rule locally, see a test fail and explain why. Restore the rule and rerun tests. Review the AI usage log and document your own contributions. Use genuine commits on the days you actually work. This package does not establish five days of work. Only attest to authorship and understanding if the declaration is true for you and consistent with event rules.
