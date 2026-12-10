/**
 * scripts/mirror-optcg-images.sh run for real, with `curl`, `aws` and `sleep`
 * replaced by stand-ins on PATH (LATER row 144). The script used to trust a
 * download's exit code alone, so a 200 that was not an image (a maintenance
 * page) was uploaded as `<KEY>.png`, under a key the image host must never
 * overwrite. It now reads the PNG signature before the upload.
 *
 * Nothing here can reach the bucket or Bandai: the stand-ins come first on
 * PATH, the endpoint is an `.invalid` host, and the "bucket" is a folder the
 * `aws` stand-in copies into.
 */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

const SCRIPT = resolve("scripts/mirror-optcg-images.sh");
const BANDAI = "https://en.onepiece-cardgame.com/images/cardlist/card";

/** `curl`: the URL's file name decides the answer; the body goes to `-o`. */
const CURL = `#!/usr/bin/env bash
out="" url=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift 2 ;;
    https://*) url="$1"; shift ;;
    -m|-A|--retry) shift 2 ;;
    *) shift ;;
  esac
done
case "$url" in
  *refused*) exit 22 ;;
  *page*) printf '<!doctype html><title>Maintenance</title>' > "$out" ;;
  *empty*) : > "$out" ;;
  *) printf '\\x89PNG\\r\\n\\x1a\\nIHDR-and-the-rest' > "$out" ;;
esac
`;

/** `aws`: lists an empty bucket; a recursive `s3 cp` copies the staged files into $FAKE_BUCKET. */
const AWS = `#!/usr/bin/env bash
echo "$*" >> "$FAKE_BUCKET/../aws-calls.log"
if [ "$1" = "s3" ] && [ "$2" = "cp" ]; then
  cp "$3"/* "$FAKE_BUCKET"/
fi
exit 0
`;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function runMirror(rows: [key: string, file: string][]) {
  const root = mkdtempSync(join(tmpdir(), "mirror-script-"));
  dirs.push(root);
  const bin = join(root, "bin");
  const bucket = join(root, "bucket");
  mkdirSync(bin);
  mkdirSync(bucket);
  mkdirSync(join(root, ".optcg-images"));
  for (const [name, body] of [
    ["curl", CURL],
    ["aws", AWS],
    ["sleep", "#!/usr/bin/env bash\nexit 0\n"],
  ] as const) {
    writeFileSync(join(bin, name), body);
    chmodSync(join(bin, name), 0o755);
  }
  writeFileSync(
    join(root, ".optcg-images", "manifest.tsv"),
    rows.map(([key, file]) => `${key}\t${BANDAI}/${file}\n`).join(""),
  );
  const run = spawnSync("bash", [SCRIPT], {
    cwd: root,
    encoding: "utf8",
    // Only these: nothing of the real environment reaches the script.
    env: {
      NODE_ENV: "test",
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      TMPDIR: root,
      FAKE_BUCKET: bucket,
      R2_ENDPOINT: "https://r2.invalid",
      R2_ACCESS_KEY_ID: "test",
      R2_SECRET_ACCESS_KEY: "test",
      R2_BUCKET: "test-bucket",
    },
  });
  return {
    status: run.status,
    out: run.stdout + run.stderr,
    uploaded: readdirSync(bucket).sort(),
    awsCalled: (verb: string) =>
      existsSync(join(root, "aws-calls.log")) &&
      spawnSync("grep", ["-c", `^s3 ${verb} `, join(root, "aws-calls.log")], {
        encoding: "utf8",
      }).stdout.trim() !== "0",
  };
}

describe("scripts/mirror-optcg-images.sh", () => {
  it("uploads a download that is a PNG and drops one that is not, whatever curl's exit code (LATER row 144)", () => {
    const run = runMirror([
      ["OP01-001", "OP01-001.png"],
      ["OP01-002", "page-OP01-002.png"],
      ["OP01-003", "empty-OP01-003.png"],
      ["OP01-004", "refused-OP01-004.png"],
    ]);
    expect(run.uploaded).toEqual(["OP01-001.png"]);
    expect(run.out).toContain("WARN: the download for OP01-002 is not a PNG");
    expect(run.out).toContain("WARN: the download for OP01-003 is not a PNG");
    expect(run.out).toContain("WARN: download failed for OP01-004");
    expect(run.out).toContain("4 in manifest, 0 already mirrored, 1 uploaded, 3 failed, 0 skipped");
    expect(run.status).toBe(0);
  });

  it("a night on which every answer is a page uploads nothing and goes red, like a night of failed downloads", () => {
    const run = runMirror([
      ["OP01-001", "page-OP01-001.png"],
      ["OP01-002", "page-OP01-002.png"],
    ]);
    expect(run.uploaded).toEqual([]);
    expect(run.awsCalled("cp")).toBe(false);
    expect(run.awsCalled("ls")).toBe(true);
    expect(run.out).toContain("2 in manifest, 0 already mirrored, 0 uploaded, 2 failed, 0 skipped");
    expect(run.status).toBe(1);
  });
});
