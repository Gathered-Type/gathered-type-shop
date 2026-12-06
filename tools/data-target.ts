// Data tools run against the local beta. An owner-authorized cutover may run
// them against a hosted database (directly or through an SSH tunnel), but only
// with --cutover and CUTOVER_TARGET naming that database as host:port/name, so
// a stray DATABASE_URL cannot be written to.
const LOCAL = ["127.0.0.1", "localhost", "::1", "[::1]"];
// compose.yaml publishes the local beta database on this fixed port; a tunnel
// to a hosted database uses another port and still needs --cutover.
const LOCAL_PORT = "55432";
export function dataTarget(
  env: Record<string, string | undefined> = process.env,
  argv: string[] = process.argv,
) {
  const url = new URL(env.DATABASE_URL || "postgres://missing");
  const target = `${url.hostname}:${url.port || "5432"}${url.pathname}`;
  if (argv.includes("--cutover")) {
    if (env.CUTOVER_TARGET !== target)
      throw Error(
        `A cutover run must name its database: set CUTOVER_TARGET=${target} to confirm it.`,
      );
    return { kind: "cutover" as const, target };
  }
  if (
    env.APP_ENV !== "local" ||
    !LOCAL.includes(url.hostname) ||
    url.port !== LOCAL_PORT
  )
    throw Error(
      "Without --cutover, data tools run only against the local beta database.",
    );
  return { kind: "local" as const, target };
}
