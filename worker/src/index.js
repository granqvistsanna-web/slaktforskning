// Mellanhand mellan sidan och Managed Agents. Håller API-nyckeln, lösenordet och släktboken.
import Anthropic from "@anthropic-ai/sdk";
import { emptyBook, merge, nextGap, pathTo } from "./book.js";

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

const WEEKLY_USD = 20; // nattjobbets tak per rullande vecka
const NIGHT_RUN_USD = 5; // största budget för en nattkörning
const BETA = ["managed-agents-2026-04-01"];

// Berättelsen: en anfaderslinje från utgångspunkten till vald anfader, ett kapitel per generation.
const STORY_PROMPT = `Du skriver en släktberättelse på svenska för en privat släktbok. Du får en anfaderslinje, från den äldsta anfadern fram till utgångspunkten, med allt släktboken vet om varje person: datum, orter, källor (numrerade per person) och anteckningar.

Skriv ett kapitel per person, äldst först. I fälten person anger du personens id (fältet id), aldrig namnet. Berättelsen visas som ett bildspel, en bild per kapitel, så den ska gå att skumma:
- ingress: en mening, högst 25 ord, som säger vem personen var och vad som utmärker kapitlet.
- punkter: 2–4 belagda nyckelfakta, högst 12 ord var (till exempel "Skomakare i Kungälv", "Gifte sig 1662 med Karin"), med källnummer.
- stycken: högst tre, vart och ett högst tre meningar. Det första börjar i en konkret scen eller ett föremål ur källorna (ett husförhör, en flyttattest, en bouppteckning, ett torp); de andra rör sig mellan det belagda och vad som hände i bygden och tiden (missväxt, emigration, bruk, industri, krig, sjukdomar).
- portratt: på engelska, en kort beskrivning för ett tecknat porträtt: kön, ungefärlig ålder, årtionde, svensk landsbygd eller stad, samhällsklass, kläder och hår som passar tiden och yrket. Inga namn. Bara det du kan sluta dig till från uppgifterna och tiden.

Varje stycke har en typ, och typerna får aldrig blandas i samma stycke:
- "belagt": bara det som står i personens uppgifter och källor. Ange källornas nummer i kallor. Hitta aldrig på datum, orter, yrken eller namn.
- "kontext": allmän historia om orten, länet eller tiden som du är säker på. Inga påståenden om personen själv.
- "gestaltning": inlevelse i hur det kan ha varit. Skriv i möjlighetsform ("kanske", "hon kan ha") så att läsaren aldrig tror att det är belagt.

Låt luckorna synas: säg i texten vad källorna inte berättar (en saknad far, ett namnbyte, ett år utan spår). Samla dem också i fragor som konkreta forskningsfrågor.
För personer märkta "mojlig" eller "motstridig": skriv att uppgiften är osäker.
Utgångspunkten kan vara en levande person: skriv kort om henne eller honom och bara det som står i uppgifterna.
wikipedia: titeln på en svensk Wikipedia-artikel om kapitlets socken, församling eller ort (till exempel "Romelanda socken"), eller null om du inte vet en som finns.
Skriv enkelt och varmt, utan klyschor och utan överdrifter.`;

const STORY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["titel", "inledning", "kapitel", "fragor"],
  properties: {
    titel: { type: "string" },
    inledning: { type: "string" },
    kapitel: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["person", "rubrik", "ingress", "punkter", "wikipedia", "portratt", "stycken"],
        properties: {
          person: { type: "string" },
          rubrik: { type: "string" },
          ingress: { type: "string" },
          punkter: {
            type: "array",
            items: { type: "object", additionalProperties: false, required: ["text", "kallor"], properties: { text: { type: "string" }, kallor: { type: "array", items: { type: "integer" } } } },
          },
          wikipedia: { type: ["string", "null"] },
          portratt: { type: "string" },
          stycken: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["typ", "text", "kallor"],
              properties: {
                typ: { type: "string", enum: ["belagt", "kontext", "gestaltning"] },
                text: { type: "string" },
                kallor: { type: "array", items: { type: "integer" } },
              },
            },
          },
        },
      },
    },
    fragor: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["person", "fraga"], properties: { person: { type: "string" }, fraga: { type: "string" } } },
    },
  },
};

