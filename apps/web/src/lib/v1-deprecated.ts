import { NextResponse } from "next/server";

/**
 * Soft-deprecate V1 HTTP surfaces that predate the Campus / Floor IA.
 * Endpoints stay callable for MCP, scripts, and older clients; responses carry
 * Deprecation / Sunset / Link headers so consumers can migrate.
 */
export const V1_DEPRECATED_HEADERS = {
  Deprecation: "true",
  Sunset: "Sat, 22 May 2027 00:00:00 GMT",
  Link: '</dashboard/campus>; rel="successor-version"',
  "X-Alphabot-API-Status": "v1-deprecated",
} as const;

export function v1DeprecatedJson(
  body: unknown,
  init?: { status?: number; headers?: HeadersInit },
): NextResponse {
  const headers = new Headers(init?.headers);
  for (const [key, value] of Object.entries(V1_DEPRECATED_HEADERS)) {
    if (!headers.has(key)) headers.set(key, value);
  }
  return NextResponse.json(body, { status: init?.status ?? 200, headers });
}
