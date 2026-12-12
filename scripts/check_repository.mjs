// Scan staged content; print filenames only, never matching secret text.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const files = execFileSync("git", ["ls-files", "-z"], { cwd: root })
    .toString()
    .split("\0")
    .filter(Boolean),
  issues = [];
const patterns = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\b(?:ghp_|github_pat_)[A-Za-z0-9_]{20,}/,
  /\bsk_(?:live|test)_[A-Za-z0-9]{20,}/,
  /\bAKIA[A-Z0-9]{16}\b/,
];
for (const name of files) {
  if (name.endsWith('.py')) {
    issues.push('Legacy Python source remains tracked: ' + name);
    continue;
  }
  const parts = name.split("/"),
    base = parts.at(-1);
  if (
    (base.startsWith(".env") && base !== ".env.example") ||
    /\.(xlsx|xlsm|xls|csv|sqlite3|db|pem|key|mp4|mp3)$/i.test(base) ||
    parts.some((p) =>
      [
        "data",
        "private",
        "node_modules",
        ".wrangler",
        "artifacts",
        "output",
        "tmp",
      ].includes(p),
    )
  ) {
    issues.push("Private/generated file is tracked: " + name);
    continue;
  }
  const content = execFileSync("git", ["show", ":" + name], {
    cwd: root,
    maxBuffer: 16 * 1024 * 1024,
  }).toString();
  if (patterns.some((pattern) => pattern.test(content)))
    issues.push("Possible credential in: " + name);
}
if (issues.length) {
  console.error(issues.join("\n"));
  process.exitCode = 1;
} else
  console.log(
    `Repository check passed: ${files.length} indexed files; no prohibited files or recognized credential patterns.`,
  );
