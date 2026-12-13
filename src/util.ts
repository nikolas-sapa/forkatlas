import { createHash, randomBytes } from "node:crypto";
import { appendFile, mkdir, mkdtemp, open, readFile, readdir, readlink, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export class TimeoutError extends Error {
  readonly timeoutMs: number;

  constructor(label: string, timeoutMs: number) {
    super(`${label} timed out after ${timeoutMs}ms`);
    this.name = "TimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

export function generateRunId(now: Date = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  const stamp = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;
  return `fk-${stamp}-${randomBytes(3).toString("hex")}`;
}

export function utcDay(ms: number = Date.now()): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function utcDaysBetween(startMs: number, endMs: number): string[] {
  const start = Date.parse(`${utcDay(startMs)}T00:00:00.000Z`);
  const end = Date.parse(`${utcDay(endMs)}T00:00:00.000Z`);
  const days: string[] = [];
  for (let at = start; at <= end; at += 24 * 60 * 60 * 1000) {
    days.push(utcDay(at));
  }
  return days.length > 0 ? days : [utcDay(startMs)];
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

export async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(label, timeoutMs)), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function sha256Hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "number" || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  }
  if (typeof value === "object" && value !== undefined) {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter((entry) => entry[1] !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, entryValue]) => `${JSON.stringify(key)}:${canonicalJson(entryValue)}`);
    return `{${entries.join(",")}}`;
  }
  return "null";
}

export function hashServiceManifest(manifest: unknown): string {
  return sha256Hex(canonicalJson(manifest ?? {}));
}

type SecretPattern = {
  name: string;
  pattern: RegExp;
};

