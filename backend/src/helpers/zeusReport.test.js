const assert = require("node:assert/strict");
const dns = require("node:dns");
const { EventEmitter } = require("node:events");
const test = require("node:test");
const ssh = require("ssh2");

// `fetchPageTitle` takes `lookup` as it loads, so it is replaced before.
const lookup = test.mock.method(dns.promises, "lookup");
const { fetchPageTitle } = require("./fetchPageTitle");
const { deleteFile } = require("./sshRaw");
const { FAILURE_REPORTS_PER_MINUTE, errorCode, recordExternalCall, sendCounts } = require("./zeusReport");

const ZEUS = "https://zeus.test/api/";
const PAGE = "http://93.184.216.34/secret-page";
const NOW = Date.parse("2026-12-30T10:00:00.000Z");

const html = (body, status = 200) => new Response(body, { status, headers: { "content-type": "text/html" } });

/** Zeus and the web, both played by `fetch`. The clock moves an hour at each test: the cap on the
 *  failures is counted by the minute, and one test must not use up another's. */
let hour = 0;
const setup = async (t, page = async () => html("<title>Hello</title>")) => {
  process.env.ZEUS_INGEST_URL = `${ZEUS}cron-runs`;
  process.env.ZEUS_INGEST_TOKEN = "token";
  delete process.env.ZEUS_APP_NAME;
  const zeus = { reports: [], answer: async () => new Response(null, { status: 202 }) };
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (!String(url).startsWith(ZEUS)) return page(url);
    zeus.reports.push([String(url).slice(ZEUS.length), JSON.parse(init.body), init.headers.authorization]);
    return zeus.answer();
  });
  t.mock.method(console, "error", () => {});
  hour += 1;
  t.mock.timers.enable({ apis: ["Date"], now: NOW + hour * 3_600_000 });
  await sendCounts();
  zeus.reports.length = 0;
  return zeus;
};

/** What one call to `api` left in the count. */
const countOf = async (zeus, api) => {
  await sendCounts();
  const report = zeus.reports.find(([endpoint, body]) => endpoint === "external-call-rollups" && body.api === api);
  return report && [report[1].totalCalls, report[1].failedCalls];
};

const call = (failure) => ({ api: "bookmarked-pages", startedAt: new Date(), failure });

test("a failure is told at once, the count of all calls later, and an empty window not at all", async (t) => {
  const zeus = await setup(t);
  const windowStart = new Date().toISOString();
  const good = call(null);
  t.mock.timers.tick(300);
  recordExternalCall(good);
  assert.equal(zeus.reports.length, 0);
  const bad = call("ETIMEDOUT");
  t.mock.timers.tick(100);
  recordExternalCall(bad);
  assert.deepEqual(zeus.reports.splice(0), [
    [
      "external-call-failures",
      {
        app: "bkmk",
        api: "bookmarked-pages",
        occurredAt: bad.startedAt.toISOString(),
        durationMs: 100,
        summary: "ETIMEDOUT",
      },
      "Bearer token",
    ],
  ]);

  await sendCounts();
  await sendCounts();
  assert.equal(zeus.reports.length, 1);
  const [endpoint, { windowEnd, ...body }] = zeus.reports[0];
  assert.equal(endpoint, "external-call-rollups");
  assert.equal(windowEnd, new Date().toISOString());
  assert.deepEqual(body, {
    app: "bkmk",
    api: "bookmarked-pages",
    windowStart,
    totalCalls: 2,
    failedCalls: 1,
    avgDurationMs: 200,
    maxDurationMs: 300,
  });
});

test("the failures told in a minute are capped, and all of them counted", async (t) => {
  const zeus = await setup(t);
  for (let i = 0; i < 50; i += 1) recordExternalCall(call("ETIMEDOUT"));
  assert.equal(zeus.reports.length, FAILURE_REPORTS_PER_MINUTE);
  assert.deepEqual(await countOf(zeus, "bookmarked-pages"), [50, 50]);
});

test("without an address or a token, nothing is sent", async (t) => {
  const zeus = await setup(t);
  for (const name of ["ZEUS_INGEST_URL", "ZEUS_INGEST_TOKEN"]) {
    const value = process.env[name];
    delete process.env[name];
    recordExternalCall(call("ETIMEDOUT"));
    await sendCounts();
    process.env[name] = value;
  }
  assert.deepEqual(zeus.reports, []);
});

