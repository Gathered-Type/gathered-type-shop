// Builds the store photo renderer (mockups/renderer) into mockups/bin/bookmock
// for local development and CI. The Docker image builds its own copy.
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const crate = join(root, "mockups/renderer");
const build = spawnSync(
  "cargo",
  [
    "build",
    "--release",
    "--locked",
    "--manifest-path",
    join(crate, "Cargo.toml"),
  ],
  { cwd: crate, stdio: "inherit", env: { CARGO_BUILD_JOBS: "2", ...process.env } },
);
if (build.error?.code === "ENOENT") {
  console.error(
    "Rust is not installed. Install it from https://rustup.rs to build the store photo renderer, or set BOOKMOCK_BIN to an existing build.",
  );
  process.exit(1);
}
if (build.status !== 0) process.exit(build.status ?? 1);
const name = process.platform === "win32" ? "bookmock.exe" : "bookmock";
const target = join(root, "mockups/bin", name);
mkdirSync(dirname(target), { recursive: true });
copyFileSync(join(crate, "target/release", name), target);
chmodSync(target, 0o755);
console.log(`Store photo renderer: ${target}`);
