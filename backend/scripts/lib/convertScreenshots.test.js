const assert = require("node:assert/strict");
const { mkdir, mkdtemp, readdir, rm, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const test = require("node:test");
const sharp = require("sharp");
const { convertScreenshots, ORIGINALS_DIR, OUTCOME } = require("./convertScreenshots");

/** The three statements the conversion sends, answered from an array of rows. */
const fakeConnection = (rows) => ({
  execute: async (sql, params) => {
    if (sql.startsWith("UPDATE")) {
      const [name, userId, old] = params;
      for (const row of rows) if (row.user_id === userId && row.screenshot === old) row.screenshot = name;
      return [{}];
    }
    if (sql.includes("LIMIT 1")) {
      return [rows.filter((row) => row.user_id === params[0] && row.screenshot === params[1])];
    }
    const names = new Set(rows.map((row) => row.screenshot).filter((name) => !name.endsWith(".webp")));
    return [[...names].map((name) => ({ user_id: 3, screenshot: Buffer.from(name) }))];
  },
});

const setup = async (t, names) => {
  const root = await mkdtemp(path.join(tmpdir(), "bkmk-shots-"));
  t.after(() => rm(root, { recursive: true }));
  await mkdir(path.join(root, "3"));
  const png = await sharp({
    create: {
      width: 400,
      height: 300,
      channels: 3,
      background: "#345",
      noise: { type: "gaussian", mean: 120, sigma: 20 },
    },
  })
    .png()
    .toBuffer();
  for (const name of names) await writeFile(path.join(root, "3", name), png);
  return root;
};

test("a dry run measures and writes nothing", async (t) => {
  const root = await setup(t, ["a.png"]);
  const rows = [{ user_id: 3, screenshot: "a.png" }];
  const report = await convertScreenshots({ conn: fakeConnection(rows), root });
  assert.equal(report.converted, 1);
  assert.ok(report.after < report.before);
  assert.equal(rows[0].screenshot, "a.png");
  assert.deepEqual(await readdir(root), ["3"]);
  assert.deepEqual(await readdir(path.join(root, "3")), ["a.png"]);
});

test("applying renames every row that shares the file, keeps the original, and finds nothing twice", async (t) => {
  const root = await setup(t, ["a.png"]);
  const rows = [
    { user_id: 3, screenshot: "a.png" },
    { user_id: 3, screenshot: "a.png" },
  ];
  const conn = fakeConnection(rows);
  await convertScreenshots({ conn, root, apply: true });
  assert.deepEqual(
    rows.map((row) => row.screenshot),
    ["a.webp", "a.webp"],
  );
  assert.deepEqual(await readdir(path.join(root, "3")), ["a.webp"]);
  assert.deepEqual(await readdir(path.join(root, ORIGINALS_DIR, "3")), ["a.png"]);
  assert.equal((await convertScreenshots({ conn, root, apply: true })).converted, 0);
});

test("a missing file, a broken one and a taken name are reported and left alone", async (t) => {
  const root = await setup(t, ["b.png", "b.jpg"]);
  await writeFile(path.join(root, "3", "broken.png"), "not a picture");
  const rows = ["gone.png", "broken.png", "b.png", "b.jpg"].map((screenshot) => ({ user_id: 3, screenshot }));
  const report = await convertScreenshots({ conn: fakeConnection(rows), root, apply: true });
  assert.deepEqual(
    report.skipped.map(({ screenshot, outcome }) => [screenshot, outcome]),
    [
      ["gone.png", OUTCOME.missing],
      ["broken.png", OUTCOME.failed],
      ["b.jpg", OUTCOME.nameTaken],
    ],
  );
  assert.deepEqual(
    rows.map((row) => row.screenshot),
    ["gone.png", "broken.png", "b.webp", "b.jpg"],
  );
});
