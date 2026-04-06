export function slugToPath(slug: string): string {
  const effective = slug.endsWith("/") || slug === "" ? slug + "index" : slug;
  return "/" + effective + ".mdx";
}

export function normalizePath(p: string): string {
  const parts = p.split("/").filter(Boolean);
  const resolved: string[] = [];
  for (const part of parts) {
    if (part === ".") continue;
    if (part === "..") {
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return "/" + resolved.join("/");
}
