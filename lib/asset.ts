const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";

/** Prefix a /public path with the deploy base path (empty on the Workers deployment; only set for a subpath host). */
export function asset(path: string) {
  return basePath + path;
}
