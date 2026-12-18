// Mellanhand mellan sidan och Managed Agents. Håller API-nyckeln, lösenordet och släktboken.
import Anthropic from "@anthropic-ai/sdk";
import { emptyBook, merge } from "./book.js";

const RUBRIC = `- rapport.md finns i /mnt/session/outputs/ och är skriven på svenska.
- Rapporten har delarna Sammanfattning, Personer, Släktträd, Källor och belägg samt Luckor och nästa steg.
- Varje uppgift om en person har en länk eller arkivreferens som stöder den.
- Uppgifter från släktträd (Geni, MyHeritage, WikiTree med flera) är märkta som andrahandsuppgifter eller bekräftade mot en primärkälla.
- Kopplingar mellan personer anger säkerhet, och osäkra kopplingar står som osäkra.
- Luckor och nästa steg nämner konkreta källor att söka i (arkiv, volym eller register).
- personer.json finns i /mnt/session/outputs/, är giltig JSON med fälten utgangspunkt och personer, och följer formatet i uppdraget.
- Personer som redan fanns i släktboken har kvar sina id, och föräldrar anges med id som finns i personer.json eller i släktboken.`;

const FORMAT = `Viktigt om kostnaden: körningen har ett kostnadstak och stoppas mitt i när det nås. Skriv därför rapport.md och personer.json så fort du har ditt första fynd, och uppdatera båda filerna efter varje nytt fynd. Det som inte står i filerna när taket nås går förlorat. Håll sökningarna fokuserade på uppdraget.

Utöver rapport.md skriver du /mnt/session/outputs/personer.json:

{"utgangspunkt": "<id för personen uppdraget utgår från>", "personer": [ ... ]}

Ta med varje person du hittat eller har ny information om. En person ser ut så här:
{"id": "anders-persson-1823", "namn": "Anders Persson", "kon": "m", "fodd": {"datum": "1823-04-12", "ort": "Tuna, Kalmar län"}, "dod": {"datum": "1890", "ort": null}, "foraldrar": ["per-andersson-1795", "stina-nilsdotter-1798"], "sakerhet": "stark", "kallor": [{"titel": "Husförhörslängd Tuna AI:12 s. 34", "url": "https://...", "referens": "SE/VALA/..."}], "anteckning": "Kort om vad som är osäkert."}

- id: återanvänd id för personer som redan finns i släktboken. Nya personer får id som förnamn-efternamn-födelseår, gemener, utan å, ä och ö.
- kon: "k", "m" eller null. Datum som "1823-04-12", "1823-04" eller "1823". Okänt är null.
- foraldrar: id för personens mor och far (högst två).
- sakerhet: "verifierad" (sedd i originalkälla), "stark" (flera oberoende källor stämmer), "mojlig" (en källa eller bara släktträd) eller "motstridig" (källorna går isär).
- Skriv aldrig över en uppgift i släktboken med en sämre belagd uppgift.`;

export default {
  async fetch(req, env) {
    const cors = {
      "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN,
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Allow-Methods": "GET, POST, DELETE",
    };
    const json = (body, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    const pass = env.PASSWORD?.trim();
    if (!pass || req.headers.get("Authorization")?.trim() !== `Bearer ${pass}`) return json({ error: "Fel lösenord" }, 401);

    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
    const [, route, id] = new URL(req.url).pathname.split("/").map(decodeURIComponent);
    const load = async () => (await env.BOOK.get("book", "json")) ?? emptyBook();
    const save = (book) => env.BOOK.put("book", JSON.stringify(book));
    const outputFile = async (sessionId, name) => {
      const files = await client.beta.files.list({ scope_id: sessionId, betas: ["managed-agents-2026-04-01"] });
      const file = files.data.find((f) => f.downloadable && f.filename.endsWith(name));
      return file ? (await client.beta.files.download(file.id)).text() : null;
    };

    try {
      if (req.method === "GET" && route === "book") return json(await load());

      if (req.method === "POST" && route === "root" && id) {
        const book = await load();
        if (!book.persons[id]) return json({ error: "Okänd person" }, 404);
        book.root = id;
        await save(book);
        return json(book);
      }

      if (req.method === "DELETE" && route === "person" && id) {
        const book = await load();
        delete book.persons[id];
        for (const p of Object.values(book.persons)) p.foraldrar = p.foraldrar.filter((f) => f !== id);
        if (book.root === id) book.root = null;
        await save(book);
        return json(book);
      }

      if (req.method === "POST" && route === "start") {
        const { question, budgetUsd } = await req.json();
        if (!question?.trim()) return json({ error: "Skriv vad agenten ska forska om" }, 400);
        const dollars = Math.min(Math.max(Math.round(Number(budgetUsd) || 5), 1), 50);
        const book = await load();
        // Kort version av boken: anteckningar och källor tas bort så att varje tur blir billigare.
        const known = Object.values(book.persons).map(({ fran, anteckning, kallor, ...p }) => ({ ...p, kallor: kallor.length }));
        const session = await client.beta.sessions.create({
          agent: env.AGENT_ID,
          environment_id: env.ENVIRONMENT_ID,
          title: question.slice(0, 80),
          async_tools: { type: "enabled" },
          budget: { type: "limit", max_list_cost: { amount: String(dollars * 100), currency: "USD" } },
          initial_events: [
            {
              type: "user.message",
              content: [{ type: "text", text: `Släktboken hittills (${known.length} personer, utgångspunkt: ${book.root ?? "ingen än"}):\n\n${JSON.stringify(known)}\n\n${FORMAT}` }],
            },
            { type: "user.define_outcome", description: question, rubric: { type: "text", content: RUBRIC }, max_iterations: 3 },
          ],
        });
        book.runs.unshift({ id: session.id, question, date: Date.now(), budget: dollars, merged: false });
        await save(book);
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
        const cost = Number(session.usage.list_cost?.amount ?? 0) / 100;
        const done = session.status === "idle" && !!stop && stop !== "requires_action";

        // Första gången en klar körning hämtas läggs dess personer in i släktboken.
        let result = null;
        if (done) {
          const book = await load();
          const run = book.runs.find((r) => r.id === id);
          if (run && !run.merged) {
            const text = await outputFile(id, "personer.json");
            if (text) {
              try {
                Object.assign(run, merge(book, JSON.parse(text), id));
              } catch {
                run.error = "personer.json gick inte att läsa";
              }
              Object.assign(run, { merged: true, cost, stop });
              await save(book);
            } else if (stop !== "end_turn") {
              Object.assign(run, { merged: true, cost, stop });
              await save(book);
            }
          }
          result = run ?? null;
        }
        return json({ status: session.status, stop, done, cost, log, run: result });
      }

      if (req.method === "GET" && route === "report" && id) {
        const text = await outputFile(id, "rapport.md");
        if (!text) return json({ error: "Ingen rapport än" }, 404);
        return new Response(text, { headers: { ...cors, "Content-Type": "text/markdown; charset=utf-8" } });
      }

      return json({ error: "Okänd väg" }, 404);
    } catch (err) {
      // Fel från Anthropic får aldrig se ut som fel lösenord (401) på sidan.
      const msg = err.status === 401 ? "Anthropic-nyckeln är ogiltig. Sätt ANTHROPIC_API_KEY igen." : err.message;
      return json({ error: msg }, err.status ? 502 : 500);
    }
  },
};
