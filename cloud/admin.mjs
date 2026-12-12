import { randomUUID } from "node:crypto";
import { hashPassword } from "../worker-proof/src/cloud.mjs";
export function adminSeed(email, name, password) {
  email = typeof email === "string" ? email.trim().toLowerCase() : "";
  name = typeof name === "string" ? name.trim() : "";
  if (!/^\S+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)
    throw Error("Enter a valid email address.");
  if (!name || name.length > 100)
    throw Error("Enter your name, up to 100 characters.");
  const quote = (value) => "'" + value.replaceAll("'", "''") + "'";
  const values = [
    randomUUID(),
    email,
    name,
    hashPassword(password),
    "admin",
    "approved",
  ]
    .map(quote)
    .join(",");
  return `INSERT INTO sgl_accounts(id,email,name,password_hash,role,status) SELECT ${values} WHERE NOT EXISTS (SELECT 1 FROM sgl_accounts WHERE role='admin');\n`;
}
