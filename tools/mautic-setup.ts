import {
  MauticClient,
  mauticConfiguration,
  publicMarketingError,
} from "../src/server/mautic";
const apply = process.argv.includes("--apply");
try {
  const target = process.argv.find((s) => s.startsWith("--target="))?.slice(9);
  if (apply && target !== mauticConfiguration().origin)
    throw Error(
      "Apply requires --target= with the exact configured Mautic origin",
    );
  const result = await new MauticClient().setup(apply);
  console.log(JSON.stringify(result, null, 2));
} catch (e) {
  console.error(
    e instanceof Error && e.message.startsWith("Apply requires")
      ? e.message
      : publicMarketingError(e),
  );
  process.exitCode = 1;
}
