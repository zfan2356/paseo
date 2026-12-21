import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TodeEditor } from "./editor.js";

let root: string;
let editor: TodeEditor;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "editor-test-"));
  editor = new TodeEditor(root);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await editor.dispose();
  await rm(root, { recursive: true, force: true });
});
async function install(version: string, script: string) {
  const bin = path.join(root, "code-server", version, "bin");
  await mkdir(bin, { recursive: true });
  await writeFile(path.join(bin, "code-server"), `#!/usr/bin/env node\n${script}`, { mode: 0o700 });
}

it("reports missing installation and profile paths before launching", async () => {
  await expect(editor.open(root)).rejects.toThrow("code-server");
  await install("4.10.0", "process.exit(1)");
  await expect(editor.open(root)).rejects.toThrow("user-data");
  await mkdir(path.join(root, "vscode/user-data"), { recursive: true });
  await expect(editor.open(root)).rejects.toThrow("extensions");
});

async function profile() {
  await mkdir(path.join(root, "vscode/user-data"), { recursive: true });
  await mkdir(path.join(root, "vscode/extensions"));
}
const launcher = `
 const fs=require('node:fs');
 fs.appendFileSync('starts', JSON.stringify({pid:process.pid,args:process.argv.slice(2),runtime:process.env.TMPDIR})+'\\n');
 setInterval(()=>{},10000);
`;
const listening = `console.log('HTTP server listening on http://127.0.0.1:43210/');`;
async function starts() {
  const records = await readFile(path.join(root, "starts"), "utf8");
  return records
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as { pid: number; args: string[]; runtime: string });
}

it("shares an isolated numeric-version launch and replaces it after exit", async () => {
  await profile();
  await install("4.9.0", "process.exit(1)");
  await install("latest", "process.exit(1)");
  await install(
    "4.10.0",
    launcher +
      `
 if(process.env.PORT || process.env.CODE_SERVER_HOST || process.env.HASHED_PASSWORD || process.env.VSCODE_IPC_HOOK_CLI || !process.env.PASSWORD)process.exit(1);
 ` +
      listening,
  );
  for (const name of ["PORT", "CODE_SERVER_HOST", "HASHED_PASSWORD", "VSCODE_IPC_HOOK_CLI"])
    vi.stubEnv(name, "invalid");
  const file = path.join(root, "example.txt");
  await writeFile(file, "");
  const [folder, opened] = await Promise.all([editor.open(root), editor.open(file)]);
  expect(folder.kind).toBe("folder");
  expect(opened.kind).toBe("file");
  expect(opened.path).toBe(file);
  expect(folder.host).toMatch(/^shellos-[a-f0-9]+\.localhost$/);
  expect(folder.password.length).toBeGreaterThanOrEqual(43);
  expect(folder.password === opened.password).toBe(true);
  expect((await editor.open(root)).host).toBe(folder.host);
  const records = await starts();
  expect(records).toHaveLength(1);
  const { pid, args, runtime } = records[0];
  expect(args.includes(folder.password)).toBe(false);
  expect(args).toEqual(
    expect.arrayContaining([
      "127.0.0.1:0",
      "password",
      path.join(root, "vscode/extensions"),
      path.join(root, "vscode/user-data"),
      path.join(runtime, "config.yaml"),
      path.join(runtime, "session.sock"),
      "--disable-workspace-trust",
    ]),
  );
  process.kill(pid, "SIGKILL");
  await vi.waitFor(async () => expect((await editor.open(root)).host).not.toBe(folder.host));
  const replacement = await editor.open(file);
  expect(replacement.password !== folder.password).toBe(true);
  await editor.dispose();
  const second = (await starts())[1];
  expect(() => process.kill(second.pid, 0)).toThrow();
  await expect(readFile(path.join(second.runtime, "config.yaml"))).rejects.toMatchObject({
    code: "ENOENT",
  });
  await expect(editor.open(root)).rejects.toThrow("disposed");
});

it("cancels a pending launch during disposal", async () => {
  await profile();
  await install("4.10.0", launcher);
  const pending = expect(editor.open(root)).rejects.toThrow("exited");
  await vi.waitFor(starts);
  await editor.dispose();
  await pending;
  const [{ pid }] = await starts();
  expect(() => process.kill(pid, 0)).toThrow();
});

