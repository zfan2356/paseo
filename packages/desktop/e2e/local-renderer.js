const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const { join } = require("node:path");

const ui = "Contents/Resources/app-dist";
const binary = "Contents/MacOS/Paseo";

function signatureOffset(file) {
  const commands = execFileSync("/usr/bin/otool", ["-l", file], { encoding: "utf8" });
  const signatures = [
    ...commands.matchAll(/cmd LC_CODE_SIGNATURE\s+cmdsize \d+\s+dataoff (\d+)\s+datasize (\d+)/g),
  ];
  assert.equal(signatures.length, 1, "Expected a single-architecture executable");
  const [, offset, size] = signatures[0];
  assert.equal(Number(offset) + Number(size), fs.statSync(file).size);
  return Number(offset);
}

function verifyPayload(installed, candidate, build) {
  function compare(relative) {
    const renderer = relative === ui || relative.startsWith(`${ui}/`);
    const from = join(renderer ? build : installed, relative);
    const to = join(candidate, relative);
    const original = fs.lstatSync(from);
    const actual = fs.lstatSync(to);
    if (original.isDirectory()) {
      assert(actual.isDirectory(), relative);
      const names = fs.readdirSync(from).sort();
      assert.deepEqual(fs.readdirSync(to).sort(), names, relative);
      for (const name of names) compare(join(relative, name));
      return;
    }
    assert.equal(actual.mode, original.mode, relative);
    if (original.isSymbolicLink()) {
      assert(!renderer, relative);
      assert.equal(fs.readlinkSync(to), fs.readlinkSync(from), relative);
      return;
    }
    assert(original.isFile(), relative);
    if (relative === "Contents/_CodeSignature/CodeResources") return;
    // Only the signature at the end of the launcher can change with the resource seal.
    const end = relative === binary ? signatureOffset(from) : original.size;
    assert.equal(relative === binary ? signatureOffset(to) : actual.size, end, relative);
    assert(
      fs.readFileSync(from).subarray(0, end).equals(fs.readFileSync(to).subarray(0, end)),
      relative,
    );
  }
  compare("");
  const archive = "Contents/Resources/app.asar";
  assert(
    fs.readFileSync(join(candidate, archive)).equals(fs.readFileSync(join(build, archive))),
    archive,
  );
}

function verifyLocalRenderer(appPath, build) {
  assert.equal(process.platform, "darwin");
  const installed = "/Applications/Paseo.app";
  assert.notEqual(fs.realpathSync(appPath), fs.realpathSync(installed));
  assert.notEqual(fs.realpathSync(appPath), fs.realpathSync(build));
  const sign = (...args) =>
    execFileSync("/usr/bin/codesign", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  sign("--verify", "--deep", "--strict", installed);
  const requirement = sign("-d", "-r-", installed)
    .trim()
    .replace(/^designated => /, "");
  assert.match(
    requirement,
    /^identifier "sh\.paseo\.desktop" and certificate root = H"[a-f0-9]{40}"$/i,
  );
  sign("--verify", "--deep", "--strict", `-R=${requirement}`, appPath);
  assert.equal(sign("-d", "-r-", appPath).trim(), `designated => ${requirement}`);
  const info = spawnSync("/usr/bin/codesign", ["-d", "-vvv", appPath], { encoding: "utf8" });
  assert.equal(info.status, 0);
  assert.match(info.stderr, /^Authority=Paseo Local$/m);
  assert.match(info.stderr, /^TeamIdentifier=not set$/m);
  assert.match(info.stderr, /flags=0x10000\(runtime\)/);
  assert.equal(
    sign("-d", "--entitlements", ":-", appPath),
    sign("-d", "--entitlements", ":-", installed),
  );
  verifyPayload(installed, appPath, build);
  const index = fs.readFileSync(join(appPath, ui, "index.html"), "utf8");
  const entry = index.match(/index-[a-f0-9]+\.js/)?.[0];
  assert(entry, "Expected a versioned desktop entry script");
  return async function verifyRenderer(page) {
    const scripts = await page.evaluate(() =>
      Array.from(document.scripts, (script) => script.src.split("/").pop()),
    );
    assert(scripts.includes(entry), `Renderer did not load ${entry}`);
    console.log(`Verified local renderer ${entry}`);
  };
}

module.exports = { verifyPayload, verifyLocalRenderer };

if (require.main === module) {
  const [appPath, build] = process.argv.slice(2);
  assert(appPath && build, "Usage: node local-renderer.js <candidate.app> <fresh-build.app>");
  require("./packaged-app-smoke.js")
    .smokeLocalRendererUpdate(appPath, build)
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
}
