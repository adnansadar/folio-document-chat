import { betterAuth } from "better-auth";
import { db } from "./db";
import { config } from "./config";

export const auth = betterAuth({
  database: db,
  baseURL: config.APP_ORIGIN,
  secret: config.BETTER_AUTH_SECRET,
  emailAndPassword: { enabled: true, minPasswordLength: 8, maxPasswordLength: 128 },
  advanced: { useSecureCookies: config.APP_ORIGIN.startsWith("https://") },
  rateLimit: {
    enabled: true,
    customRules: {
      "/sign-up/email": { window: 60, max: 5 },
      "/sign-in/email": { window: 60, max: 10 },
    },
  },
});
