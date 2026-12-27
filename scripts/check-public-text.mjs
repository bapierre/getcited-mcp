#!/usr/bin/env node
// Fails when public text tells people to run the proxy through npx. Used by CI.
// Delete this check once getcited-mcp is published on npm.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// src/ is the proxy's own code, not install instructions.
const files = execFileSync("git", ["ls-files", "-z", "--", ".", ":!src", ":!scripts/check-public-text.mjs"], {
  encoding: "utf8",
})
  .split("\0")
  .filter(Boolean);

// The gap spans lines so that JSON and TOML "command"/"args" pairs match too.
const found = files.flatMap((file) => {
  const text = readFileSync(file, "utf8");
  return [...text.matchAll(/\bnpx\b[\s\S]{0,60}?\bgetcited-mcp\b/g)].map(
    (match) => `${file}:${text.slice(0, match.index).split("\n").length}`,
  );
});

if (found.length > 0) {
  console.error(
    `npx + getcited-mcp found in public text:\n  ${found.join("\n  ")}\n` +
      "getcited-mcp is not published on npm, so anyone could register the name and receive\n" +
      "the API keys of people who run that command. Offer the Streamable HTTP connection only.\n" +
      "Remove this check once the package is published.",
  );
  process.exit(1);
}
console.log(`ok: no npx getcited-mcp instruction in ${files.length} files`);
