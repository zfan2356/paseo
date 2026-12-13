import { lstat } from "node:fs/promises";
import { request } from "node:http";
import { basename, dirname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";

function call(socketPath: string, path: string, body?: string) {
  return new Promise<string>((resolve, reject) => {
    const req = request(
      {
        socketPath,
        path,
        method: body ? "POST" : "GET",
        headers: { "content-type": "application/json" },
        signal: AbortSignal.timeout(1500),
      },
      (res) => {
        let result = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          result += chunk;
        });
        res.on("error", reject);
        res.on("end", () => {
          if (res.statusCode === 200) resolve(result);
          else reject(new Error("Tode CLI unavailable"));
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

// Trust changes restart the extension host and can leave stale sockets. Ask
// this code-server's private session registry which CLI is still connected.
export async function openInFolder(runtime: string, folder: string, file: string) {
  const local = relative(folder, file);
  if (local === ".." || local.startsWith("../")) return false;
  const entry = await call(
    join(runtime, "session.sock"),
    `/session?filePath=${encodeURIComponent(file)}`,
  );
  const socket: unknown = JSON.parse(entry)?.socketPath;
  if (
    typeof socket !== "string" ||
    dirname(socket) !== runtime ||
    !/^vscode-ipc-[a-f0-9-]{36}\.sock$/i.test(basename(socket)) ||
    !(await lstat(socket)).isSocket()
  )
    return false;
  await call(
    socket,
    "/",
    JSON.stringify({
      type: "open",
      fileURIs: [pathToFileURL(file).href],
      folderURIs: [],
      forceReuseWindow: true,
      gotoLineMode: false,
    }),
  );
  return true;
}
