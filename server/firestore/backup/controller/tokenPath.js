const path = require("path");

function getTokenPath(env = process.env) {
  return env.GOOGLE_TOKENS_PATH || path.join(__dirname, "tokens.json");
}

module.exports = { getTokenPath };
