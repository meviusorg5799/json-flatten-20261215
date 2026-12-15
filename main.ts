// SPDX-License-Identifier: MIT
// Fastest Nested JSON Flattener to Dotted CSV.
//
// Strategy (following the direction of the leaderboard's trie entries):
//  - JSON.parse once (native, fastest correct decoder); CommonJS require so
//    Node loads this file without the ES-module detection pass.
//  - A path trie keyed by individual object keys: repeated row shapes walk
//    cached nodes, so no dotted path string is ever rebuilt per cell and a
//    leaf node caches its column index. Dotted keys that collide with a
//    nested path ({"a.b":1} vs {"a":{"b":2}}) merge through a null-prototype
//    name -> column map consulted only the first time a trie node is a leaf.
//  - Cells are rendered once, during the walk, into flat parallel arrays
//    (column index + rendered text) with per-row start offsets: no per-row
//    Map, no pair objects, no leaf function call.
//  - Columns are sorted with JavaScript's default string order and
//    discovery indices remapped to sorted positions. Emission is hybrid:
//    sparse rows (few cells among many columns, the wide/practice shape)
//    are insertion-sorted by position and emitted as cached comma runs
//    plus cell texts straight into the output pieces, so the mostly-empty
//    row is never materialised and the output bytes are copied once, in
//    the final join; dense rows place cells into one reused presized
//    array and join it. Only positions a dense row touched are reset.
const { readdirSync, readFileSync, writeFileSync } = require("node:fs");

const inDir = process.env.MAKEFUN_INPUT_DIR || "/input";
const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
const name = readdirSync(inDir)[0];
const rows = JSON.parse(readFileSync(inDir + "/" + name, "utf8"));

// CSV-quote exactly when the field holds a comma, quote, LF or CR; double
// inner quotes. Short fields take one JS scan (cheaper than four native
// indexOf calls); long fields take native scans, comma first because
// arrays and long text usually hold one early.
function esc(s) {
  const n = s.length;
  if (n <= 32) {
    for (let i = 0; i < n; i++) {
      const c = s.charCodeAt(i);
      if (c === 34) return '"' + s.replaceAll('"', '""') + '"';
      if (c === 44 || c === 10 || c === 13)
        return s.indexOf('"', i + 1) !== -1
          ? '"' + s.replaceAll('"', '""') + '"'
          : '"' + s + '"';
    }
    return s;
  }
  if (s.indexOf(",") !== -1 || s.indexOf("\n") !== -1 || s.indexOf("\r") !== -1)
    return s.indexOf('"') !== -1 ? '"' + s.replaceAll('"', '""') + '"' : '"' + s + '"';
  if (s.indexOf('"') !== -1) return '"' + s.replaceAll('"', '""') + '"';
  return s;
}

// Trie node: c = null-prototype child map (safe for __proto__/constructor
// keys), col = cached discovery column index (-1 = not yet a leaf),
// nm = full dotted column name for this path.
function node(nm) {
  return { c: Object.create(null), col: -1, nm };
}
const root = node("");
const colOfName = Object.create(null); // dotted name -> discovery index
const colNames = []; // discovery index -> dotted name

const cellCol = []; // flat: discovery column index per stored cell
const cellVal = []; // flat: rendered cell text per stored cell
const rowStart = new Int32Array(rows.length + 1);

function walk(obj, nd) {
  const kids = nd.c;
  for (const k in obj) {
    const v = obj[k];
    let child = kids[k];
    if (child === undefined) {
      child = node(nd.nm === "" ? k : nd.nm + "." + k);
      kids[k] = child;
    }
    const t = typeof v;
    let text;
    if (t === "string") text = esc(v);
    else if (t === "number") text = "" + v;
    else if (t === "boolean") text = v ? "true" : "false";
    else if (v === null) text = null; // names its column, empty cell
    else if (Array.isArray(v)) text = esc(JSON.stringify(v));
    else {
      walk(v, child); // nested plain object; {} adds nothing
      continue;
    }
    let col = child.col;
    if (col < 0) {
      const nm = child.nm;
      col = colOfName[nm];
      if (col === undefined) {
        col = colNames.length;
        colOfName[nm] = col;
        colNames.push(nm);
      }
      child.col = col;
    }
    if (text !== null) {
      cellCol.push(col);
      cellVal.push(text);
    }
  }
}

for (let i = 0; i < rows.length; i++) {
  rowStart[i] = cellCol.length;
  walk(rows[i], root);
}
rowStart[rows.length] = cellCol.length;

// Sort column names in JS default (UTF-16 code unit) order and remap
// discovery indices to sorted positions.
const sorted = colNames.slice().sort();
const ncols = sorted.length;
const posOfCol = new Int32Array(ncols);
for (let i = 0; i < ncols; i++) posOfCol[colOfName[sorted[i]]] = i;

const parts = [];
const header = new Array(ncols);
for (let i = 0; i < ncols; i++) header[i] = esc(sorted[i]);
parts.push(header.join(","));

const cells = new Array(ncols).fill(""); // dense-row scratch, reused
const runs = ["", ","]; // cached comma runs for sparse rows
for (let r = 0; r < rows.length; r++) {
  const s = rowStart[r];
  const e = rowStart[r + 1];
  for (let j = s; j < e; j++) cellCol[j] = posOfCol[cellCol[j]];
  parts.push("\n");
  if ((e - s) * 3 < ncols) {
    // Sparse: insertion-sort this row's cells by sorted position, then
    // emit comma runs and texts directly as output pieces.
    for (let i = s + 1; i < e; i++) {
      const c = cellCol[i];
      const v = cellVal[i];
      let j = i - 1;
      while (j >= s && cellCol[j] > c) {
        cellCol[j + 1] = cellCol[j];
        cellVal[j + 1] = cellVal[j];
        j--;
      }
      cellCol[j + 1] = c;
      cellVal[j + 1] = v;
    }
    let at = 0; // commas before a cell at p are p - at
    for (let j = s; j < e; j++) {
      const p = cellCol[j];
      const gap = p - at;
      if (gap > 0) parts.push(runs[gap] || (runs[gap] = ",".repeat(gap)));
      parts.push(cellVal[j]);
      at = p;
    }
    const tail = ncols - 1 - at;
    if (tail > 0) parts.push(runs[tail] || (runs[tail] = ",".repeat(tail)));
  } else {
    // Dense: place into the presized array and join; reset touched slots.
    for (let j = s; j < e; j++) cells[cellCol[j]] = cellVal[j];
    parts.push(cells.join(","));
    for (let j = s; j < e; j++) cells[cellCol[j]] = "";
  }
}

writeFileSync(outDir + "/" + name.replace(/\.in$/, ".out"), parts.join("") + "\n");