test("a Zeus that is down or refuses, or a bad address, throws nothing and is logged once", async (t) => {
  const zeus = await setup(t);
  zeus.answer = async () => {
    throw new TypeError("fetch failed");
  };
  recordExternalCall(call(null));
  await sendCounts();
  zeus.answer = async () => new Response(null, { status: 401 });
  recordExternalCall(call(null));
  await sendCounts();
  process.env.ZEUS_INGEST_URL = "not an address";
  recordExternalCall(call(null));
  await sendCounts();
  assert.deepEqual(
    console.error.mock.calls.map(({ arguments: [line] }) => line),
    ["[zeus] takes no report: external-call-rollups did not answer (TypeError)"],
  );
});

test("an error leaves as a code, never as its message", () => {
  const refused = Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:443"), { code: "ECONNREFUSED" });
  assert.equal(errorCode(refused), "ECONNREFUSED");
  assert.equal(errorCode(new TypeError("fetch failed", { cause: refused })), "ECONNREFUSED");
  assert.equal(errorCode(new DOMException("timed out", "TimeoutError")), "TimeoutError");
  assert.equal(errorCode(Object.assign(new Error("/home/someone"), { code: 4 })), "SFTP 4");
  assert.equal(errorCode(Object.assign(new Error("x"), { code: "http://secret" })), "Error");
  assert.equal(errorCode(undefined), "unknown");
});

const pages = {
  "that was read": { page: async () => html("<title>Hello</title>"), title: "Hello" },
  "that its site refuses": { page: async () => html("<title>Just a moment...</title>", 503), title: null },
  "whose site is closed": {
    page: async () => {
      throw new TypeError("fetch failed", { cause: Object.assign(new Error(), { code: "ECONNREFUSED" }) });
    },
    title: null,
  },
};
for (const [name, { page, title }] of Object.entries(pages)) {
  test(`a page ${name} is not a failure`, async (t) => {
    const zeus = await setup(t, page);
    assert.deepEqual(await fetchPageTitle(PAGE), { title });
    assert.deepEqual(await countOf(zeus, "bookmarked-pages"), [1, 0]);
  });
}

test("a page that never answers is a failure, told without its address", async (t) => {
  const zeus = await setup(t, async () => {
    throw new DOMException("timed out", "TimeoutError");
  });
  assert.deepEqual(await fetchPageTitle(PAGE), { title: null });
  assert.equal(zeus.reports[0][1].summary, "TimeoutError");
  assert.doesNotMatch(JSON.stringify(zeus.reports), /93\.184|secret/);
});

test("a name that does not exist is not a failure, a DNS that is down is", async (t) => {
  const zeus = await setup(t);
  for (const code of ["ENOTFOUND", "EAI_AGAIN"]) {
    lookup.mock.mockImplementationOnce(async () => {
      throw Object.assign(new Error("getaddrinfo secret.test"), { code });
    });
    assert.deepEqual(await fetchPageTitle("http://secret.test/"), { title: null });
  }
  assert.deepEqual(
    zeus.reports.map(([, body]) => body.summary),
    ["EAI_AGAIN"],
  );
  assert.deepEqual(await countOf(zeus, "bookmarked-pages"), [2, 1]);
});

const sftpError = (code) => Object.assign(new Error("/home/someone/3/a.webp"), { code });
const sessions = {
  "that worked": { count: [1, 0] },
  "that deletes what is not there": { unlinkError: sftpError(2), count: [1, 0] },
  "refused by the server": { unlinkError: sftpError(4), count: [1, 1], summary: "SFTP 4" },
  "that never opened": {
    sshError: Object.assign(new Error("connect 10.0.0.1:22"), { code: "ETIMEDOUT" }),
    count: [1, 1],
    summary: "ETIMEDOUT",
  },
};
for (const [name, { unlinkError, sshError, count, summary }] of Object.entries(sessions)) {
  test(`a session on the backup server ${name} is one call`, async (t) => {
    const zeus = await setup(t);
    const { Client } = ssh;
    t.after(() => Object.assign(ssh, { Client }));
    ssh.Client = class extends EventEmitter {
      connect() {
        if (sshError) this.emit("error", sshError);
        else this.emit("ready");
        // The socket often fails too, once the session is over.
        this.emit("error", new Error("closed"));
      }
      sftp(use) {
        use(null, Object.assign(new EventEmitter(), { unlink: (_path, ended) => ended(unlinkError) }));
      }
      end() {}
    };
    deleteFile("/backup/3/a.webp");
    assert.equal(zeus.reports[0]?.[1].summary, summary);
    assert.deepEqual(await countOf(zeus, "screenshots-backup"), count);
  });
}
