import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readFile, readdir, rename, unlink } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const defaultManifest = join(root, "src-tauri/tests/fixtures/adr0263/manifest.json");
const defaultRecords = join(root, "docs/epub-reader-checks/observations");
const shaPattern = /^[a-f0-9]{64}$/;

function options(values) {
  const result = {};
  for (let index = 0; index < values.length; index += 2) {
    const key = values[index];
    if (!key?.startsWith("--") || index + 1 >= values.length || result[key] !== undefined) {
      throw new Error(`Invalid or repeated option: ${key ?? "(missing)"}`);
    }
    result[key] = values[index + 1];
  }
  return result;
}

function checkOptions(args, allowed) {
  for (const key of Object.keys(args)) {
    if (!allowed.includes(key)) throw new Error(`Unknown option: ${key}`);
  }
}

function required(args, name) {
  const value = args[`--${name}`];
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`--${name} is required`);
  }
  return value.trim();
}

function anchorValue(value) {
  return value ?? "";
}

async function manifestBook(args) {
  const path = args["--manifest"] ?? defaultManifest;
  const manifest = JSON.parse(await readFile(path, "utf8"));
  const book = manifest.books?.find(entry => entry.id === required(args, "book"));
  if (!book || !shaPattern.test(book.sha256) || !Array.isArray(book.items)) {
    throw new Error("Book is absent or invalid in manifest");
  }
  if (isAbsolute(book.path) || !book.path || book.path.split(/[\\/]/).includes("..")) {
    throw new Error("Book path must stay inside manifest directory");
  }
  const epubPath = resolve(dirname(path), book.path);
  if (!epubPath.startsWith(`${resolve(dirname(path))}${sep}`)) {
    throw new Error("Book path must stay inside manifest directory");
  }
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(args["--epub"] ?? epubPath)) digest.update(chunk);
  const actualSha = digest.digest("hex");
  if (actualSha !== book.sha256) {
    throw new Error(`EPUB SHA-256 mismatch: manifest=${book.sha256} file=${actualSha}`);
  }
  return book;
}

async function history(args) {
  const sha = required(args, "sha");
  if (!shaPattern.test(sha)) throw new Error("--sha must be a lowercase SHA-256 digest");
  const chapter = required(args, "chapter");
  const anchor = anchorValue(args["--anchor"]);
  const directory = join(args["--records"] ?? defaultRecords, sha);
  let filenames;
  try {
    filenames = (await readdir(directory)).filter(name => name.endsWith(".json"));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const events = await Promise.all(filenames.map(async name => JSON.parse(await readFile(join(directory, name), "utf8"))));
  return events
    .filter(event => event.epubSha256 === sha && event.chapter === chapter && anchorValue(event.anchor) === anchor)
    .sort((a, b) => a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id));
}

async function record(args) {
  const book = await manifestBook(args);
  const chapter = required(args, "chapter");
  const anchor = anchorValue(args["--anchor"]);
  const item = book.items.find(entry => entry.chapter === chapter && anchorValue(entry.anchor) === anchor);
  if (!item || typeof item.expected !== "string" || !item.expected.trim()) {
    throw new Error("Inspection item is absent or invalid in manifest");
  }
  const reader = required(args, "reader");
  const hasActual = args["--actual"] !== undefined;
  const hasPending = args["--pending"] !== undefined;
  if (hasActual === hasPending) throw new Error("Specify exactly one of --actual and --pending");
  const version = hasActual ? required(args, "version") : args["--version"]?.trim();
  const platform = hasActual ? required(args, "platform") : args["--platform"]?.trim();
  const detail = hasActual ? { status: "observed", actual: required(args, "actual") } : { status: "pending", reason: required(args, "pending") };
  const event = {
    schemaVersion: 1,
    id: randomUUID(),
    recordedAt: new Date().toISOString(),
    bookId: book.id,
    epubSha256: book.sha256,
    chapter,
    anchor,
    expected: item.expected,
    reader,
    ...(version ? { version } : {}),
    ...(platform ? { platform } : {}),
    ...detail,
  };
  const directory = join(args["--records"] ?? defaultRecords, book.sha256);
  await mkdir(directory, { recursive: true });
  const temporary = join(directory, `.${event.id}.tmp`);
  const destination = join(directory, `${event.id}.json`);
  try {
    const file = await open(temporary, "wx");
    try {
      await file.writeFile(`${JSON.stringify(event, null, 2)}\n`);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporary, destination);
  } catch (error) {
    await unlink(temporary).catch(cleanupError => {
      if (cleanupError.code !== "ENOENT") throw cleanupError;
    });
    throw error;
  }
  return event;
}

const usage = `Usage:
  node scripts/adr0263-record.mjs items --book ID [--epub PATH] [--manifest PATH]
  node scripts/adr0263-record.mjs record --book ID --chapter HREF [--anchor ID] --reader NAME (--actual TEXT --version VERSION --platform OS | --pending REASON) [--epub PATH] [--manifest PATH] [--records DIR]
  node scripts/adr0263-record.mjs history --sha SHA256 --chapter HREF [--anchor ID] [--records DIR]`;

async function main() {
  const [command, ...values] = process.argv.slice(2);
  if (!command || command === "--help") {
    process.stdout.write(`${usage}\n`);
    return;
  }
  const args = options(values);
  if (command === "items") {
    checkOptions(args, ["--book", "--epub", "--manifest"]);
    const book = await manifestBook(args);
    process.stdout.write(`${JSON.stringify({ bookId: book.id, epubSha256: book.sha256, items: book.items }, null, 2)}\n`);
  } else if (command === "record") {
    checkOptions(args, ["--book", "--chapter", "--anchor", "--reader", "--version", "--platform", "--actual", "--pending", "--epub", "--manifest", "--records"]);
    process.stdout.write(`${JSON.stringify(await record(args), null, 2)}\n`);
  } else if (command === "history") {
    checkOptions(args, ["--sha", "--chapter", "--anchor", "--records"]);
    process.stdout.write(`${JSON.stringify(await history(args), null, 2)}\n`);
  } else {
    throw new Error(`Unknown command: ${command}\n${usage}`);
  }
}

main().catch(error => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
