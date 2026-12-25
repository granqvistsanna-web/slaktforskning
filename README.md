# Släktforskning

En agent på Claude Managed Agents som släktforskar på egen hand i öppna källor och skriver en rapport med källor.

- `agent/prompt.md`: agentens instruktioner.
- `worker/setup.mjs`: skapar agenten och miljön (vilka sajter den når). Kör igen efter ändringar.
- `worker/src/index.js`: Cloudflare Worker som håller API-nyckeln, lösenordet och släktboken (i KV, aldrig i repot).
- `worker/src/book.js`: hur agentens fynd läggs in i släktboken. Test: `node worker/book.test.mjs`.
- `docs/index.html`: sidan (GitHub Pages från `docs/`).
- Fliken Karta visar en färdig kartsida som ligger i KV under nyckeln `map` (släktdatan finns i sidan, så den får aldrig in i repot). Byt ut den med `npx wrangler kv key put map --path <fil> --namespace-id <id> --remote`.

## Kom igång

```bash
cd worker && npm install
ANTHROPIC_API_KEY=sk-ant-... node setup.mjs        # skriver ut AGENT_ID och ENVIRONMENT_ID
```

Lägg in ID:na i `worker/wrangler.toml`, och sedan:

```bash
npx wrangler secret put ANTHROPIC_API_KEY
npx wrangler secret put PASSWORD
npx wrangler deploy
```

Varje körning har ett kostnadstak (1–50 USD) som väljs på sidan.
