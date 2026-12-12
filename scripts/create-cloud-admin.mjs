import { createInterface, emitKeypressEvents } from "node:readline";
import { mkdir, writeFile } from "node:fs/promises";
import { adminSeed } from "../cloud/admin.mjs";
function question(prompt) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) =>
    rl.question(prompt, (value) => {
      rl.close();
      resolve(value);
    }),
  );
}
async function password(prompt) {
  if (!process.stdin.isTTY)
    throw Error("Run this command in an interactive terminal.");
  process.stdout.write(prompt);
  emitKeypressEvents(process.stdin);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  return new Promise((resolve, reject) => {
    const chars = [];
    function finish(error) {
      process.stdin.off("keypress", key);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write("\n");
      error ? reject(error) : resolve(chars.join(""));
    }
    function key(value, event = {}) {
      if (event.ctrl && event.name === "c") {
        finish(Error("Cancelled."));
        return;
      }
      if (event.name === "return" || event.name === "enter") {
        finish();
        return;
      }
      if (event.name === "backspace") {
        if (chars.length) {
          chars.pop();
          process.stdout.write("\b \b");
        }
        return;
      }
      if (
        value &&
        !event.ctrl &&
        !event.meta &&
        !value.includes("\u001b") &&
        chars.length < 128
      ) {
        chars.push(value);
        process.stdout.write("*");
      }
    }
    process.stdin.on("keypress", key);
  });
}
try {
  const email = await question("Cloud administrator email: "),
    name = await question("Cloud administrator name: "),
    value = await password("Cloud administrator password: ");
  if (value !== (await password("Confirm password: ")))
    throw Error("Passwords do not match.");
  const target = new URL(
    "../worker-proof/private/cloud-admin.sql",
    import.meta.url,
  );
  await mkdir(new URL(".", target), { recursive: true });
  await writeFile(target, adminSeed(email, name, value), { mode: 0o600 });
  console.log(
    "Prepared worker-proof/private/cloud-admin.sql. No database or cloud resource was changed.",
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
