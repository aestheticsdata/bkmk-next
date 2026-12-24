#!/usr/bin/env node
/* Converts the screenshots saved before BMK-80 to WebP. See docs/screenshots.md.
 *
 *   node scripts/convert-screenshots.js --dir <folder>           measure, write nothing
 *   node scripts/convert-screenshots.js --dir <folder> --apply   convert
 */
const { stat } = require("node:fs/promises");
const { parseArgs } = require("node:util");
const mysql = require("mysql2/promise");
const { readConnectionSettings } = require("../src/db/connectionSettings");
const { uploadPath } = require("../src/routes/controllers/bookmarks/helpers/constants");
const { convertScreenshots, ORIGINALS_DIR } = require("./lib/convertScreenshots");

const megabytes = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;

const main = async () => {
  const { values } = parseArgs({ options: { dir: { type: "string" }, apply: { type: "boolean", default: false } } });
  const root = values.dir ?? uploadPath;
  if (!root) throw new Error("no screenshots folder: pass --dir <folder>");
  if (!(await stat(root)).isDirectory()) throw new Error(`${root} is not a folder`);

  const settings = readConnectionSettings();
  console.log(`${values.apply ? "converting" : "dry run, nothing is written"}: ${root}, database ${settings.database}`);

  const conn = await mysql.createConnection(settings);
  try {
    const { converted, before, after, skipped } = await convertScreenshots({ conn, root, apply: values.apply });
    const saved = before > 0 ? Math.round(100 - (100 * after) / before) : 0;
    console.log(`${converted} files: ${megabytes(before)} -> ${megabytes(after)} (${saved}% less)`);
    for (const { user_id, screenshot, outcome, reason } of skipped) {
      console.log(`left as is: ${user_id}/${screenshot} (${reason ?? outcome})`);
    }
    if (values.apply && converted > 0) console.log(`originals kept in ${ORIGINALS_DIR}/`);
  } finally {
    await conn.end();
  }
};

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
