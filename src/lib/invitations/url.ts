import "server-only";
import { publicEnv } from "@/lib/env/public";

/** The one place the registration URL is built: email and copied link are identical. */
export function invitationUrl(rawToken: string) {
  return new URL(`/invite/${rawToken}`, publicEnv.NEXT_PUBLIC_APP_URL).href;
}
