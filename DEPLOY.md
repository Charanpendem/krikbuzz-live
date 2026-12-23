# First deployment on Windows

The project needs a public repository URL and a separate public web service URL. A static host cannot run the simulator. The supplied [Render Blueprint](https://render.com/docs/infrastructure-as-code) creates **paid resources** in Singapore. Nothing in this guide buys them for you. Review all charges first.

## 1. Open the project

1. Install [Node.js 24 LTS](https://nodejs.org/en/download) and [GitHub Desktop](https://desktop.github.com/download/). Create a [GitHub account](https://github.com/signup) if necessary. Sign in to GitHub Desktop.
2. Right-click the project ZIP, select **Extract All**, and open the inner `krikbuzz-live` folder that contains `package.json`, `server`, `public` and `README.md`. Leave the hidden `.git` folder in place.
3. In File Explorer click the address bar, type `cmd` and press Enter. This opens Command Prompt in the project folder. Run each line separately.

```bat
node --version
npm ci
npm test
npm start
```

Use [http://localhost:3000](http://localhost:3000). Leave this window open while testing. Ctrl+C stops the local copy. If Windows cannot find `npm`, reopen Command Prompt after installing Node. If it cannot find `package.json`, you opened the wrong folder.

## 2. Publish with GitHub Desktop

1. Select **File → Add local repository**. Choose the folder containing `package.json`. Open **History**. It should show the original build commits.
2. If your extractor lost the hidden `.git` folder, extract the original ZIP again with Windows **Extract All**. If you have only a plain source copy, use Desktop's **create a repository** link for the existing folder and commit the reviewed files. That fallback creates new history.
3. Open **Changes**. Never upload `.env`, `data/`, a SQLite file, keys, real passwords or `node_modules/`. The tracked `.env.example` contains empty secret fields. If a real credential ever enters Git, revoke it at the provider immediately and clean history before publishing.
4. Click **Publish repository**. Choose your personal account, name it `krikbuzz-live` and clear **Keep this code private**. Publish. Open **Repository → View on GitHub**. Copy the root URL and check it in an incognito window. Reference the [GitHub Desktop instructions](https://docs.github.com/en/desktop/adding-and-cloning-repositories/adding-an-existing-project-to-github-using-github-desktop).
5. Initial build commits use a generic project identity and their real timestamps. Configure your own identity under **File → Options → Git** for future work. After each meaningful change, run tests, review the diff in **Changes**, type an accurate summary, **Commit to main**, then **Push origin**. A commit is a saved version. A push uploads it. The event asks for activity across its days. Never backdate commits.

## 3. Prepare the secrets

Create a separate API key in [OpenRouter](https://openrouter.ai/settings/keys). Check the [selected model](https://openrouter.ai/openai/gpt-4.1-nano) is available, fund the account if needed and choose an affordable spending cap. Every scheduled ball attempts one model request, about **36,000 per day** at a 2.4-second interval, plus moderation, questions and summaries. A small free quota may run out quickly. Monitor usage and compare actual costs after the first hour. If the cap is hit, scores continue with local fallbacks and the AI requirement may lose credit.

| Setting | Value to enter |
|---|---|
| `ADMIN_EMAIL` | An operator-controlled address that has never signed up as a fan |
| `ADMIN_PASSWORD` | Unique private password of 16–128 characters, unrelated to email or GitHub passwords |
| `LLM_API_KEY` | Key from the model provider, never placed in public code |
| `PUSH_CONTACT` | `mailto:` followed by your operator contact email, e.g. `mailto:operator@example.org` with your real address substituted |

For local tests only, use `copy .env.example .env` in Command Prompt, edit `.env` in a text editor and restart. Keep production secrets solely in the hosting dashboard. Do not put secrets in chat, screenshots or your README.

## 4. Deploy the public server

1. Log in at [dashboard.render.com](https://dashboard.render.com) and connect only the GitHub repository you want to deploy.
2. Select **New → Blueprint**, connect the public repo and choose branch `main`. Leave the Blueprint path at `render.yaml`. Name the Blueprint. If the service name conflicts, edit the service name in `render.yaml`, commit and push the change before retrying.
3. Fill the four prompts above. Review the paid Starter web service, Singapore, one instance and the 5 GB disk mounted at `/var/data`. The server writes to `DATA_DIR=/var/data`. Review cost and deploy only if you accept it. The [free tier](https://render.com/docs/free) can sleep and cannot attach this [persistent disk](https://render.com/docs/disks).
4. Click **Deploy Blueprint**, wait for **Live**, then copy the exact HTTPS root URL shown on the service. It must work without any hosting-account login. The same server handles [WebSockets](https://render.com/docs/websocket) on `/ws`. Never submit localhost, a dashboard link, an API endpoint or the ZIP as your live link.
5. If creating a web service manually, use Node 24.24.0, `npm ci --omit=dev` as build, `npm start` as start, `/api/health` as the health path, the disk and all environment values from `render.yaml`. Do not override the host's PORT.
6. The Blueprint disables automatic app deployments. For an intentional update, push your tested changes, wait for CI, then use **Manual Deploy → Deploy latest commit** on the service. A disk-backed restart can interrupt sockets briefly. Changes to the Blueprint itself can update resources. Avoid changes during judging.

## 5. Prove it works before locking links

Replace the sample domain below with your actual service URL. Run in the project folder.

```bat
npm run load -- https://YOUR-SERVICE.onrender.com 60 10
```

Check health returns `{"status":"ok"}`. On `/api/status` confirm `seq` advances, `ai.configured` is true, `ai.lastSuccess` becomes a recent timestamp and `push` is true. `redis.connected` is expected to be false on the one-process Blueprint. If model calls fail, check the key, quota, model ID and URL. A compatible alternative should expose `/chat/completions` relative to `LLM_BASE_URL` and accept non-streaming chat completions.

Complete the [incognito checklist](TESTING.md). Ensure the URL does not require a preview password. Keep hosting, disk, AI credits and billing active through the entire judging period ending 31 January 2027. Monitor `/api/health` externally and alert on non-200 responses. Watch disk usage, request errors and provider credit. Verify backups and test recovery before submission. The simulator resumes from the last persisted ball after a restart. It cannot produce deliveries while its host is unavailable.

## Optional two-hub setup

On one machine with Docker Compose installed, stop the ordinary server, then run `docker compose up --build -d`. Nginx listens on port 3000. Both Node containers share one named local data volume and use a dedicated Redis service. Visit `/api/status` and run the same load test. Use `docker compose logs -f` to inspect logs and `docker compose down` to stop without deleting the data volume. Use HTTPS termination for a public installation. Do not use multiple independent disks with the same Redis channel. This topology is separate from the single-instance Blueprint.
