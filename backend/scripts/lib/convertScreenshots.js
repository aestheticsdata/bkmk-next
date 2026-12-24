const { mkdir, readFile, rename, stat, writeFile } = require("node:fs/promises");
const path = require("node:path");
const {
  encodeScreenshot,
  SCREENSHOT_EXTENSION,
} = require("../../src/routes/controllers/bookmarks/helpers/encodeScreenshot");

/** Where a converted file's original waits to be checked, beside the user folders. No user id looks
 *  like this, so the API never reads from it. */
const ORIGINALS_DIR = "_originals";

const OUTCOME = {
  converted: "converted",
  notSmaller: "notSmaller",
  missing: "missing",
  nameTaken: "nameTaken",
  failed: "failed",
};

const webpNameOf = (file) => `${path.parse(file).name}.${SCREENSHOT_EXTENSION}`;

/** `BINARY`, because the column's collation ignores case and accents and a file name does not. */
const isNamed = async (conn, userId, file) => {
  const [rows] = await conn.execute("SELECT id FROM bookmark WHERE user_id=? AND BINARY screenshot=? LIMIT 1", [
    userId,
    file,
  ]);
  return rows.length > 0;
};

const convertOne = async (row, { conn, root, apply }) => {
  const userDir = path.join(root, String(row.user_id));
  const source = path.join(userDir, path.basename(row.screenshot));
  const before = (await stat(source).catch(() => null))?.size;
  if (before === undefined) return { outcome: OUTCOME.missing };

  const image = await encodeScreenshot(await readFile(source));
  if (image.length >= before) return { outcome: OUTCOME.notSmaller };

  const name = webpNameOf(row.screenshot);
  if (await isNamed(conn, row.user_id, name)) return { outcome: OUTCOME.nameTaken };

  if (apply) {
    /* File, then row, then original: stopped anywhere in between, the row still names a file that is
     * there, and running the script again picks up where it left off. */
    const target = path.join(userDir, name);
    await writeFile(`${target}.tmp`, image);
    await rename(`${target}.tmp`, target);
    await conn.execute("UPDATE bookmark SET screenshot=? WHERE user_id=? AND BINARY screenshot=?", [
      name,
      row.user_id,
      row.screenshot,
    ]);
    const keptDir = path.join(root, ORIGINALS_DIR, String(row.user_id));
    await mkdir(keptDir, { recursive: true });
    await rename(source, path.join(keptDir, path.basename(source)));
  }

  return { outcome: OUTCOME.converted, before, after: image.length };
};

/** Every screenshot a record names that is not WebP yet. Without `apply` it encodes, measures and
 *  writes nothing. One file at a time: it runs beside the API. */
const convertScreenshots = async ({ conn, root, apply = false }) => {
  const [rows] = await conn.execute(
    "SELECT DISTINCT user_id, BINARY screenshot AS screenshot FROM bookmark WHERE screenshot IS NOT NULL AND screenshot <> '' AND screenshot NOT LIKE ?",
    [`%.${SCREENSHOT_EXTENSION}`],
  );

  const report = { before: 0, after: 0, skipped: [] };
  let converted = 0;
  for (const raw of rows) {
    // `BINARY` comes back from mysql2 as a Buffer.
    const row = { user_id: raw.user_id, screenshot: raw.screenshot.toString("utf8") };
    const result = await convertOne(row, { conn, root, apply }).catch((error) => ({
      outcome: OUTCOME.failed,
      reason: error.message,
    }));

    if (result.outcome === OUTCOME.converted) {
      converted += 1;
      report.before += result.before;
      report.after += result.after;
    } else {
      report.skipped.push({ ...row, outcome: result.outcome, reason: result.reason });
    }
  }
  return { ...report, converted };
};

module.exports = { convertScreenshots, ORIGINALS_DIR, OUTCOME };