export const SECRET_PATTERNS: readonly SecretPattern[] = [
  { name: "boat_token", pattern: /\bbx_[A-Za-z0-9_-]{8,}\b/g },
  { name: "bearer_token", pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/gi },
  { name: "jwt", pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{3,}\b/g },
  { name: "openai_or_anthropic_key", pattern: /\bsk-(?:ant-)?[A-Za-z0-9_-]{10,}\b/g },
  { name: "github_token", pattern: /(?:\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b)/g },
  { name: "slack_token", pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { name: "aws_access_key", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { name: "google_api_key", pattern: /\bAIza[0-9A-Za-z_-]{20,}\b/g },
  { name: "private_key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
  { name: "generic_secret_assignment", pattern: /\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|secret|password|token)(?:\s*[:=]\s*)(?:["']?)[A-Za-z0-9_.~+/=-]{8,}(?:["']?)/gi },
];

export function redactString(input: string): string {
  let output = input;
  for (const { pattern } of SECRET_PATTERNS) {
    const fresh = new RegExp(pattern.source, pattern.flags);
    if (fresh.source.startsWith("\\b(?:api")) {
      output = output.replace(fresh, (match) => {
        const separatorMatch = match.match(/^([^:=]*?)(\s*[:=]\s*)(["']?)(.*)$/s);
        if (!separatorMatch) return "[REDACTED_SECRET]";
        const key = separatorMatch[1] ?? "";
        const separator = separatorMatch[2] ?? "";
        const quote = separatorMatch[3] ?? "";
        return `${key}${separator}${quote}[REDACTED_SECRET]${quote}`;
      });
    } else if (fresh.source.includes("Bearer")) {
      output = output.replace(fresh, (match) => match.startsWith("b") ? "bearer [REDACTED_SECRET]" : "Bearer [REDACTED_SECRET]");
    } else {
      output = output.replace(fresh, "[REDACTED_SECRET]");
    }
  }
  return output;
}

export type RedactionFinding = {
  pattern: string;
  count: number;
};

export function findRedactionFindings(input: string): RedactionFinding[] {
  const findings: RedactionFinding[] = [];
  for (const { name, pattern } of SECRET_PATTERNS) {
    const fresh = new RegExp(pattern.source, pattern.flags);
    const count = Array.from(input.matchAll(fresh)).length;
    if (count > 0) findings.push({ pattern: name, count });
  }
  return findings;
}

export function redactValue<T>(value: T): T {
  if (typeof value === "string") return redactString(value) as T;
  if (Array.isArray(value)) return value.map((entry) => redactValue(entry)) as T;
  if (typeof value === "object" && value !== null) {
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      output[key] = redactValue(entry);
    }
    return output as T;
  }
  return value;
}

async function ensureParentDir(filePath: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
}

export async function writeFileAtomic(filePath: string, contents: string | Buffer, opts: { redact?: boolean } = {}): Promise<void> {
  await ensureParentDir(filePath);
  const shouldRedact = opts.redact !== false;
  const output = typeof contents === "string" && shouldRedact ? redactString(contents) : contents;
  const temporaryPath = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await writeFile(temporaryPath, output);
    await rename(temporaryPath, filePath);
  } catch (error) {
    await rm(temporaryPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

export async function writeJsonAtomic(filePath: string, value: unknown, opts: { redact?: boolean } = {}): Promise<void> {
  const outputValue = opts.redact === false ? value : redactValue(value);
  await writeFileAtomic(filePath, `${JSON.stringify(outputValue, null, 2)}\n`, { redact: false });
}

export async function readJsonFile<T>(filePath: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(filePath, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function acquireFileLock(lockPath: string, timeoutMs: number): Promise<() => Promise<void>> {
  await ensureParentDir(lockPath);
  const started = Date.now();
  for (;;) {
    try {
      const handle = await open(lockPath, "wx");
      await handle.writeFile(JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
      let released = false;
      return async () => {
        if (released) return;
        released = true;
        await handle.close().catch(() => undefined);
        await unlink(lockPath).catch(() => undefined);
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const lockStat = await stat(lockPath).catch(() => undefined);
      if (lockStat && Date.now() - lockStat.mtimeMs > 120_000) {
        await unlink(lockPath).catch(() => undefined);
        continue;
      }
      if (Date.now() - started > timeoutMs) {
        throw new Error(`timed out acquiring file lock ${lockPath}`);
      }
      await sleep(25);
    }
  }
}

export async function withFileLock<T>(lockPath: string, fn: () => Promise<T>, timeoutMs = 10_000): Promise<T> {
  const release = await acquireFileLock(lockPath, timeoutMs);
  try {
    return await fn();
  } finally {
    await release();
  }
}

export async function updateJsonFileAtomic<T>(filePath: string, initialValue: T, update: (current: T) => T): Promise<T> {
  return withFileLock(`${filePath}.lock`, async () => {
    const current = (await readJsonFile<T>(filePath)) ?? initialValue;
    const next = update(current);
    await writeJsonAtomic(filePath, next);
    return next;
  });
}

function normalizeRelativePath(path: string): string {
  return path.split(sep).join("/");
}

function isIgnoredPath(relativePath: string, ignores: readonly string[]): boolean {
  const parts = relativePath.split("/").filter(Boolean);
  for (const rawIgnore of ignores) {
    const ignore = rawIgnore.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/+$/, "");
    if (ignore.length === 0) continue;
    if (ignore.includes("/")) {
      if (relativePath === ignore || relativePath.startsWith(`${ignore}/`)) return true;
    } else if (parts.includes(ignore)) {
      return true;
    }
  }
  return false;
}

type TreeEntry = {
  relativePath: string;
  absolutePath: string;
  kind: "file" | "symlink";
  size?: number;
};

async function collectTreeEntries(rootDir: string, subdir: string, ignores: readonly string[], output: TreeEntry[]): Promise<void> {
  const absoluteDir = subdir.length === 0 ? rootDir : join(rootDir, subdir);
  const dirents = await readdir(absoluteDir, { withFileTypes: true });
  for (const dirent of dirents) {
    const childRelative = normalizeRelativePath(subdir.length === 0 ? dirent.name : `${subdir}/${dirent.name}`);
    if (isIgnoredPath(childRelative, ignores)) continue;
    const absolutePath = join(absoluteDir, dirent.name);
    if (dirent.isSymbolicLink()) {
      output.push({ relativePath: childRelative, absolutePath, kind: "symlink" });
    } else if (dirent.isDirectory()) {
      await collectTreeEntries(rootDir, childRelative, ignores, output);
    } else if (dirent.isFile()) {
      output.push({ relativePath: childRelative, absolutePath, kind: "file", size: (await stat(absolutePath)).size });
    }
  }
}

function writeLengthPrefixed(hash: ReturnType<typeof createHash>, value: string | Buffer): void {
  const data = typeof value === "string" ? Buffer.from(value, "utf8") : value;
  const length = Buffer.alloc(8);
  length.writeBigUInt64BE(BigInt(data.length));
  hash.update(length);
  hash.update(data);
}

export async function hashFileTree(rootDir: string, opts: { ignores?: readonly string[] } = {}): Promise<string> {
  const absoluteRoot = resolve(rootDir);
  const ignores = opts.ignores ?? [".git"];
  const entries: TreeEntry[] = [];
  await collectTreeEntries(absoluteRoot, "", ignores, entries);
  entries.sort((left, right) => (left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0));
  const hash = createHash("sha256");
  for (const entry of entries) {
    hash.update(entry.relativePath, "utf8");
    hash.update(Buffer.from([0]));
    if (entry.kind === "symlink") {
      writeLengthPrefixed(hash, await readlink(entry.absolutePath));
    } else {
      const data = await readFile(entry.absolutePath);
      writeLengthPrefixed(hash, data);
    }
  }
  return hash.digest("hex");
}

export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

export function truncateText(value: string, maxLength = 2000): string {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, maxLength)}…[truncated ${value.length - maxLength} chars]`;
}

export type StructuredLogger = {
  filePath: string;
  debug(message: string, fields?: Record<string, unknown>): void;
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
  flush(): Promise<void>;
};

export async function createRunLogger(runDir: string, runId: string): Promise<StructuredLogger> {
  const filePath = join(runDir, "orchestrator.log");
  await mkdir(runDir, { recursive: true });
  let chain: Promise<void> = Promise.resolve();
  let firstError: unknown;

  const write = (level: string, message: string, fields: Record<string, unknown> = {}): void => {
    const line = `${JSON.stringify(redactValue({ ts: new Date().toISOString(), level, runId, message, ...fields }))}\n`;
    chain = chain.then(async () => {
      await appendFile(filePath, line, "utf8");
    }).catch((error: unknown) => {
      if (firstError === undefined) firstError = error;
    });
  };

  return {
    filePath,
    debug: (message, fields) => write("debug", message, fields),
    info: (message, fields) => write("info", message, fields),
    warn: (message, fields) => write("warn", message, fields),
    error: (message, fields) => write("error", message, fields),
    flush: async () => {
      await chain;
      if (firstError !== undefined) throw firstError;
    },
  };
}

export async function withTempDir<T>(prefix: string, fn: (dir: string) => Promise<T>): Promise<T> {
  const safePrefix = prefix.replace(/[^A-Za-z0-9_-]/g, "-");
  const dir = await mkdtemp(join(tmpdir(), safePrefix));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function listFilesRecursive(rootDir: string): Promise<string[]> {
  const output: string[] = [];
  async function walk(dir: string): Promise<void> {
    const dirents = await readdir(dir, { withFileTypes: true });
    for (const dirent of dirents) {
      const absolute = join(dir, dirent.name);
      if (dirent.isDirectory()) {
        await walk(absolute);
      } else if (dirent.isFile()) {
        output.push(absolute);
      }
    }
  }
  await walk(rootDir);
  output.sort();
  return output;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export function pathInside(parent: string, child: string): boolean {
  const rel = relative(resolve(parent), resolve(child));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}
