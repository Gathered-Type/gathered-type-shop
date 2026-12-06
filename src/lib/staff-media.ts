import { requestJson, signInRequiredError } from "./shop-api";

export async function uploadMedia(locale: string, body: FormData) {
  try {
    return await requestJson(`/api/media?locale=${locale}`, {
      method: "POST",
      body,
      credentials: "same-origin",
    });
  } catch (error) {
    // Payload upload access returns 403 for both anonymous and forbidden staff.
    // Check identity before offering reauthentication; never reinterpret an
    // authenticated role refusal as an expired session, or repeat the upload.
    if ((error as { status?: number }).status === 403) {
      const identity = await requestJson("/api/users/me");
      if (!identity?.user || identity.user.disabled)
        throw signInRequiredError("unauthorized");
    }
    throw error;
  }
}
