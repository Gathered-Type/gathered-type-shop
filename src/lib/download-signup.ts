import { api } from "./shop-api";

export async function signup(data: unknown) {
  const result = await api("downloads/signup", data);
  if (result?.ok !== true || typeof result.newsletter !== "boolean")
    throw Error("Your signup could not be confirmed. Please try again.");
  return result as { ok: true; newsletter: boolean };
}
