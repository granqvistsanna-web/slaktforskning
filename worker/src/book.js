// Släktboken: { root, persons: { [id]: person }, runs: [...] }, sparad som en JSON-nyckel i KV.
// ponytail: en nyckel för allt; byt till en nyckel per person om boken växer förbi ~10 000 personer.

const SAKERHET = ["verifierad", "stark", "mojlig", "motstridig"];
const RANK = { verifierad: 3, stark: 2, mojlig: 1, motstridig: 0 };
const str = (v, max = 500) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const place = (v) => (v && typeof v === "object" ? { datum: str(v.datum, 40), ort: str(v.ort, 120) } : { datum: null, ort: null });

export const emptyBook = () => ({ root: null, persons: {}, runs: [] });

export function clean(p) {
  const id = str(p?.id, 80);
  const namn = str(p?.namn, 160);
  if (!id || !namn) return null;
  return {
    id,
    namn,
    kon: p.kon === "k" || p.kon === "m" ? p.kon : null,
    fodd: place(p.fodd),
    dod: place(p.dod),
    foraldrar: Array.isArray(p.foraldrar) ? [...new Set(p.foraldrar.map((f) => str(f, 80)).filter(Boolean))].slice(0, 2) : [],
    sakerhet: SAKERHET.includes(p.sakerhet) ? p.sakerhet : "mojlig",
    kallor: Array.isArray(p.kallor)
      ? p.kallor.map((k) => ({ titel: str(k?.titel, 300), url: str(k?.url, 600), referens: str(k?.referens, 300) })).filter((k) => k.titel || k.url || k.referens).slice(0, 30)
      : [],
    anteckning: str(p.anteckning, 2000),
  };
}

// Lägger in agentens personer. Fyller luckor, sänker aldrig säkerheten och tappar aldrig källor.
export function merge(book, incoming, runId) {
  let added = 0, updated = 0;
  for (const raw of incoming?.personer ?? []) {
    const p = clean(raw);
    if (!p) continue;
    const old = book.persons[p.id];
    if (!old) {
      book.persons[p.id] = { ...p, fran: runId };
      added++;
      continue;
    }
    const better = RANK[p.sakerhet] > RANK[old.sakerhet];
    const pick = (a, b) => (better ? a ?? b : b ?? a);
    const seen = new Set(old.kallor.map((k) => k.url || k.referens || k.titel));
    book.persons[p.id] = {
      ...old,
      namn: pick(p.namn, old.namn),
      kon: old.kon ?? p.kon,
      fodd: { datum: pick(p.fodd.datum, old.fodd.datum), ort: pick(p.fodd.ort, old.fodd.ort) },
      dod: { datum: pick(p.dod.datum, old.dod.datum), ort: pick(p.dod.ort, old.dod.ort) },
      foraldrar: old.foraldrar.length ? old.foraldrar : p.foraldrar,
      sakerhet: better ? p.sakerhet : old.sakerhet,
      kallor: [...old.kallor, ...p.kallor.filter((k) => !seen.has(k.url || k.referens || k.titel))],
      anteckning: pick(p.anteckning, old.anteckning),
    };
    updated++;
  }
  const root = str(incoming?.utgangspunkt, 80);
  if (!book.root && root && book.persons[root]) book.root = root;
  return { added, updated };
}

// Nattjobbets val: närmaste anfader i trädet som saknar en förälder, är född senast 1930
// (levande personer forskas inte på) och inte har varit uppdrag de senaste 60 dagarna.
export function nextGap(book, now = Date.now()) {
  const recent = new Set(book.runs.filter((r) => r.person && now - r.date < 60 * 864e5).map((r) => r.person));
  const queue = [book.root], seen = new Set();
  while (queue.length) {
    const p = book.persons[queue.shift()];
    if (!p || seen.has(p.id)) continue;
    seen.add(p.id);
    const born = Number(p.fodd?.datum?.match(/\d{4}/)?.[0]);
    if (p.foraldrar.filter((f) => book.persons[f]).length < 2 && born && born <= 1930 && !recent.has(p.id)) return p;
    queue.push(...p.foraldrar);
  }
  return null;
}

// Vägen från utgångspunkten till en anfader, bara via föräldrar: [root, …, anfader], eller null.
export function pathTo(book, id) {
  const prev = new Map([[book.root, null]]), queue = [book.root];
  while (queue.length) {
    const cur = queue.shift();
    if (cur === id) {
      const path = [];
      for (let x = id; x != null; x = prev.get(x)) path.unshift(x);
      return path;
    }
    for (const f of book.persons[cur]?.foraldrar ?? []) if (book.persons[f] && !prev.has(f)) { prev.set(f, cur); queue.push(f); }
  }
  return null;
}
