// Mellanhand mellan sidan och Managed Agents. Håller API-nyckeln och lösenordet.
import Anthropic from "@anthropic-ai/sdk";

const RUBRIC = `- rapport.md finns i /mnt/session/outputs/ och är skriven på svenska.
- Rapporten har delarna Sammanfattning, Personer, Släktträd, Källor och belägg samt Luckor och nästa steg.
- Personer-tabellen har en rad per person med född, död, föräldrar, säkerhet och källa.
- Varje uppgift om en person har en länk eller arkivreferens som stöder den.
- Uppgifter från släktträd (Geni, MyHeritage, WikiTree med flera) är märkta som andrahandsuppgifter eller bekräftade mot en primärkälla.
- Kopplingar mellan personer anger säkerhet, och osäkra kopplingar står som osäkra.
- Luckor och nästa steg nämner konkreta källor att söka i (arkiv, volym eller register).`;

export default {
  async fetch(req, env) {
    const cors = {
      "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN,
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
    };
    const json = (body, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    if (!env.PASSWORD || req.headers.get("Authorization") !== `Bearer ${env.PASSWORD}`) return json({ error: "Fel lösenord" }, 401);

    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
    const [, route, id] = new URL(req.url).pathname.split("/");

    try {
      if (req.method === "POST" && route === "start") {
        const { question, budgetUsd } = await req.json();
        if (!question?.trim()) return json({ error: "Skriv vad agenten ska forska om" }, 400);
        const dollars = Math.min(Math.max(Math.round(Number(budgetUsd) || 5), 1), 50);
        const session = await client.beta.sessions.create({
          agent: env.AGENT_ID,
          environment_id: env.ENVIRONMENT_ID,
          title: question.slice(0, 80),
          async_tools: { type: "enabled" },
          budget: { type: "limit", max_list_cost: { amount: String(dollars * 100), currency: "USD" } },
          initial_events: [{
            type: "user.define_outcome",
            description: question,
            rubric: { type: "text", content: RUBRIC },
            max_iterations: 3,
          }],
        });
        return json({ id: session.id });
      }

      if (req.method === "GET" && route === "session" && id) {
        const session = await client.beta.sessions.retrieve(id);
        const log = [];
        let stop = null;
        for await (const e of client.beta.sessions.events.list(id)) {
          if (e.type === "agent.tool_use" && e.name === "web_search") log.push({ kind: "search", text: e.input?.query });
          else if (e.type === "agent.tool_use" && e.name === "web_fetch") log.push({ kind: "read", text: e.input?.url });
          else if (e.type === "agent.message") log.push({ kind: "message", text: e.content.filter((b) => b.type === "text").map((b) => b.text).join("\n") });
          else if (e.type === "span.outcome_evaluation_end") log.push({ kind: "grade", text: `Granskning ${e.iteration + 1}: ${e.result}` });
          else if (e.type === "session.status_idle") stop = e.stop_reason.type;
          else if (e.type === "session.status_running") stop = null;
        }
        const cents = Number(session.usage.list_cost?.amount ?? 0);
        return json({ status: session.status, stop, cost: cents / 100, log });
      }

      if (req.method === "GET" && route === "report" && id) {
        const files = await client.beta.files.list({ scope_id: id, betas: ["managed-agents-2026-04-01"] });
        const file = files.data.find((f) => f.downloadable && f.filename.endsWith("rapport.md"));
        if (!file) return json({ error: "Ingen rapport än" }, 404);
        const text = await (await client.beta.files.download(file.id)).text();
        return new Response(text, { headers: { ...cors, "Content-Type": "text/markdown; charset=utf-8" } });
      }

      return json({ error: "Okänd väg" }, 404);
    } catch (err) {
      return json({ error: err.message }, err.status ?? 500);
    }
  },
};
