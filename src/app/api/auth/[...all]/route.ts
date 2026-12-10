import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/server/auth";

// Instance créée à la première requête (jamais pendant `next build`).
export function GET(request: Request) {
  return toNextJsHandler(getAuth()).GET(request);
}

export function POST(request: Request) {
  return toNextJsHandler(getAuth()).POST(request);
}
