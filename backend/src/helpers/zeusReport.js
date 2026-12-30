/* What the API tells Zeus, the fleet's console, about its calls to other machines (BMK-83).
 *
 * A failed call is told at once, ten a minute at most; every call is counted, and the counts go out
 * every five minutes and when the API stops. The contract is `docs/reporting/README.md` in Zeus's
 * repository. bkmk has no scheduled job, so only its half about external calls is here.
 *
 * Reporting never disturbs what it is about: one try, two seconds, nothing thrown, nobody waits.
 * Without `ZEUS_INGEST_URL` or `ZEUS_INGEST_TOKEN`, nothing is sent — and the address has no default,
 * because a stale one would fail without a word. */

const TIMEOUT_MS = 2_000;
const MINUTE_MS = 60_000;
const SEND_EVERY_MS = 5 * MINUTE_MS;

/** Zeus takes 60 reports a minute from one app; the five-minute count has the failures left out here. */
const FAILURE_REPORTS_PER_MINUTE = 10;

/** The machines bkmk calls, as Zeus lists them. */
const EXTERNAL_API = {
  // One fixed name for every page: its address is the user's business and never leaves.
  bookmarkedPages: "bookmarked-pages",
  // The other server that keeps a copy of the screenshots, over SFTP.
  screenshotsBackup: "screenshots-backup",
};

const ZEUS_ENDPOINT = {
  callFailures: "external-call-failures",
  callRollups: "external-call-rollups",
};

const CODE = /^[A-Z][A-Z0-9_]{0,39}$/;
const NAME = /^[A-Za-z]{1,40}$/;

/** An error as a code that may leave the server: `ECONNREFUSED`, `TimeoutError`, `SFTP 4`. Never its
 *  message, which can hold an address or a path. `fetch` keeps the network's own code in `cause`. */
const errorCode = (error) => {
  // SFTP numbers its refusals; `DOMException`, which a timeout is, has a number too and a better name.
  if (typeof error?.code === "number" && error.name === "Error") return `SFTP ${error.code}`;
  const code = [error?.code, error?.cause?.code].find((value) => typeof value === "string" && CODE.test(value));
  return code ?? (NAME.test(error?.name ?? "") ? error.name : "unknown");
};

let isRefused = false;

/** One line per breakdown of Zeus, not one per report. */
const warn = (reason) => {
  if (!isRefused) console.error(`[zeus] takes no report: ${reason}`);
  isRefused = true;
};

const send = async (endpoint, report) => {
  // Read at each call: `scripts/dev-api.js` fills the environment after node has started.
  const { ZEUS_INGEST_URL: url, ZEUS_INGEST_TOKEN: token, ZEUS_APP_NAME: app } = process.env;
  if (!url || !token) return;

  try {
    // The setting is the full address of the cron runs; the two others are its neighbours.
    const response = await fetch(new URL(endpoint, url), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ app: app || "bkmk", ...report }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await response.body?.cancel();
    if (response.ok) isRefused = false;
    else warn(`${endpoint} answered ${response.status}`);
  } catch (error) {
    warn(`${endpoint} did not answer (${errorCode(error)})`);
  }
};

let counts = new Map();
let windowStart = new Date();
let failureMinute = { start: 0, reports: 0 };

const mayReportFailure = () => {
  const now = Date.now();
  if (now - failureMinute.start >= MINUTE_MS) failureMinute = { start: now, reports: 0 };
  failureMinute.reports += 1;
  return failureMinute.reports <= FAILURE_REPORTS_PER_MINUTE;
};

/** Called once a call has ended. `failure` is a status or a code, and `null` when the call worked. */
const recordExternalCall = ({ api, startedAt, failure }) => {
  const durationMs = Math.max(0, Date.now() - startedAt.getTime());
  const count = counts.get(api) ?? { total: 0, failed: 0, sumMs: 0, maxMs: 0 };
  counts.set(api, {
    total: count.total + 1,
    failed: count.failed + (failure === null ? 0 : 1),
    sumMs: count.sumMs + durationMs,
    maxMs: Math.max(count.maxMs, durationMs),
  });

  if (failure === null || !mayReportFailure()) return;
  void send(ZEUS_ENDPOINT.callFailures, {
    api,
    occurredAt: startedAt.toISOString(),
    durationMs,
    summary: failure,
  });
};

/** One count per machine called since the last time. One that nobody called sends nothing. */
const sendCounts = async () => {
  const ended = { counts, windowStart: windowStart.toISOString() };
  counts = new Map();
  windowStart = new Date();
  const windowEnd = windowStart.toISOString();

  await Promise.all(
    [...ended.counts].map(([api, { total, failed, sumMs, maxMs }]) =>
      send(ZEUS_ENDPOINT.callRollups, {
        api,
        windowStart: ended.windowStart,
        windowEnd,
        totalCalls: total,
        failedCalls: failed,
        avgDurationMs: Math.round(sumMs / total),
        maxDurationMs: maxMs,
      }),
    ),
  );
};

/** Called once, by the server. Every deploy restarts the API, so the last minutes go out before it
 *  leaves. The exit is asked for because listening to a signal takes away node's own. */
const startReporting = () => {
  setInterval(() => void sendCounts(), SEND_EVERY_MS).unref();
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => void sendCounts().finally(() => process.exit(0)));
  }
};

module.exports = {
  EXTERNAL_API,
  FAILURE_REPORTS_PER_MINUTE,
  errorCode,
  recordExternalCall,
  sendCounts,
  startReporting,
};
