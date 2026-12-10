import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().url(),
  BETTER_AUTH_SECRET: z.string().min(32),
  APP_ORIGIN: z.url({ protocol: /^https?$/ }).default(process.env.RENDER_EXTERNAL_URL || "http://localhost:3000")
    .transform((url) => new URL(url).origin),
  OPENAI_API_KEY: z.string().min(1),
  OPENAI_BASE_URL: z.url().optional(),
  OPENAI_CHAT_MODEL: z.string().min(1).default("gpt-5.4-mini"),
  OPENAI_EMBEDDING_MODEL: z.string().min(1).default("text-embedding-3-small"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().default("0.0.0.0"),
  NODE_ENV: z.string().optional(),
});

const result = schema.safeParse(process.env);
if (!result.success) {
  const keys = [...new Set(result.error.issues.map((issue) => issue.path.join(".")))];
  throw new Error("Missing or invalid environment settings: " + keys.join(", "));
}

export const config = result.data;