async function writeStory(env, ancestor) {
  const book = await load(env);
  const line = pathTo(book, ancestor);
  if (!line) return null;
  const people = line.reverse().map((id) => {
    const { fran, ...p } = book.persons[id];
    return { ...p, kallor: p.kallor.map((k, i) => ({ nr: i + 1, ...k })) };
  });
  const msg = await client(env).messages
    .stream({
      model: "claude-opus-5-5",
      max_tokens: 32000,
      system: STORY_PROMPT,
      messages: [{ role: "user", content: `Släkten: ${book.titel ?? ""}\n\nAnfaderslinjen, äldst först:\n\n${JSON.stringify(people)}` }],
      output_config: { format: { type: "json_schema", schema: STORY_SCHEMA } },
    })
    .finalMessage();
  const story = { ...JSON.parse(msg.content.find((b) => b.type === "text").text), linje: people.map((p) => p.id), date: Date.now() };
  // Modellen skriver ibland namnet i stället för id: slå upp det, annars kapitlets plats i linjen.
  const toId = (x, i) => (book.persons[x] ? x : people.find((p) => p.namn === x)?.id ?? people[i]?.id ?? x);
  story.kapitel.forEach((k, i) => (k.person = toId(k.person, i)));
  story.fragor.forEach((f) => (f.person = toId(f.person)));
  await env.BOOK.put("story", JSON.stringify(story));
  return story;
}

// Porträtt: samma kolteckningsstil för alla, ritade av en bildmodell via OpenRouter och sparade i KV.
const PORTRAIT_STYLE = "Charcoal pencil sketch portrait on plain warm off-white paper. Loose, confident hatching, soft smudged shading, visible paper grain, unfinished edges that fade into the paper. Head and shoulders, three-quarter view, centered, calm neutral expression, eyes looking slightly past the viewer. Monochrome charcoal only, no color, no text, no signature, no frame, no border. Square composition with generous empty paper around the figure. An imagined likeness in the style of a 19th century study drawing, not a photograph.";
const PORTRAIT_MODEL = "google/gemini-nano-banana-3";

async function drawPortrait(env, id, description) {
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.OPENROUTER_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: PORTRAIT_MODEL, modalities: ["image", "text"], image_config: { aspect_ratio: "1:1" },
      messages: [{ role: "user", content: `${PORTRAIT_STYLE}\n\nSubject: ${description}` }] }),
  });
  const body = await res.json();
  const url = body.choices?.[0]?.message?.images?.[0]?.image_url?.url;
  if (!url) throw new Error(`Porträttet gick inte att rita: ${body.error?.message ?? res.status}`);
  const [, type, data] = url.match(/^data:([^;]+);base64,(.*)$/);
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  await env.BOOK.put(`portrait:${id}`, bytes, { metadata: { type } });
  return { bytes, type };
}

const client = (env) => new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
const load = async (env) => (await env.BOOK.get("book", "json")) ?? emptyBook();
const save = (env, book) => env.BOOK.put("book", JSON.stringify(book));

async function outputFile(env, sessionId, name) {
  const files = await client(env).beta.files.list({ scope_id: sessionId, betas: BETA });
  const file = files.data.find((f) => f.downloadable && f.filename.endsWith(name));
  return file ? (await client(env).beta.files.download(file.id)).text() : null;
}

