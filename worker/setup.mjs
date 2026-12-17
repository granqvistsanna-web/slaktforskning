// Skapar miljön och agenten en gång, och uppdaterar agenten vid nya körningar.
// Kör: ANTHROPIC_API_KEY=... node setup.mjs   (eller efter `ant auth login`)
import Anthropic from "@anthropic-ai/sdk";
import fs from "node:fs";

const client = new Anthropic();
const idsFile = new URL("../agent/ids.json", import.meta.url);
const ids = fs.existsSync(idsFile) ? JSON.parse(fs.readFileSync(idsFile, "utf8")) : {};

// Webbverktygen når bara dessa sajter. Lägg till fler här och kör setup igen.
const hosts = [
  "riksarkivet.se", "rotter.se", "geni.com", "wikitree.com", "familysearch.org",
  "myheritage.se", "myheritage.com", "ancestry.com", "arkivdigital.net", "dis.se",
  "kb.se", "digitaltmuseum.se", "hembygd.se", "lantmateriet.se", "gravar.se",
  "svenskagravar.se", "findagrave.com", "billiongraves.com", "geneanet.org",
  "wikipedia.org", "archive.org",
].flatMap((h) => [h, `*.${h}`]);

/** @type {import("@anthropic-ai/sdk/resources/beta/agents/agents").AgentCreateParams} */
const agent = {
  name: "Släktforskare",
  model: { id: "claude-opus-5-5", effort: "medium" },
  system: fs.readFileSync(new URL("../agent/prompt.md", import.meta.url), "utf8"),
  tools: [{
    type: "agent_toolset_20260401",
    default_config: { enabled: true, permission_policy: { type: "always_allow" } },
    configs: [{ name: "web_search", enabled: true, user_location: { type: "approximate", country: "SE", timezone: "Europe/Stockholm" } }],
  }],
  multiagent: { type: "multiagent_20261001", workflows: { type: "enabled" } },
};

if (!ids.environment) {
  const env = await client.beta.environments.create({
    name: "slaktforskning",
    config: { type: "cloud", networking: { type: "limited", allowed_hosts: hosts } },
  });
  ids.environment = env.id;
} else {
  await client.beta.environments.update(ids.environment, {
    config: { type: "cloud", networking: { type: "limited", allowed_hosts: hosts } },
  });
}

ids.agent = ids.agent
  ? (await client.beta.agents.update(ids.agent, agent)).id
  : (await client.beta.agents.create(agent)).id;

fs.writeFileSync(idsFile, JSON.stringify(ids, null, 2) + "\n");
console.log(`AGENT_ID=${ids.agent}\nENVIRONMENT_ID=${ids.environment}`);
