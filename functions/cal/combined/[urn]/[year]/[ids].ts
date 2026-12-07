// The combined calendar for a family with children in several classes:
// /cal/combined/<urn>/<year>/<classId>_<classId>.ics. All the logic, and its
// tests, are in scripts/combined.ts; this file only adapts it to Pages.
//
// Only /cal/combined/* invokes this (public/_routes.json), so every other
// request, including every static .ics, stays a free static-asset request.
// _headers doesn't apply to Function responses: combinedFeed sets its own.

import { combinedFeed } from "../../../../../scripts/combined.ts";

interface Env {
  ASSETS: { fetch(input: URL | string): Promise<Response> };
}

interface Context {
  request: Request;
  env: Env;
  params: Record<string, string | string[]>;
}

const one = (v: string | string[] | undefined): string => (typeof v === "string" ? v : "");

export async function onRequest({ request, env, params }: Context): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD")
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });

  const result = await combinedFeed(
    { urn: one(params.urn), year: one(params.year), ids: one(params.ids) },
    async (path) => {
      const res = await env.ASSETS.fetch(new URL(path, request.url));
      // Pages can answer a missing file with an HTML page rather than a 404,
      // so anything that isn't JSON means "no data for this school and year".
      if (res.status === 404 || !(res.headers.get("Content-Type") ?? "").includes("json")) return undefined;
      if (!res.ok) throw new Error(`${path}: ${res.status}`);
      return res.json();
    },
  );

  return new Response(request.method === "HEAD" ? null : result.body, { status: result.status, headers: result.headers });
}