it("cleans up a timed-out launch and permits a fresh attempt", async () => {
  await profile();
  await install("4.10.0", launcher);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const pending = expect(editor.open(root)).rejects.toThrow("timed out");
    const [{ pid }] = await vi.waitFor(starts);
    await vi.advanceTimersByTimeAsync(30000);
    await pending;
    expect(() => process.kill(pid, 0)).toThrow();
  } finally {
    vi.useRealTimers();
  }
  await install("4.11.0", launcher + listening);
  expect((await editor.open(root)).port).toBe(43210);
});

it("preloads only once with an unauthenticated loopback GET and keeps the profile available", async () => {
  await profile();
  await install(
    "4.10.0",
    launcher +
      `
    const http = require('node:http');
    const server = http.createServer((req,res)=>{
      fs.appendFileSync('warmup',JSON.stringify([req.method,req.url,!!req.headers.authorization,!!req.headers.cookie])+'\\n');
      res.writeHead(302,{Location:'/login'}).end();
    });
    server.listen(0,'127.0.0.1',()=>console.log('HTTP server listening on http://127.0.0.1:'+server.address().port+'/'));
  `,
  );
  editor.warm();
  editor.warm();
  await editor.open(root);
  await vi.waitFor(async () =>
    expect(await readFile(path.join(root, "warmup"), "utf8")).toBe('["GET","/",false,false]\n'),
  );
  expect(await starts()).toHaveLength(1);
});

const cli = `
  const http=require('node:http');
  const listener=http.createServer((req,res)=>{
    let body='';
    req.on('data',chunk=>body+=chunk);
    req.on('end',()=>{fs.appendFileSync('opens',body+'\\n');res.writeHead(200).end('null');});
  });
  const socketPath=process.env.TMPDIR+'/vscode-ipc-'+require('node:crypto').randomUUID()+'.sock';
  const registry=http.createServer((req,res)=>{
    const active=fs.existsSync('outside')?'/tmp/not-our-instance.sock':socketPath;
    res.writeHead(200).end(JSON.stringify({socketPath:active}));
  });
  listener.listen(socketPath,()=>registry.listen(process.env.TMPDIR+'/session.sock',()=>{${listening}}));
`;

it("reuses only the same live folder and preserves literal characters in file URIs", async () => {
  await profile();
  await install("4.10.0", launcher + cli);
  const file = path.join(root, "文 档 %2F #1.md");
  await writeFile(file, "# Hello");
  const first = await editor.open(root);
  expect(first.reuseId).toBeTruthy();
  const open = await editor.open(file, first.reuseId);
  expect(open.kind).toBe("folder");
  expect(open.path).toBe(root);
  expect(open.reuseId).toBe(first.reuseId);
  const command = await readFile(path.join(root, "opens"), "utf8");
  expect(decodeURIComponent(JSON.parse(command).fileURIs[0])).toBe(`file://${file}`);
  expect((await editor.open(file, "another-guest")).kind).toBe("file");
  expect((await editor.open(file, first.reuseId)).kind).toBe("file");
  expect(await readFile(path.join(root, "opens"), "utf8")).toBe(command);
});

it("does not send sibling paths to the folder guest", async () => {
  await profile();
  await install("4.10.0", launcher + cli);
  const sub = path.join(root, "src");
  await mkdir(sub);
  const file = path.join(root, "src-other.ts");
  await writeFile(file, "export default 1;");
  const { reuseId } = await editor.open(sub);
  expect((await editor.open(file, reuseId)).kind).toBe("file");
  await expect(readFile(path.join(root, "opens"), "utf8")).rejects.toMatchObject({
    code: "ENOENT",
  });
});

it("declines a session registry result outside this launch", async () => {
  await profile();
  await install("4.10.0", launcher + cli);
  const file = path.join(root, "outside");
  await writeFile(file, "");
  const { reuseId } = await editor.open(root);
  expect((await editor.open(file, reuseId)).kind).toBe("file");
  await expect(readFile(path.join(root, "opens"), "utf8")).rejects.toMatchObject({
    code: "ENOENT",
  });
});
