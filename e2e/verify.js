import console from "node:console";
import process from "node:process";

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 18) || (major === 23 && minor < 6)) {
  console.error(`yarn verify:e2e needs Node.js 22.18 or newer (23.6+ on Node 23), but this is ${process.version}.`);
  process.exit(2);
}

await import("./verify.ts");
