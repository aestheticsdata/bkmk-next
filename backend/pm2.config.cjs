/* What Operon reloads the API with (BMK-81): the untracked `ecosystem.config.js` beside this file,
 * with the working directory spelled out. pm2 otherwise resolves `src/server.js` from the folder it
 * is called in, and Operon does not call it from here. */
const { apps } = require("./ecosystem.config.js");

module.exports = { apps: apps.map((app) => ({ ...app, cwd: __dirname })) };
