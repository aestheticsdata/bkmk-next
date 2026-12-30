const ssh = require("ssh2");
const fs = require("fs");
const { EXTERNAL_API, errorCode, recordExternalCall } = require("./zeusReport");

const config = {
  host: process.env.BKMK_BACKUP_SERVER_IP,
  port: 22,
  username: process.env.DEBIAN_OVH_VPS_SSH_USER,
  // password: process.env.DEBIAN_OVH_VPS_SSH_PASSWORD,
  privateKey: process.env.NODE_ENV === "production" && fs.readFileSync(process.env.DEBIAN_OVH_VPS_SSH_KEY_PATH),
};

/** SFTP's own number for it. */
const NO_SUCH_FILE = 2;

/**
 * Opens an sftp session, hands it to `fn`, and closes the connection once `fn` calls `done`.
 *
 * ⚠️ **The `error` listeners are the point.** ssh2 emits `error` when the host is unreachable or
 * the handshake times out, and an unhandled `error` event throws out of the event loop — so this
 * helper used to turn "the backup server is down" into "the bkmk API is down", which is a far worse
 * outage than the one it was reporting. It also never called `conn.end()`, so every screenshot
 * saved leaked a connection for the life of the process.
 *
 * Failures are surfaced by logging, not by rejecting, because both callers are fire-and-forget:
 * `screenshotFiles.createScreenshot` does not await the screenshot backup, and `deleteFile` has no
 * caller at all. Handing them a promise that rejects would only trade an unhandled `error` event
 * for an unhandled rejection — the same crash wearing a different hat.
 *
 * `done` takes the error, if there was one: each session is one call to the backup server in Zeus
 * (BMK-83), and this is the only place that sees how all of them end. A copy counts the minute it
 * waits in its duration.
 */
const connection = (label, fn) => {
  const conn = new ssh.Client();
  const startedAt = new Date();

  /* Every path below ends here, so the connection is closed exactly once. The guard is load-bearing
   * rather than defensive: a transfer that fails is usually followed by the socket erroring too, so
   * `done` gets called a second time on a client that is already ended. */
  let settled = false;
  const done = (error) => {
    if (settled) return;
    settled = true;
    recordExternalCall({
      api: EXTERNAL_API.screenshotsBackup,
      startedAt,
      failure: error ? errorCode(error) : null,
    });
    conn.end();
  };

  conn.on("error", (error) => {
    console.error(`${label} / ssh error: `, error);
    done(error);
  });

  conn.on("ready", () =>
    conn.sftp((err, sftp) => {
      if (err) {
        console.error(`${label} / sftp session error: `, err);
        return done(err);
      }

      /* The sftp stream can outlive the connection: `copy` waits a full minute before it puts, and
       * if the link dies in between, the put lands on a closed stream. Without a listener here that
       * arrives as an unhandled `error` event — the exact crash this helper exists to prevent. */
      sftp.on("error", (sftpErr) => {
        console.error(`${label} / sftp stream error: `, sftpErr);
        done(sftpErr);
      });

      fn(sftp, done);
    }),
  );

  conn.connect(config);
};

module.exports.copy = (src, destDir, filename) => {
  connection(`screenshot copy ${filename}`, (sftp, done) => {
    /* The put, written once and used by both branches below — they only differ in whether the
     * directory had to be created first.
     *
     * ⚠️ **`error` is `undefined` on success, and this used to log it as one** (COS-411). The
     * callback printed `sftp error: <error>` unconditionally, so every successful copy left
     * `sftp error:  undefined` in the log and a real failure looked exactly like the routine
     * line above it. */
    const put = () =>
      sftp.fastPut(src, `${destDir}/${filename}`, {}, (error) => {
        if (error) {
          console.log(`screenshot copy / sftp error for ${filename}: `, error);
        } else {
          console.log(`successfull screenshot backup: ${destDir}/${filename}`);
        }
        done(error);
      });

    // when sending pics from phone, copied image is 0 byte
    // adding a 1-minute timeout fixes the issue
    sftp.readdir(destDir, (err) => {
      if (err) {
        // create the directory named after the user ID
        sftp.mkdir(destDir, (mkdirErr) => {
          /* ⚠️ **This used to `throw`.** Thrown from an sftp callback there is no caller left on the
           * stack to catch it, so a backup server with a full disk crashed the API just as surely as
           * one that was unreachable. Same failure, one layer down from the handler above. */
          if (mkdirErr) {
            console.error(`screenshot copy / sftp mkdir error for ${destDir}: `, mkdirErr);
            return done(mkdirErr);
          }
          setTimeout(put, 60000);
        });
      } else {
        setTimeout(put, 60000);
      }
    });
  });
};

// The callback is not optional decoration: it is the only signal that the unlink is over and the
// connection can be closed.
module.exports.deleteFile = (filepath) => {
  connection(`delete ${filepath}`, (sftp, done) => {
    sftp.unlink(filepath, (error) => {
      if (error) console.error(`delete / sftp error for ${filepath}: `, error);
      // What is not there is deleted already.
      done(error?.code === NO_SUCH_FILE ? undefined : error);
    });
  });
};
