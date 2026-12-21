// Kör: node book.test.mjs
import assert from "node:assert/strict";
import { emptyBook, merge, nextGap, pathTo } from "./src/book.js";

const book = emptyBook();
let r = merge(book, {
  utgangspunkt: "anna-1900",
  personer: [
    { id: "anna-1900", namn: "Anna", fodd: { datum: "1900" }, foraldrar: ["per-1870"], sakerhet: "stark", kallor: [{ url: "https://a" }] },
    { id: "per-1870", namn: "Per", sakerhet: "mojlig" },
    { namn: "utan id" },
  ],
}, "run1");
assert.deepEqual(r, { added: 2, updated: 0 });
assert.equal(book.root, "anna-1900");

r = merge(book, {
  utgangspunkt: "per-1870",
  personer: [
    { id: "anna-1900", namn: "Anna Persdotter", fodd: { datum: "1900-03-01", ort: "Tuna" }, sakerhet: "mojlig", kallor: [{ url: "https://a" }, { url: "https://b" }] },
    { id: "per-1870", namn: "Per Andersson", sakerhet: "verifierad", foraldrar: ["x"] },
  ],
}, "run2");
const anna = book.persons["anna-1900"], per = book.persons["per-1870"];
assert.deepEqual(r, { added: 0, updated: 2 });
assert.equal(book.root, "anna-1900", "utgångspunkten byts inte");
assert.equal(anna.namn, "Anna", "sämre belagd uppgift skriver inte över");
assert.equal(anna.fodd.ort, "Tuna", "luckor fylls");
assert.equal(anna.sakerhet, "stark", "säkerheten sänks inte");
assert.equal(anna.kallor.length, 2, "källor slås ihop utan dubbletter");
assert.equal(per.namn, "Per Andersson", "bättre belagd uppgift vinner");
assert.equal(per.sakerhet, "verifierad");
assert.deepEqual(per.foraldrar, ["x"]);
console.log("ok");

// nextGap: hoppar över levande, färdiga och nyss forskade, tar närmaste led först.
{
  const b = emptyBook();
  const add = (id, year, foraldrar = []) => (b.persons[id] = { id, namn: id, fodd: { datum: year }, foraldrar });
  add("barn", "1990", ["mor", "far"]); add("mor", "1960", ["mormor", "morfar"]); add("far", "1925");
  add("mormor", "1930"); add("morfar", "1928");
  b.root = "barn";
  assert.equal(nextGap(b).id, "far");                       // mor född 1960 hoppas över, far saknar föräldrar
  b.runs = [{ person: "far", date: Date.now() }];
  assert.equal(nextGap(b).id, "mormor");                    // far nyss forskad
  b.runs.push({ person: "mormor", date: Date.now() }, { person: "morfar", date: Date.now() - 90 * 864e5 });
  assert.equal(nextGap(b).id, "morfar");                    // gammal körning räknas inte
  console.log("ok nextGap");
}

// pathTo: vägen från utgångspunkten till en anfader
{
  const b = { root: "a", persons: { a: { foraldrar: ["b", "c"] }, b: { foraldrar: [] }, c: { foraldrar: ["d"] }, d: { foraldrar: [] }, x: { foraldrar: [] } } };
  assert.deepEqual(pathTo(b, "d"), ["a", "c", "d"]);
  assert.deepEqual(pathTo(b, "a"), ["a"]);
  assert.equal(pathTo(b, "x"), null);
}
console.log("pathTo ok");