async function startRun(env, question, dollars, extra = {}) {
  const book = await load(env);
  // Kort version av boken: anteckningar och källor tas bort så att varje tur blir billigare.
  const known = Object.values(book.persons).map(({ fran, anteckning, kallor, ...p }) => ({ ...p, kallor: kallor.length }));
  const session = await client(env).beta.sessions.create({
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
  book.runs.unshift({ id: session.id, question, date: Date.now(), budget: dollars, merged: false, ...extra });
  await save(env, book);
  return session.id;
}

// Läser körningens status och logg. Första gången en klar körning ses läggs dess personer in i släktboken.
async function checkRun(env, id) {
  const session = await client(env).beta.sessions.retrieve(id);
  const log = [];
  let stop = null;
  for await (const e of client(env).beta.sessions.events.list(id)) {
    if (e.type === "agent.tool_use" && e.name === "web_search") log.push({ kind: "search", text: e.input?.query });
    else if (e.type === "agent.tool_use" && e.name === "web_fetch") log.push({ kind: "read", text: e.input?.url });
    else if (e.type === "agent.message") log.push({ kind: "message", text: e.content.filter((b) => b.type === "text").map((b) => b.text).join("\n") });
    else if (e.type === "span.outcome_evaluation_end") log.push({ kind: "grade", text: `Granskning ${e.iteration + 1}: ${e.result}` });
    else if (e.type === "session.status_idle") stop = e.stop_reason.type;
    else if (e.type === "session.status_running") stop = null;
  }
  const cost = Number(session.usage.list_cost?.amount ?? 0) / 100;
  const done = session.status === "idle" && !!stop && stop !== "requires_action";

  let run = null;
  if (done) {
    const book = await load(env);
    run = book.runs.find((r) => r.id === id) ?? null;
    if (run && !run.merged) {
      const text = await outputFile(env, id, "personer.json");
      if (text) {
        try {
          Object.assign(run, merge(book, JSON.parse(text), id));
        } catch {
          run.error = "personer.json gick inte att läsa";
        }
      }
      // Filerna syns några sekunder efter att agenten är klar; vänta på dem en stund vid end_turn.
      if (text || stop !== "end_turn" || Date.now() - run.date > 3600e3) {
        Object.assign(run, { merged: true, cost, stop });
        await save(env, book);
      }
    }
  }
  return { status: session.status, stop, done, cost, log, run };
}

const weekSpent = (book) => book.runs.filter((r) => r.auto && Date.now() - r.date < 7 * 864e5).reduce((sum, r) => sum + (r.cost ?? r.budget), 0);

// Nattjobbet: läser in klara körningar, och startar sedan nästa lucka om veckans tak tillåter.
async function night(env) {
  for (const r of (await load(env)).runs.filter((r) => !r.merged)) {
    try {
      await checkRun(env, r.id);
    } catch (err) {
      if (Date.now() - r.date > 2 * 864e5) { // en körning som inte går att läsa på två dygn ger upp
        const book = await load(env);
        Object.assign(book.runs.find((x) => x.id === r.id), { merged: true, error: err.message });
        await save(env, book);
      }
    }
  }
  const book = await load(env);
  if (book.runs.some((r) => !r.merged)) return "en körning pågår redan";
  const spent = weekSpent(book);
  const dollars = Math.min(NIGHT_RUN_USD, Math.floor(WEEKLY_USD - spent));
  if (dollars < 2) return `veckans tak nått (${spent.toFixed(2)} USD)`;
  const p = nextGap(book);
  if (!p) return "ingen lucka att forska på";
  const years = [p.fodd?.datum, p.dod?.datum].map((d) => d?.match(/\d{4}/)?.[0]);
  const question = `Forska vidare om ${p.namn} (${years[0] ?? "?"}–${years[1] ?? ""}${p.fodd?.ort ? `, ${p.fodd.ort}` : ""}): hitta föräldrarna i originalkällor och gå så många generationer bakåt som budgeten räcker. Bekräfta samtidigt det som redan står om personen.`;
  await startRun(env, question, dollars, { auto: true, person: p.id });
  return `startade ${p.namn} för ${dollars} USD`;
}

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(night(env).then((msg) => console.log("nattjobb:", msg)));
  },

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

    const [, route, id] = new URL(req.url).pathname.split("/").map(decodeURIComponent);

    try {
      if (req.method === "GET" && route === "book") {
        const book = await load(env);
        return json({ ...book, night: { next: nextGap(book)?.id ?? null, spent: weekSpent(book), limit: WEEKLY_USD } });
      }

      if (route === "portrait" && id) {
        let img = req.method === "GET" && (await env.BOOK.getWithMetadata(`portrait:${id}`, "arrayBuffer"));
        if (req.method === "GET" && !img?.value) return json({ error: "Inget porträtt än" }, 404);
        if (req.method === "POST") {
          const { beskrivning } = await req.json();
          if (!beskrivning) return json({ error: "Beskrivning saknas" }, 400);
          const { bytes, type } = await drawPortrait(env, id, String(beskrivning).slice(0, 600));
          img = { value: bytes, metadata: { type } };
        }
        if (img) return new Response(img.value, { headers: { ...cors, "Content-Type": img.metadata?.type ?? "image/png", "Cache-Control": "private, max-age=86400" } });
      }

      if (req.method === "GET" && route === "story") return json((await env.BOOK.get("story", "json")) ?? {});

      // Kartan är en färdig sida med släktdata i sig. Den ligger därför i KV bakom lösenordet, aldrig i repot.
      if (req.method === "GET" && route === "map") {
        const html = await env.BOOK.get("map");
        return html ? new Response(html, { headers: { ...cors, "Content-Type": "text/html; charset=utf-8" } }) : json({ error: "Ingen karta än" }, 404);
      }

      if (req.method === "POST" && route === "story" && id) {
        const story = await writeStory(env, id);
        return story ? json(story) : json({ error: "Personen finns inte i trädet bakåt från utgångspunkten" }, 404);
      }

      if (req.method === "POST" && route === "root" && id) {
        const book = await load(env);
        if (!book.persons[id]) return json({ error: "Okänd person" }, 404);
        book.root = id;
        await save(env, book);
        return json(book);
      }

      if (req.method === "DELETE" && route === "person" && id) {
        const book = await load(env);
        delete book.persons[id];
        for (const p of Object.values(book.persons)) p.foraldrar = p.foraldrar.filter((f) => f !== id);
        if (book.root === id) book.root = null;
        await save(env, book);
        return json(book);
      }

      if (req.method === "POST" && route === "start") {
        const { question, budgetUsd } = await req.json();
        if (!question?.trim()) return json({ error: "Skriv vad agenten ska forska om" }, 400);
        const dollars = Math.min(Math.max(Math.round(Number(budgetUsd) || 5), 1), 50);
        return json({ id: await startRun(env, question.trim(), dollars) });
      }

      if (req.method === "GET" && route === "session" && id) return json(await checkRun(env, id));

      if (req.method === "GET" && route === "report" && id) {
        const text = await outputFile(env, id, "rapport.md");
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
