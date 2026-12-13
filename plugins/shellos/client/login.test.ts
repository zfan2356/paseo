import { expect, it } from "vitest";
import { workbenchLogin } from "./login.js";

const server = {
  host: `shellos-${"a".repeat(32)}.localhost`,
  port: 32467,
  password: "b".repeat(64),
};

it("uses native form authentication without credentials in the workbench URL", () => {
  const path = "/home/代码 + #50%/src";
  const { url, body } = workbenchLogin({ ...server, path, kind: "folder" });
  expect(url).not.toContain(server.password);
  expect(new URL(url).searchParams.get("folder")).toBe(path);
  expect(new URLSearchParams(new TextDecoder().decode(body)).get("password")).toBe(server.password);
});

it.each(["/home/目录 #1/percent%2F+%23.md", "/a?#.py", "/代码/100%.txt"])(
  "preserves a literal path through both URI layers in %s",
  (path) => {
    const { url } = workbenchLogin({ ...server, path, kind: "file" });
    const query = new URL(url).searchParams;
    expect(query.get("folder")).toBe(path.slice(0, path.lastIndexOf("/")) || "/");
    const [[key, uri]] = JSON.parse(query.get("payload")!);
    expect(key).toBe("openFile");
    expect(decodeURIComponent(uri)).toBe(`vscode-remote://${server.host}:${server.port}${path}`);
  },
);
