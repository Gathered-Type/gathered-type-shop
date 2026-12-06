import { prepareSite } from "./prepare-site.mjs";
import { constants } from "node:fs";
import {
  access,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  symlink,
  unlink,
} from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
async function exists(p) {
  try {
    await lstat(p);
    return true;
  } catch (e) {
    if (e.code === "ENOENT") return false;
    throw e;
  }
}
async function files(dir, prefix = "") {
  const out = [];
  for (const e of await readdir(join(dir, prefix), { withFileTypes: true })) {
    const name = join(prefix, e.name);
    if (e.isSymbolicLink())
      throw Error(
        "Unexpected symlink inside standalone media; inspect it before starting.",
      );
    if (e.isDirectory()) out.push(...(await files(dir, name)));
    else if (e.isFile()) out.push(name);
  }
  return out;
}
export async function prepareStandalone(root) {
  root = resolve(root);
  const stand = join(root, ".next/standalone");
  await access(join(stand, "server.js"));
  await mkdir(join(root, "media"), { recursive: true });
  let backup;
  const preserve = async (dest) => {
    if (!backup) {
      await mkdir(join(root, ".local/standalone-backups"), { recursive: true });
      backup = await mkdtemp(join(root, ".local/standalone-backups/preview-"));
    }
    const name = relative(stand, dest).replaceAll("/", "_");
    try {
      await rename(dest, join(backup, name));
    } catch (error) {
      if (error.code !== "EXDEV") throw error;
      // Some local runtimes put generated output on a separate mount. Keep
      // that copy beside the standalone output so the move remains atomic.
      // Runtime uploads were already verified/copied to canonical media above.
      const adjacent = await mkdtemp(join(stand, ".preserved-"));
      await rename(dest, join(adjacent, name));
      backup = adjacent;
    }
  };
  const media = join(stand, "media"),
    canonical = join(root, "media");
  if ((await exists(media)) && !(await lstat(media)).isSymbolicLink()) {
    const names = await files(media); // Validate every collision before copying any runtime upload.
    for (const name of names) {
      const target = join(canonical, name);
      if (
        (await exists(target)) &&
        !(await readFile(target)).equals(await readFile(join(media, name)))
      )
        throw Error(
          "Media conflict between canonical and standalone storage; both copies were preserved.",
        );
    }
    for (const name of names) {
      const target = join(canonical, name);
      if (!(await exists(target))) {
        await mkdir(dirname(target), { recursive: true });
        await copyFile(join(media, name), target, constants.COPYFILE_EXCL);
      }
    }
  }
  for (const [name, source] of [
    ["media", canonical],
    ["public", join(root, "public")],
    [".next/static", join(root, ".next/static")],
  ]) {
    await access(source);
    const dest = join(stand, name);
    if (await exists(dest)) {
      if ((await lstat(dest)).isSymbolicLink()) {
        if ((await realpath(dest)) !== (await realpath(source)))
          throw Error(
            "Unexpected standalone asset symlink; inspect it before starting.",
          );
        continue;
      }
      await preserve(dest);
    }
    await mkdir(dirname(dest), { recursive: true });
    await symlink(relative(dirname(dest), source), dest, "dir");
  }
  const copiedEnv = join(stand, ".env"),
    sourceEnv = join(root, ".env");
  if (await exists(copiedEnv)) {
    if (
      !(await exists(sourceEnv)) ||
      !(await readFile(copiedEnv)).equals(await readFile(sourceEnv))
    )
      throw Error(
        "Standalone environment differs from the root environment. Inspect configuration before starting.",
      );
    await unlink(copiedEnv);
  }
  return { backup };
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  prepareSite(root);
  await prepareStandalone(root);
  const child = spawn(
    process.execPath,
    [join(root, ".next/standalone/server.js")],
    {
      cwd: root,
      stdio: "inherit",
      env: {
        ...process.env,
        PORT: process.env.PORT || "3210",
        HOSTNAME: process.env.HOSTNAME || "0.0.0.0",
      },
    },
  );
  for (const signal of ["SIGINT", "SIGTERM"])
    process.on(signal, () => child.kill(signal));
  child.on("error", (e) => {
    process.stderr.write(e.message + "\n");
    process.exitCode = 1;
  });
  child.on("exit", (code, signal) => {
    process.exitCode = code ?? (signal === "SIGTERM" ? 143 : 130);
  });
}
