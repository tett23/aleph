import { loadTestDelimitedCodec } from "../test-delimited-codec.ts";
import { delimitedRequest } from "../csv.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { columnWidths, PLOT_COLUMNS, insertRow, linesCell, moveRow, namesCell, namesCells, parsePlot, targetRow, writePlot } from "./data.ts";

const CSV = "scene,file,subplots,pov,characters,place,must,flavor,target,memo,fragments,start,end,天気\n" +
  '霧笛,chapters/01.gm,本筋,私,私、父,岬,"父が油を量る;母の不在",霧笛の回数,900,,,冬のはじめ,冬至,霧\n' +
  "\n" +
  "帳面,chapters/01.gm,本筋,私,私,台所,油が減る,,400,,,冬至,,\n";

await loadTestDelimitedCodec();

test("reading: the fixed columns, the added ones after them, empty lines skipped", () => {
  const p = parsePlot(CSV);
  assert.deepEqual(p.extras, ["天気"]);
  assert.equal(p.rows.length, 2);
  assert.equal(p.rows[0].must, "父が油を量る;母の不在");
  assert.equal(p.rows[0]["天気"], "霧");
  assert.equal(p.rows[1].end, "");
});

test("reading a file whose header lacks fixed columns, or has them in another order", () => {
  const p = parsePlot("start,scene,色\n冬,霧笛,青\n");
  assert.deepEqual(p.extras, ["色"]);
  assert.equal(p.rows[0].scene, "霧笛");
  assert.equal(p.rows[0].start, "冬");
  assert.equal(p.rows[0].file, "");
});

test("writing and reading again gives the same table", () => {
  const p = parsePlot(CSV);
  assert.deepEqual(parsePlot(writePlot(p.rows, p.extras)), p);
  assert.equal(parsePlot("").rows.length, 0);
});

test("names split on ; ； 、 , and line breaks; sentences on ; ； and line breaks", () => {
  assert.deepEqual(namesCell("私、父;母；灯台守,  港の青年\n郵便局員"), ["私", "父", "母", "灯台守", "港の青年", "郵便局員"]);
  assert.deepEqual(linesCell("油を量る、毎晩;母の不在；\n手紙"), ["油を量る、毎晩", "母の不在", "手紙"]);
  assert.deepEqual(namesCell(""), []);
});

test("moving a row before another index, and inserting", () => {
  const xs = ["a", "b", "c", "d"];
  assert.deepEqual(moveRow(xs, 0, 3), ["b", "c", "a", "d"]); // back
  assert.deepEqual(moveRow(xs, 3, 1), ["a", "d", "b", "c"]); // forward
  assert.deepEqual(moveRow(xs, 1, 1), xs); // same place
  assert.deepEqual(moveRow(xs, 1, 2), xs); // just after itself
  assert.deepEqual(moveRow(xs, 0, 4), ["b", "c", "d", "a"]); // to the end
  assert.deepEqual(insertRow(xs, 2, "x"), ["a", "b", "x", "c", "d"]);
  assert.deepEqual(insertRow(xs, 9, "x"), ["a", "b", "c", "d", "x"]);
});

test("cells beyond the header are dropped, and the table reads back the same", async () => {
  const p = parsePlot("scene,start\n霧笛,冬,余り,もう一つ\n");
  assert.equal(p.rows[0].scene, "霧笛");
  assert.equal(p.rows[0].start, "冬");
  assert.deepEqual(p.extras, []);
  assert.ok(!Object.values(p.rows[0]).includes("余り"));
  assert.deepEqual(parsePlot(writePlot(p.rows, p.extras)), p);
});

test("each column has a width; the memo and the fragments are the widest", () => {
  const w = columnWidths(["天気"]);
  assert.equal(w.length, PLOT_COLUMNS.length + 1);
  const at = (k: string) => w[PLOT_COLUMNS.findIndex(([c]) => c === k)];
  const others = PLOT_COLUMNS.filter(([k]) => k !== "memo" && k !== "fragments").map(([k]) => at(k));
  assert.ok(at("memo") > Math.max(...others));
  assert.ok(at("fragments") >= at("memo"));
  assert.ok(w.every((x) => x >= 80));
});

test("ADR 0116 I2: planned-count IPC inputs preserve Number conversion and turn non-finite values into null", () => {
  const numbers = [" 900 ", "0x10", "0o10", "0b11", ".5e1", "0x2000000000000100", "9007199254740993",
    " ", "-12", "NaN", "inf", "Infinity", "-Infinity", "1e999"];
  assert.deepEqual(numbers.map(target => targetRow({ file: " chapters/01.gm\uFEFF", target })), [
    900, 16, 8, 3, 5, 2 ** 61, 2 ** 53, 0, -12, null, null, null, null, null,
  ].map(target => ({ file: "chapters/01.gm", target })));
});

test("ADR 0280 I6: PLOT_COLUMNS matches the fixed column keys from the Rust core", () => {
  assert.deepEqual(
    PLOT_COLUMNS.map(([k]) => k),
    delimitedRequest<string[]>("plot_columns"),
  );
  assert.equal(PLOT_COLUMNS.length, 13);
});

test("ADR 0280 I3: cell splitting follows ECMAScript whitespace rules", () => {
  assert.deepEqual(namesCell("山田、佐藤；鈴木"), ["山田", "佐藤", "鈴木"]);
  assert.deepEqual(linesCell("山田、佐藤；鈴木"), ["山田、佐藤", "鈴木"]);
  assert.deepEqual(namesCell("\u3000\uFEFF山田\uFEFF\u3000"), ["山田"]);
  assert.deepEqual(namesCell("\u0085山田\u0085"), ["\u0085山田\u0085"]);
  assert.deepEqual(namesCells(["山田、佐藤", "", "鈴木;高橋"]), [["山田", "佐藤"], [], ["鈴木", "高橋"]]);
});
