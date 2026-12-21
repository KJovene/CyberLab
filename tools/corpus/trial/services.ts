/** Services des mondes d'essai : leur description en données, et leur construction pour le moteur TypeScript. */
import { createHttpService, type HttpRoute } from "@/engine/services/http";
import type { HttpRequest, HttpResponse, Service } from "@/engine/world/types";

export type RouteSpec = { method: string; path: string } & (
  | { kind: "fixed"; status: number; headers: [string, string][]; body: string }
  /** Renvoie ce que le service a compris de la requête. */
  | { kind: "echo" }
);
export type ServiceSpec =
  | { kind: "tcp"; port: number; name: string; version: string }
  | { kind: "http"; port: number; version: string; apacheConfig: string[]; routes: RouteSpec[] };

function echo(request: HttpRequest): HttpResponse {
  // Ordre des octets, celui des clés d'un `BTreeMap` de Rust.
  const sorted = (fields: Record<string, string>) => Object.entries(fields).sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  const host = Object.entries(request.headers).find(([name]) => name.toLowerCase() === "host")?.[1] ?? null;
  const seen = [request.method, request.path, sorted(request.query), sorted(request.form), request.body, host];
  return { status: 200, headers: {}, body: `${JSON.stringify(seen)}\n` };
}

const buildRoute = (route: RouteSpec): HttpRoute => ({
  method: route.method,
  path: route.path,
  handle: route.kind === "echo" ? echo : () => ({ status: route.status, headers: Object.fromEntries(route.headers), body: route.body }),
});

export function buildService(spec: ServiceSpec): Service {
  if (spec.kind === "tcp") return { port: spec.port, protocol: "tcp", name: spec.name, version: spec.version };
  const { port, version, apacheConfig, routes } = spec;
  return createHttpService({ port, version, routes: routes.map(buildRoute), ...(apacheConfig.length > 0 ? { apacheConfig } : {}) });
}
