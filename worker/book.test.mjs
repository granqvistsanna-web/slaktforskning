// Kör: node book.test.mjs
import assert from "node:assert/strict";
import { emptyBook, merge } from "./src/book.js";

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
