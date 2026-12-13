import type { EditorEndpoint } from "../shared/contracts.js";

export function workbenchLogin(endpoint: EditorEndpoint) {
  const url = new URL(`http://${endpoint.host}:${endpoint.port}/login`);
  if (endpoint.kind === "folder") url.searchParams.set("folder", endpoint.path);
  else {
    // VS Code decodes the URI *after* decoding the outer payload query.
    const file = endpoint.path.split("/").map(encodeURIComponent).join("/");
    url.searchParams.set("folder", endpoint.path.slice(0, endpoint.path.lastIndexOf("/")) || "/");
    url.searchParams.set(
      "payload",
      JSON.stringify([["openFile", `vscode-remote://${url.host}${file}`]]),
    );
  }
  const body = new URLSearchParams({ password: endpoint.password, base: "/", href: url.href });
  return { url: url.href, body: new TextEncoder().encode(body.toString()) };
}
