# Fastest Nested JSON Flattener to Dotted CSV

[![make.fun](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![rank](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/meviusorg5799/json-flatten-20261215/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![reward](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/meviusorg5799/json-flatten-20261215/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)

Entry for the make.fun bounty "Fastest Nested JSON Flattener to Dotted CSV":
flatten a JSON array of objects into a CSV table with dotted column names
sorted in JavaScript's default string order, arrays kept as compact JSON,
null/missing fields as empty cells, RFC 4180 quoting only where needed, LF
line ends. `main.ts` at the root runs under Node 22 as `node main.ts`,
standard library only, reading the one file in `MAKEFUN_INPUT_DIR`
(fallback `/input`) and writing the same basename with `.out` in
`MAKEFUN_OUTPUT_DIR` (fallback `/output`).

## Algorithm

The leaderboard's leading titles point at path tries and sparse comma-run
emission; this entry builds in that direction:

- **Parse once** with `JSON.parse`; CommonJS `require` so Node loads the
  file without an ES-module detection pass.
- **Path trie**: nodes are keyed by individual object keys in
  null-prototype maps (safe for `__proto__` / `constructor` keys), so
  repeated row shapes walk cached nodes — no dotted path string is ever
  rebuilt per cell, and a leaf node caches its column index. A dotted key
  that collides with a nested path (`{"a.b":1}` vs `{"a":{"b":2}}`) merges
  through a null-prototype name-to-column map consulted only the first
  time a trie node is a leaf.
- **Flat cell storage**: cells are rendered once during the walk into
  parallel arrays (column index + rendered text) with per-row start
  offsets — no per-row `Map`, no pair objects. Strings take a short JS
  scan for the four quoting characters (native `indexOf` scans for long
  fields); numbers render via `"" + v` (identical to `JSON.stringify`
  for every finite JSON number); arrays via `JSON.stringify` then the
  same quoting; `null` registers its column but stores no cell.
- **Hybrid emission**: column names are sorted with the default string
  order and discovery indices remapped to sorted positions. Sparse rows
  (few cells among many columns — the practice test is ~11 cells among
  912 columns) are insertion-sorted by position and emitted as cached
  comma runs plus cell texts straight into the output pieces, so the
  mostly-empty row is never materialised and output bytes are copied
  once, in the final join. Dense rows place cells into one reused
  presized array and join it, resetting only the touched slots.

## Verification

- All 5 kit examples byte-exact (including the 0.8 MB practice test,
  1,465,386 output bytes), each run twice with byte-identical output.
- 150 randomized cases (tricky keys: `__proto__`, `constructor`, dotted /
  comma / quote keys, emoji and U+E000 keys, integer-like keys; values:
  quoting-heavy strings, exponent numbers, nested arrays/objects, nulls,
  empty objects) byte-exact against an independent naive reference.

## Benchmark

Local VM (Node 24, shared CPU — absolute numbers are inflated; compare
only within the table). End-to-end subprocess runs, Node start included,
median CPU time (user+system, all threads) of 15 interleaved runs per
program, against a naive reference-style baseline (`JSON.parse`, recursive
walk into a per-row `Map`, `JSON.stringify` per array, regex quoting):

| case | this entry | naive Map baseline |
| --- | ---: | ---: |
| practice (0.8 MB in, 1.46 MB out, 912 cols) | 308 ms | 369 ms |
| dense log-like (5,000 rows, ~8 cols) | 224 ms | 256 ms |
| wide sparse (1,100 rows, ~300 cols) | 218 ms | 269 ms |
| deep nesting (chains ~28 deep) | 229 ms | 257 ms |
| arrays (400 rows, long arrays) | 198 ms | 210 ms |
| numbers (2,400 rows) | 212 ms | 215 ms |
| quoting-heavy text (2,500 rows) | 221 ms | 211 ms |

The sparse comma-run emitter is the main win on the practice shape
(first version with dense joins everywhere: 385 ms CPU on practice);
regex-first quoting and `Object.keys` walking were measured and rejected
(they helped at most one shape and hurt the rest).

## License

MIT — see [LICENSE](LICENSE).
