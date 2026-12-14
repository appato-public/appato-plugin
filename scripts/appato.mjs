#!/usr/bin/env node
// appato CLI — a deliberately thin REST client. All real logic is server-side;
// this walks files, holds a token, and relays deploy results. Agents drive it
// (see the appato skill), so stdout messages are written for them too.
//
// Anchoring: commands find their app by walking UP from cwd to the nearest
// appato.json (the app root). With no app above, `status` instead looks one
// level DOWN for checked-out apps and lists the org's apps — so launching in
// an app, a subdir of an app, or a directory of apps all orient correctly.
// There is one piece of other state and no more: `.appato/base.json`, the
// version a checkout started from (docs/SYNC.md S38). It cannot be derived —
// once a file is edited the local set hash matches no pushed version — and
// without it a push cannot name its parent and sync cannot merge. No
// registry, no content cache, no other markers.

//
// GENERATED FILE — do not edit. Authored in cli/src/*.mjs; rebuild with
// `npm run build:cli`. `npm run verify` fails when this file is stale.

import { isUtf8 } from "node:buffer";
import { execSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  accessSync,
  closeSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join, relative, sep } from "node:path";
import { createInterface } from "node:readline";
import { gzipSync } from "node:zlib";

// ---------------------------------------------------------------------------
// cli/src/build_generated.mjs

// GENERATED FILE — do not edit. Derived from cli/src/*.mjs by
// `npm run build:cli`. `npm run verify` fails when this file is stale.

const BUILD = "305a91fc1f4e";

// ---------------------------------------------------------------------------
// cli/src/config.mjs

/**
 * The wire-contract version — the ONE hand-maintained CLI version. It moves
 * only when the CLI's contract with the platform does (the bump history and
 * the MIN floor live in src/version.ts). The platform advertises this same
 * number as "latest" via the generated src/cli-build.ts, so the served CLI
 * and its advertised version can never disagree. WHICH build you are running
 * is `BUILD` in cli/src/build_generated.mjs, derived from these sources and
 * so moving on every change.
 */
const VERSION = "0.19.0";

const DEFAULT_HOST = process.env.APPATO_HOST || "https://appato.com";

/**
 * A bearer held by the ENVIRONMENT, which wins over
 * ~/.appato/credentials.json — so a cloud environment can hold the sign-in
 * once for every session it starts. Never validated for shape and never
 * printed: the value may be a PLACEHOLDER (e.g. `proxy`) that an egress proxy
 * replaces with the real Authorization header. What it is meant to carry is a
 * named agent session saved from the Account page (docs/SECURITY.md AG9).
 */
const ENV_TOKEN = process.env.APPATO_TOKEN || "";

// How often `domain buy` re-reads a pending order while the human approves it
// in the browser. There is no fixed deadline on that wait (docs/CUSTOM_DOMAINS.md
// CD19) — only this cadence, overridable so tests can drive the loop, the same
// lever APPATO_HOST gives them.
const POLL_INTERVAL_MS = Number(process.env.APPATO_POLL_MS) || 5000;

/**
 * Where `appato request` reaches a deployed app. Production apps answer at
 * `https://{app}-{org}.appato.app`; setting this replaces that with a
 * path-routed base, `{APPATO_APPS_URL}/{org}/{app}` — how local dev's dispatch
 * serves them, and the same lever APPATO_HOST gives dev and tests.
 */
const APPS_URL = process.env.APPATO_APPS_URL || "";

/** One DNS label's worth of characters. `org` and `app` become a HOSTNAME in
 * appAddress, so nothing that could name another host may pass. */
const HOST_LABEL = /^[a-z0-9-]+$/;

/**
 * The one address `appato request` sends a sign-in to: the app's own wildcard
 * host, built here from the checkout's slugs. Never a URL from the command
 * line or an API response — a custom domain's registration can lapse or leave,
 * the wildcard host cannot (docs/SECURITY.md AG11).
 */
function appAddress(org, app) {
  if (
    typeof org !== "string" ||
    typeof app !== "string" ||
    !HOST_LABEL.test(org) ||
    !HOST_LABEL.test(app)
  ) {
    throw new Error(
      `appato.json names ${JSON.stringify(org)}/${JSON.stringify(app)}, which is not an app address — org and app are lowercase slugs`,
    );
  }
  return APPS_URL ? `${APPS_URL}/${org}/${app}` : `https://${app}-${org}.appato.app`;
}

// How often `request` re-asks the app which version is answering. Shares
// APPATO_POLL_MS with POLL_INTERVAL_MS so tests can drive both loops.
const VERSION_PROBE_MS = Number(process.env.APPATO_POLL_MS) || 500;

const CRED_DIR = join(homedir(), ".appato");

const CRED_FILE = join(CRED_DIR, "credentials.json");

const PENDING_FILE = join(CRED_DIR, "pending-login.json");

// Never uploaded: appato.json is metadata; appato-env.d.ts is local tooling
// generated by `appato types` (`appato:server`/`appato:client` are platform
// modules the build resolves for itself); and
// AGENTS.md/CLAUDE.md are the agent instructions `create`/`clone` write into
// the folder (cli/src/agentdocs.mjs). A name here matches at ANY depth (see
// collectFiles in cli/src/tree.mjs) — intended: a nested AGENTS.md is local
// agent tooling too, and an app has no reason to serve one.
//
// Lockfiles are the platform's, not the app's (docs/BUILD.md): the builder
// writes one per version and the next build installs from it, so a local file
// could only disagree with it. Ignored rather than refused, because a package
// manager run in the folder writes one unasked — and because IGNORE is what
// keeps `sync` from deleting a file it never saw in a version.
//
// `__pycache__` and `venv` are the same story for Python, which an agent's
// scratch work in `_dev/` is often written in (docs/BUILD.md BLD34): bytecode
// caches and a virtualenv are local tooling, not the app (`.venv/` is already
// skipped as a dot-entry).
const IGNORE = new Set([
  "node_modules",
  ".git",
  "dist",
  ".appato",
  "__pycache__",
  "venv",
  "appato.json",
  "appato-env.d.ts",
  "AGENTS.md",
  "CLAUDE.md",
  "package-lock.json",
  "bun.lock",
  "bun.lockb",
  "pnpm-lock.yaml",
  "yarn.lock",
]);

/**
 * Where an app keeps work that is not the app — scripts, data prep, notes,
 * tests (docs/BUILD.md BLD34). An ordinary file of every version to the CLI:
 * pushed, synced, merged, cloned. The platform never builds or serves it, and
 * the CLI only REPORTS it, so `_dev/` needs no special case in push or sync.
 */
const DEV_PREFIX = "_dev/";

// Cloudflare's real 25 MiB per-asset serving CEILING — a platform constant,
// so the client may pre-check it (unlike a knob, which the server owns: a
// client literal would wrongly block a workspace with a higher limit). The
// per-source-file size limit is a knob (PlanLimits.maxFileBytes), so the
// server's reject at push is the only enforcement. Refuse, never skip.
const MAX_ASSET_BYTES = 25 * 1024 * 1024;

// ---------------------------------------------------------------------------
// cli/src/sdktypes_generated.mjs

// GENERATED FILE — do not edit. Authored in src/sdk/{server,client}.ts;
// rebuild with `npm run build:sdk-types`. `npm run verify` fails when this
// file is stale.

const SDK_AMBIENT_TYPES = "// Appato SDK types (appato:server, appato:client) — generated by appato CLI v0.19.0 from the deployed SDK.\n// Do not edit. Refresh with `appato types`; verify with `appato types --check`.\n// This file is local tooling only: the Appato CLI never uploads or deploys it.\n\ndeclare module \"appato:server\" {\n  export type JsonValue = string | number | boolean | null | JsonValue[] | {\n      [key: string]: JsonValue;\n  };\n  /** What a write accepts: any type whose data is JSON — a `type`, an\n   * `interface`, a class with only data fields — checked field by field, so an\n   * `interface` needs no index signature. A Date, Map, Set, function or other\n   * non-JSON field is a type error at the call, naming the field. Optional and\n   * `| undefined` fields are allowed: JSON drops them. */\n  export type JsonShape<T> = T extends JsonValue ? T : T extends readonly unknown[] ? {\n      [K in keyof T]: JsonShape<T[K]>;\n  } : T extends Date | Map<unknown, unknown> | Set<unknown> | ((...args: never[]) => unknown) ? NotJson : T extends object ? {\n      [K in keyof T]: undefined extends T[K] ? JsonShape<Exclude<T[K], undefined>> | undefined : JsonShape<T[K]>;\n  } : NotJson;\n  type NotJson = \"not JSON: store a string, number, boolean, null, array or plain object (a Date as date.getTime() or date.toISOString())\";\n  export interface AppatoWriter {\n      id: string;\n      name: string;\n  }\n  export interface AppatoUser {\n      id: string;\n      email: string;\n      name: string;\n      org: string;\n      /** true for workspace members. Phase 1: always true. Phase 2: false for\n       * accounts that signed in through the app's public login (docs/PUBLIC.md). */\n      member: boolean;\n  }\n  /** The Worker execution context Appato passes to webhook and email handlers.\n   * Kept structural so generated SDK types need no Cloudflare type package. */\n  export interface AppatoExecutionContext {\n      waitUntil(promise: Promise<unknown>): void;\n      passThroughOnException(): void;\n      readonly exports: unknown;\n      readonly props: unknown;\n      readonly cache?: unknown;\n      readonly access?: unknown;\n      readonly tracing: unknown;\n  }\n  export interface CronContext {\n      name: string;\n      scheduledAt: number;\n      trigger: \"manual\" | \"schedule\";\n  }\n  /** A deferred task's invocation, as `getTask(request)` reports it. */\n  export interface TaskContext {\n      /** The id `defer()` returned. The SAME id on every attempt. */\n      id: string;\n      /** When THIS attempt was due, ms epoch. */\n      scheduledAt: number;\n      /** 1 on the first run, 2 on the first retry… */\n      attempt: number;\n  }\n  /** When a deferred task runs — after `delayMs`, or at `at`; neither = now —\n   * and how many more times a FAILED run is tried. */\n  export type DeferOptions = ({\n      delayMs?: number;\n      at?: never;\n  } | {\n      at: Date | number;\n      delayMs?: never;\n  }) & {\n      /** Extra attempts after a run that fails or times out: 0 (default — at\n       * most once) to 5. With retries a task can run more than once: make the\n       * handler idempotent on `getTask(request).id`, which is the same for\n       * every attempt. */\n      retries?: number;\n  };\n  export type WebhookHandler<Env = unknown> = (request: Request, env: Env, ctx: AppatoExecutionContext) => Response | Promise<Response>;\n  /** One entry as `entry(key)` returns it: the value plus who wrote it, when,\n   * and its revision. No `key` — the caller passed it (list entries carry one\n   * because a page holds many). `T` is the caller's description of the value. */\n  export interface StorageValueEntry<T = JsonValue> {\n      value: T;\n      by: AppatoWriter | null;\n      at: number;\n      /** 1 when the key was created, +1 on every write since. Pass it back as\n       * `ifRev` to write only if nobody else has written meanwhile. */\n      rev: number;\n  }\n  export interface StorageEntry<T = JsonValue> extends StorageValueEntry<T> {\n      key: string;\n  }\n  export interface StorageListOptions {\n      limit?: number;\n      reverse?: boolean;\n      after?: string;\n  }\n  /** The conditional-write precondition (compare-and-swap). Omit `ifRev` for\n   * today's unconditional write; pass a revision to require the entry still be\n   * at exactly that one; pass `null` to require the key be ABSENT (an atomic\n   * create/claim). A mismatch writes nothing and throws AppatoRevConflictError. */\n  export interface StorageWriteOptions {\n      ifRev?: number | null;\n  }\n  /** Thrown by a conditional `set`/`delete` whose `ifRev` did not match. `rev`\n   * is the entry's CURRENT revision, or null when the key does not exist. */\n  export interface AppatoRevConflictError extends Error {\n      code: \"rev_conflict\";\n      rev: number | null;\n  }\n  /** Reads take the stored type as `<T>` — `get<Settings>(key)` — which the\n   * caller asserts: the platform proves only that the value is JSON. */\n  export interface StorageReadCapability {\n      get<T = JsonValue>(key: string): Promise<T | undefined>;\n      entry<T = JsonValue>(key: string): Promise<StorageValueEntry<T> | undefined>;\n      list<T = JsonValue>(prefix?: string, options?: StorageListOptions): Promise<StorageEntry<T>[]>;\n  }\n  export interface StorageWriteCapability {\n      set<T>(key: string, value: T & JsonShape<T>, options?: StorageWriteOptions): Promise<number>;\n      delete(key: string, options?: StorageWriteOptions): Promise<void>;\n      push<T>(prefix: string, value: T & JsonShape<T>): Promise<string>;\n      increment(key: string, by?: number): Promise<number>;\n  }\n  export type ServerStorageScopeName = \"shared\" | \"readonly\" | \"internal\";\n  export type ServerStorageScope = StorageReadCapability & StorageWriteCapability;\n  export type SqlParameter = string | number | null;\n  export type SqlRow = Record<string, JsonValue>;\n  export interface SqlStatement {\n      query: string;\n      params?: SqlParameter[];\n  }\n  /** `Row` is the caller's description of the selected columns — a `type` or\n   * an `interface`; the platform proves only that each row is a JSON object. */\n  export interface SqlResult<Row extends object = SqlRow> {\n      rows: Row[];\n      rowsRead: number;\n      rowsWritten: number;\n  }\n  export interface ServerStorage {\n      shared: ServerStorageScope;\n      readonly: ServerStorageScope;\n      internal: ServerStorageScope;\n      forUser(userId: string): ServerStorageScope;\n      sql<Row extends object = SqlRow>(query: string, params?: SqlParameter[]): Promise<SqlResult<Row>>;\n      sqlBatch(statements: SqlStatement[]): Promise<SqlResult[]>;\n  }\n  export type ServerFileBody = string | ArrayBuffer | Blob | ReadableStream<Uint8Array> | Uint8Array;\n  export interface FileWriteOptions {\n      contentType?: string;\n  }\n  export interface FilePullOptions {\n      /** Request headers sent to the source (an Authorization header, say). */\n      headers?: Record<string, string>;\n      /** Stored content type; defaults to the source response's content-type. */\n      contentType?: string;\n  }\n  export interface FileGetOptions {\n      /** The request your route is answering. Its Range and conditional headers\n       * (range, if-range, if-none-match, if-match, if-modified-since,\n       * if-unmodified-since) and a HEAD method are forwarded to the platform, so\n       * seeks answer 206 with only the requested bytes, revalidation answers 304,\n       * and HEAD answers headers only. Nothing else (cookies, auth) is copied. */\n      request?: Request;\n      /** An explicit byte range, e.g. \"bytes=0-1023\"; wins over request's Range. */\n      range?: string;\n  }\n  export interface FileWriteResult {\n      key: string;\n      url: string | null;\n  }\n  export interface PublicFileWriteResult extends FileWriteResult {\n      url: string;\n  }\n  export interface PrivateFileWriteResult extends FileWriteResult {\n      url: null;\n  }\n  export interface FileMetadata {\n      key: string;\n      size: number;\n      contentType: string;\n      by: AppatoWriter | null;\n      at: number;\n  }\n  export interface FileListOptions {\n      cursor?: string;\n      limit?: number;\n  }\n  export interface FileListResult {\n      files: FileMetadata[];\n      cursor?: string;\n  }\n  export interface FileReadCapability {\n      get(key: string, options?: FileGetOptions): Promise<Response | undefined>;\n      list(prefix?: string, options?: FileListOptions): Promise<FileListResult>;\n  }\n  export interface FileWriteCapability<Result extends FileWriteResult = FileWriteResult> {\n      put(key: string, body: ServerFileBody, options?: FileWriteOptions): Promise<Result>;\n      /** Have the platform fetch `url` (https only) and store the response body\n       * under `key`. The bytes never pass through this worker, so there is no\n       * size ceiling beyond the per-file knob. The source must send content-length. */\n      pull(key: string, url: string, options?: FilePullOptions): Promise<Result>;\n      delete(key: string): Promise<void>;\n  }\n  export interface FileUrlCapability {\n      url(key: string): string;\n  }\n  export type ServerPublicFileScope = FileReadCapability & FileWriteCapability<PublicFileWriteResult> & FileUrlCapability;\n  export type ServerPrivateFileScope = FileReadCapability & FileWriteCapability<PrivateFileWriteResult>;\n  export interface ServerFiles {\n      shared: ServerPublicFileScope;\n      readonly: ServerPublicFileScope;\n      internal: ServerPrivateFileScope;\n      forUser(userId: string): ServerPrivateFileScope;\n  }\n  export interface AppatoErrorResponse {\n      error: string;\n  }\n  export interface ServerSdk {\n      storage: ServerStorage;\n      files: ServerFiles;\n      email: ServerEmail;\n      handleEmail<Env = unknown>(alias: string, handler: EmailHandler<Env>): void;\n      handleWebhook<Env = unknown>(label: string, handler: WebhookHandler<Env>): void;\n      getUser(request: Request): AppatoUser | null;\n      requireUser(request: Request): AppatoUser;\n      requireMember(request: Request): AppatoUser;\n      getCron(request: Request): CronContext | null;\n      requireCron(request: Request): CronContext;\n      defer<T = JsonValue>(path: string, body?: T & JsonShape<T>, options?: DeferOptions): Promise<string>;\n      cancelTask(id: string): Promise<boolean>;\n      getTask(request: Request): TaskContext | null;\n      requireTask(request: Request): TaskContext;\n      publish<T>(event: string, data: T & JsonShape<T>, channel?: string): Promise<void>;\n      python: ServerPython;\n  }\n  export interface EmailAddress {\n      address: string;\n      name?: string;\n  }\n  export interface IncomingEmailAttachment {\n      id: string;\n      filename: string;\n      contentType: string;\n      size: number;\n      inline: boolean;\n      contentId: string | null;\n      get(): Promise<Response>;\n  }\n  export interface IncomingEmail {\n      id: string;\n      deliveryId: string;\n      alias: string;\n      tag?: string;\n      envelopeFrom: string;\n      envelopeRecipients: string[];\n      from: EmailAddress;\n      replyTo: EmailAddress[];\n      to: EmailAddress[];\n      cc: EmailAddress[];\n      subject: string;\n      text: string | null;\n      html: string | null;\n      date: number | null;\n      messageId: string | null;\n      inReplyTo: string | null;\n      references: string[];\n      authentication: {\n          spf: string;\n          dkim: string;\n          dmarc: string;\n          spam: string;\n          virus: string;\n      };\n      attachments: IncomingEmailAttachment[];\n  }\n  export type EmailHandler<Env = unknown> = (message: IncomingEmail, env: Env, ctx: AppatoExecutionContext) => void | Promise<void>;\n  export type EmailAttachmentBody = string | ArrayBuffer | Uint8Array | Blob;\n  export interface SendEmailInput {\n      from: {\n          local: string;\n          name?: string;\n      };\n      to: string[];\n      replyTo?: string;\n      subject: string;\n      text?: string;\n      html?: string;\n      category: \"notification\" | \"transactional\";\n      topic?: string;\n      attachments?: Array<{\n          filename: string;\n          contentType: string;\n          data: EmailAttachmentBody;\n      }>;\n  }\n  export interface SendEmailResult {\n      batchId: string;\n      queued: Array<{\n          messageId: string;\n          recipient: string;\n      }>;\n      refused: Array<{\n          messageId: string;\n          recipient: string;\n          reason: string;\n      }>;\n  }\n  export interface ServerEmail {\n      send(input: SendEmailInput): Promise<SendEmailResult>;\n  }\n  export function handleEmail<Env = unknown>(alias: string, handler: EmailHandler<Env>): void;\n  /**\n   * Register the handler for a webhook provisioned under this label. HTTP\n   * method, query, headers, and body are passed through unchanged; provider\n   * verification and challenge responses belong in the handler.\n   */\n  export function handleWebhook<Env = unknown>(label: string, handler: WebhookHandler<Env>): void;\n  export function getUser(request: Request): AppatoUser | null;\n  export function requireUser(request: Request): AppatoUser;\n  /** Like requireUser, and additionally refuses a signed-in non-member (403).\n   * Use it on routes only workspace members may reach. */\n  export function requireMember(request: Request): AppatoUser;\n  /** -> { name, scheduledAt, trigger } when the platform scheduler invoked\n   * this request, else null. Headers are injected by the platform and can't\n   * be spoofed from outside (the dispatch wall strips inbound x-appato-*). */\n  export function getCron(request: Request): CronContext | null;\n  /** Same, but refuses anything that isn't a real scheduled invocation —\n   * use it at the top of every cron handler so a curious member hitting the\n   * URL can't run the job by hand. */\n  export function requireCron(request: Request): CronContext;\n  /**\n   * Run `path` on this app later, as a fresh invocation with its own 5-minute\n   * deadline — not inside the caller's lifetime. The platform POSTs `body`\n   * (JSON) to `path` after `delayMs`, or at `at` (ms precision; a moment\n   * already past runs now). At most once by default: a failure is logged and\n   * never retried. Ask for `{ retries: n }` (up to 5) and a failed or\n   * timed-out run is tried again, 30s later and doubling — the same task id\n   * each time, so make the handler idempotent on it.\n   * Guard the handler with requireTask(). -> the task id.\n   */\n  export function defer<T = JsonValue>(path: string, body?: T & JsonShape<T>, options?: DeferOptions): Promise<string>;\n  /**\n   * Take back a task `defer()` queued, by its id. -> true when it was still\n   * waiting and is now cancelled; false when it had already started, finished,\n   * or never existed. An attempt already running inside the app cannot be\n   * stopped, so a handler whose work must not happen still checks for itself.\n   */\n  export function cancelTask(id: string): Promise<boolean>;\n  /** -> { id, scheduledAt, attempt } when the platform is running a deferred\n   * task, else null. Unspoofable for the same reason as getCron. */\n  export function getTask(request: Request): TaskContext | null;\n  /** Same, but 404s anything that isn't a real deferred task — so a visitor\n   * hitting the path can't trigger the work. */\n  export function requireTask(request: Request): TaskContext;\n  export type PythonJobStatus = \"queued\" | \"running\" | \"ok\" | \"failed\" | \"cancelled\";\n  export type PythonErrorCode = \"not_found\" | \"invalid_input\" | \"too_long\" | \"python_error\" | \"out_of_memory\" | \"timeout\" | \"cancelled\" | \"busy\" | \"queue_full\" | \"ceiling_reached\" | \"subscription_required\" | \"over_budget\" | \"interrupted\" | \"unavailable\";\n  /** What `python.start` throws when the job could not be queued. Everything that goes wrong\n   * after that is the job's own `error`, read with `python.job(id)`. */\n  export class AppatoPythonError extends Error {\n      readonly code: PythonErrorCode;\n      /** Python's own traceback, when code is \"python_error\". */\n      readonly traceback?: string;\n      /** Where a person fixes it (the ceiling, the card). */\n      readonly actionUrl?: string;\n      constructor(code: PythonErrorCode, message: string, more?: {\n          traceback?: string;\n          actionUrl?: string;\n      });\n  }\n  export interface PythonStartOptions {\n      /** App path the platform POSTs `PythonDone` to when the job settles, as a deferred task:\n       * same origin, same authority. Delivered at least once, so key the handler on `id`. A\n       * delivery that does not answer 2xx is tried 5 more times (30 s, then doubling) and then\n       * given up and logged: the result stays readable with python.job(id). */\n      onDone?: string;\n      /** Run again after a failed run, 0-5 (default 0): an error the function raised, a\n       * timeout, a container that died. Each retry waits longer (30 s, then doubling). A job\n       * that was refused (no such function, no room under the spending limit, 24 hours in the\n       * queue) or cancelled is not retried. The function must then be idempotent on\n       * call()[\"id\"], which stays the same across attempts. */\n      retries?: number;\n  }\n  export interface PythonJob<Output = unknown> {\n      id: string;\n      name: string;\n      status: PythonJobStatus;\n      /** The app version whose code ran (set when the job starts running). */\n      version?: number;\n      /** 1 on the first run; +1 for each retry. */\n      attempt: number;\n      reclaims: number;\n      createdAt: number;\n      startedAt?: number;\n      finishedAt?: number;\n      /** Present when status is \"ok\". */\n      output?: Output;\n      /** Present when status is \"failed\" or \"cancelled\". */\n      error?: {\n          code: PythonErrorCode;\n          message: string;\n          traceback?: string;\n          actionUrl?: string;\n      };\n      /** Container seconds this job used, over every attempt, once it has settled. */\n      seconds?: number;\n  }\n  /** The body of the onDone request. Read the result with python.job(id). */\n  export interface PythonDone {\n      id: string;\n      name: string;\n      status: \"ok\" | \"failed\" | \"cancelled\";\n  }\n  /** One entry per Python function, `{ input; output }`, filled for each app by the\n   * declaration a push renders from the functions' own annotations (docs/PYTHON.md PY33).\n   * Empty, as in an app with no functions or an editor that has only `appato types`, the\n   * verbs are untyped: any name, `unknown` in. */\n  export interface PythonFunctions {\n  }\n  type PyFns = keyof PythonFunctions extends never ? Record<string, {\n      input: unknown;\n      output: unknown;\n  }> : PythonFunctions;\n  export interface ServerPython {\n      /** Queue a durable job on one of the app's Python functions (a file in python/) and\n       * return its id at once. The job waits for a container, runs, and is kept 7 days. The\n       * name and the input are typed by the function's own annotations when it has them,\n       * and input that does not match is refused (`invalid_input`) before a job exists. */\n      start<N extends keyof PyFns & string>(name: N, input?: PyFns[N][\"input\"], opts?: PythonStartOptions): Promise<string>;\n      /** A job's state and, once settled, its output or error. */\n      job<Output = unknown>(id: string): Promise<PythonJob<Output> | undefined>;\n      /** Stop a queued or running job. False when it had already settled. */\n      cancel(id: string): Promise<boolean>;\n  }\n  export const python: ServerPython;\n  export const storage: ServerStorage;\n  /** Broadcast an ephemeral event to connected browser clients on a channel. */\n  export function publish<T>(event: string, data: T & JsonShape<T>, channel?: string): Promise<void>;\n  export const email: ServerEmail;\n  export const files: ServerFiles;\n  export {};\n}\n\ndeclare module \"appato:client\" {\n  export type JsonValue = string | number | boolean | null | JsonValue[] | {\n      [key: string]: JsonValue;\n  };\n  /** What a write accepts: any type whose data is JSON — a `type`, an\n   * `interface`, a class with only data fields — checked field by field, so an\n   * `interface` needs no index signature. A Date, Map, Set, function or other\n   * non-JSON field is a type error at the call, naming the field. Optional and\n   * `| undefined` fields are allowed: JSON drops them. */\n  export type JsonShape<T> = T extends JsonValue ? T : T extends readonly unknown[] ? {\n      [K in keyof T]: JsonShape<T[K]>;\n  } : T extends Date | Map<unknown, unknown> | Set<unknown> | ((...args: never[]) => unknown) ? NotJson : T extends object ? {\n      [K in keyof T]: undefined extends T[K] ? JsonShape<Exclude<T[K], undefined>> | undefined : JsonShape<T[K]>;\n  } : NotJson;\n  type NotJson = \"not JSON: store a string, number, boolean, null, array or plain object (a Date as date.getTime() or date.toISOString())\";\n  export interface AppatoWriter {\n      id: string;\n      name: string;\n  }\n  export interface AppatoUser extends AppatoWriter {\n      email: string;\n      org: string;\n      /** true for workspace members. Phase 1: always true. Phase 2: false for\n       * accounts that signed in through the app's public login (docs/PUBLIC.md). */\n      member: boolean;\n  }\n  /** One entry as `entry(key)` returns it: the value plus who wrote it, when,\n   * and its revision. No `key` — the caller passed it (list/watch entries carry\n   * one because they hand back many). `T` is the caller's description of the\n   * value. */\n  export interface StorageValueEntry<T = JsonValue> {\n      value: T;\n      by: AppatoWriter | null;\n      at: number;\n      /** 1 when the key was created, +1 on every write since. Pass it back as\n       * `ifRev` to write only if nobody else has written meanwhile. */\n      rev: number;\n  }\n  export interface StorageEntry<T = JsonValue> extends StorageValueEntry<T> {\n      key: string;\n  }\n  export interface StorageListOptions {\n      limit?: number;\n      reverse?: boolean;\n      after?: string;\n  }\n  /** The conditional-write precondition (compare-and-swap). Omit `ifRev` for an\n   * unconditional write; pass a revision to require the entry still be at\n   * exactly that one; pass `null` to require the key be ABSENT (an atomic\n   * create/claim). A mismatch writes nothing and throws AppatoRevConflictError. */\n  export interface StorageWriteOptions {\n      ifRev?: number | null;\n  }\n  /** Thrown by a conditional `set`/`delete` whose `ifRev` did not match. `rev`\n   * is the entry's CURRENT revision, or null when the key does not exist. */\n  export interface AppatoRevConflictError extends Error {\n      code: \"rev_conflict\";\n      rev: number | null;\n  }\n  export type Unsubscribe = () => void;\n  export type StorageWatchCallback<T = JsonValue> = (entries: StorageEntry<T>[]) => void;\n  /** Reads take the stored type as `<T>` — `get<Settings>(key)` — which the\n   * caller asserts: the platform proves only that the value is JSON. */\n  export interface StorageReadCapability {\n      get<T = JsonValue>(key: string): Promise<T | undefined>;\n      entry<T = JsonValue>(key: string): Promise<StorageValueEntry<T> | undefined>;\n      list<T = JsonValue>(prefix?: string, options?: StorageListOptions): Promise<StorageEntry<T>[]>;\n  }\n  export interface StorageWatchCapability {\n      watch<T = JsonValue>(prefix: string, callback: StorageWatchCallback<T>): Unsubscribe;\n  }\n  export interface StorageWriteCapability {\n      set<T>(key: string, value: T & JsonShape<T>, options?: StorageWriteOptions): Promise<number>;\n      delete(key: string, options?: StorageWriteOptions): Promise<void>;\n      push<T>(prefix: string, value: T & JsonShape<T>): Promise<string>;\n      increment(key: string, by?: number): Promise<number>;\n  }\n  export type BrowserReadonlyStorageScope = StorageReadCapability & StorageWatchCapability;\n  export type BrowserWritableStorageScope = BrowserReadonlyStorageScope & StorageWriteCapability;\n  export interface BrowserStorage {\n      shared: BrowserWritableStorageScope;\n      mine: BrowserWritableStorageScope;\n      readonly: BrowserReadonlyStorageScope;\n  }\n  export interface FileWriteOptions {\n      contentType?: string;\n  }\n  export interface FileWriteResult {\n      key: string;\n      url: string;\n  }\n  export interface FileMetadata {\n      key: string;\n      size: number;\n      contentType: string;\n      by: AppatoWriter | null;\n      at: number;\n  }\n  export interface FileListOptions {\n      cursor?: string;\n      limit?: number;\n  }\n  export interface FileListResult {\n      files: FileMetadata[];\n      cursor?: string;\n  }\n  export interface FileReadCapability {\n      get(key: string): Promise<Response | undefined>;\n      list(prefix?: string, options?: FileListOptions): Promise<FileListResult>;\n      url(key: string): string;\n  }\n  export interface BrowserFileWriteCapability {\n      put(key: string, file: Blob, options?: FileWriteOptions): Promise<FileWriteResult>;\n      delete(key: string): Promise<void>;\n  }\n  export type BrowserReadonlyFileScope = FileReadCapability;\n  export type BrowserWritableFileScope = FileReadCapability & BrowserFileWriteCapability;\n  export interface BrowserFiles {\n      shared: BrowserWritableFileScope;\n      mine: BrowserWritableFileScope;\n      readonly: BrowserReadonlyFileScope;\n  }\n  export type PresenceValue = Exclude<JsonValue, null>;\n  export type PresenceData = Record<string, PresenceValue>;\n  export type PresencePatch = Record<string, JsonValue>;\n  export interface PresenceUser extends AppatoWriter {\n      email: string;\n  }\n  export interface PresenceMember {\n      user: PresenceUser;\n      data: PresenceData;\n  }\n  export type PresenceCallback = (members: PresenceMember[]) => void;\n  export type ChannelMessageCallback<T = JsonValue> = (data: T, from: AppatoWriter) => void;\n  export interface RealtimePresence {\n      set(patch: PresencePatch): void;\n      on(callback: PresenceCallback): Unsubscribe;\n  }\n  export interface RealtimeChannel {\n      publish<T>(event: string, data: T & JsonShape<T>): void;\n      /** `T` is the caller's description of the event's data, like a read's. */\n      on<T = JsonValue>(event: string, callback: ChannelMessageCallback<T>): Unsubscribe;\n      presence: RealtimePresence;\n  }\n  export interface AppatoErrorResponse {\n      error: string;\n  }\n  export interface BrowserSdk {\n      /** The verified signed-in user, or null on the anonymous copy served on a\n       * public path (docs/PUBLIC.md U7). Never client-asserted. */\n      user: AppatoUser | null;\n      storage: BrowserStorage;\n      files: BrowserFiles;\n      channel(name?: string): RealtimeChannel;\n      onDeploy(callback: (version: number) => void): Unsubscribe;\n      /** Send the visitor through platform sign-in and back to `next` (a same-\n       * origin path; default: the current page). */\n      signIn(next?: string): void;\n  }\n  export type BrowserStorageScopeName = \"shared\" | \"mine\" | \"readonly\";\n  export type BrowserWritableStorageScopeName = \"shared\" | \"mine\";\n  export const appato: BrowserSdk;\n  export default appato;\n}\n\ndeclare module \"*.vue\" {\n  const component: unknown;\n  export default component;\n}\ndeclare module \"*.svelte\" {\n  const component: unknown;\n  export default component;\n}\ndeclare module \"*.css\" {\n  const url: string;\n  export default url;\n}\ndeclare module \"*.scss\" {\n  const url: string;\n  export default url;\n}\ndeclare module \"*.sass\" {\n  const url: string;\n  export default url;\n}\ndeclare module \"*.less\" {\n  const url: string;\n  export default url;\n}\ndeclare module \"*.styl\" {\n  const url: string;\n  export default url;\n}\ndeclare module \"*.png\" {\n  const url: string;\n  export default url;\n}\ndeclare module \"*.jpg\" {\n  const url: string;\n  export default url;\n}\ndeclare module \"*.jpeg\" {\n  const url: string;\n  export default url;\n}\ndeclare module \"*.gif\" {\n  const url: string;\n  export default url;\n}\ndeclare module \"*.webp\" {\n  const url: string;\n  export default url;\n}\ndeclare module \"*.avif\" {\n  const url: string;\n  export default url;\n}\ndeclare module \"*.ico\" {\n  const url: string;\n  export default url;\n}\ndeclare module \"*.svg\" {\n  const url: string;\n  export default url;\n}\ndeclare module \"*.woff\" {\n  const url: string;\n  export default url;\n}\ndeclare module \"*.woff2\" {\n  const url: string;\n  export default url;\n}\ndeclare module \"*.mp4\" {\n  const url: string;\n  export default url;\n}\ndeclare module \"*.webm\" {\n  const url: string;\n  export default url;\n}\ndeclare module \"*?url\" {\n  const url: string;\n  export default url;\n}\ndeclare module \"*?inline\" {\n  const url: string;\n  export default url;\n}\ndeclare module \"*?raw\" {\n  const source: string;\n  export default source;\n}\n\n";

// ---------------------------------------------------------------------------
// cli/src/guide_generated.mjs

// GENERATED FILE — do not edit. Authored in docs/agent/*.md; rebuild with
// `npm run build:agent-docs`. `npm run verify` fails when this file is stale.

const GUIDE = {
  "guide": "# Building apps on appato\n\nappato hosts small web apps for the user's company — internal by default,\noptionally public. You write the code locally; the `appato` CLI deploys it.\nApps are live at `https://<app>-<org>.appato.app` and are reachable by\nsigned-in workspace members allowed by that app's workspace/restricted/private\naccess policy, or, when a workspace admin sets the policy to **Public**, by\nanyone on the paths `appato.json` lists as `public` — and, when the admin also\nopens sign-in, by anyone with an appato account as a **guest**\n(`member: false`). Never build login\nscreens or auth checks of your own; the platform handles sign-in and\nidentity.\n\n## How apps live on disk\n\nEach app is one self-contained directory named after its slug (e.g.\n`pto-tracker/`), holding the app's files plus `appato.json` (identity, plus\nthe schedules and public paths every version carries). Apps never nest. Users typically keep app directories as siblings\nin one place (suggest `~/appato/` when starting fresh, but any directory\nworks — including a subdir of an existing project). Work that isn't the app —\nscripts, notes, data prep, tests — lives in the app's `_dev/` folder\n(`appato guide scratch`).\n\nThe platform is the source of truth: every push is an immutable version, so\nlocal directories are disposable working copies. `appato clone` re-creates\nan app the caller may build; `appato sync` merges the latest version into a\ncopy. Several sessions (and several people) can work on one app at once:\neach push names the version it started from and is refused — before\nuploading anything — if that is no longer the latest, and sync folds what\nlanded into local work instead of discarding either side.\n\nThe CLI anchors itself: inside an app (any depth), commands act on that app;\noutside, `appato status` lists apps the caller may build and which are checked\nout below the current directory. You never need to be in a special directory.\n\n## Version control\n\nappato is the version control for an app — there is no Git in this\nworkflow. Every `appato push` stores an immutable, numbered version on the\nplatform and deploys it.\n\n| Git habit | On appato |\n| --- | --- |\n| commit and push | `appato push -m \"...\"` |\n| log, diff, show | `appato history`, `appato show <version> [path]` |\n| revert | `appato rollback <version>` (restores it as a new version) |\n| clone, pull | `appato clone <slug>`, `appato sync` |\n| pull request | none — the version history and the live app are the record |\n| a scripts or notes folder in the repo | `_dev/` in the app: saved with every version, never built or served |\n\n- Don't run `git init`, commit app files, create a GitHub repository, or\n  open a pull request for an appato app unless the user asks for one.\n- If your environment handed you a Git repository or branch (cloud coding\n  sessions usually do), the app does not live there. Unless the user asked\n  for the app to live in that repository, keep it in its own directory\n  outside it (e.g. `~/appato/<slug>/`) and commit nothing about it.\n- A sandbox's disk is temporary and the platform is not: push is the save.\n  Unpushed work disappears with the sandbox. That includes the scripts that\n  produce the app's data: keep them in `_dev/` and push them, because a\n  generated file whose generator was lost can never be rebuilt.\n- Report a change as its deploy status — the live URL and version the push\n  printed (workflow step 9 of `appato guide`) — never as a commit or a\n  pull-request link.\n\n`appato create` and `appato clone` write an `AGENTS.md` (plus a `CLAUDE.md`\nthat imports it) into the app directory — the short form of these rules for\nany agent that opens the folder without this guide. Both are local tooling,\nnever uploaded, and written only when missing.\n\n## Pushing is part of the request\n\n`appato push` is how work on an app is saved, and it is also what makes it\nlive — there is no separate deploy step. A user who asks for an appato app, or\nfor a change to one, has asked for it to be pushed: **do not ask permission to\npush, and do not wait to be told to.** What makes that safe:\n\n- **Reversible.** Every push is an immutable version. A failed deploy leaves\n  the last good version serving, and `appato rollback <version>` restores any\n  earlier one.\n- **Internal.** Only signed-in workspace members the app's access policy\n  allows can open it. Nothing reaches the internet unless a workspace admin\n  has set the app to Public — a push cannot do that.\n- **Expected.** Save = deploy is the platform's whole model; coworkers see a\n  change when you push it, not before.\n\n**Ask the user first** only for what a push can't undo, or that spends money\nor widens access: `appato trash`, `appato delete`, `appato domain buy`,\n`appato push --force` or `appato sync --force` (each discards one side's\nwork), any `appato data` / `appato files` command that changes or deletes\nstored data the user didn't ask you to change, and — when they didn't ask\nfor a public app — listing paths under `public` in `appato.json` or running\n`appato access` to change who may open the app.\n\n## Workflow\n\nFor a request specifically about an appato platform or CLI failure, or to\nreport appato feedback, skip bootstrap and orientation and go directly to\n\"Reporting platform bugs.\" Do not probe guessed CLI subcommands.\n\n1. **Bootstrap** — find a working `appato`, in this order:\n   1. `command -v appato` — verify with `appato --version` and use bare\n      `appato` for every command below.\n   2. `~/.appato/bin/appato` (self-installed copy; PATH not refreshed)\n   3. Install it — needs Node.js 20+:\n      - No plugin: download the CLI and install it as two separate\n        commands —\n        `curl -fsSL https://appato.com/cli/appato.mjs -o /tmp/appato.mjs`,\n        then `node /tmp/appato.mjs install`, which checks the download\n        against `https://appato.com/cli/appato.mjs.sha256` before\n        installing it. Never pipe a download into a shell (`curl … | sh`);\n        agent permission systems block that pattern, and rightly.\n      - With the appato plugin (Claude Code or Codex — it carries a copy\n        of the CLI):\n        `node \"${CLAUDE_PLUGIN_ROOT}/scripts/appato.mjs\" install`\n\n      Either way, then use `~/.appato/bin/appato`. Note for Codex: this\n      writes to ~/.appato (outside the workspace) and fetches from the\n      network, so Codex will ask to run it outside the sandbox — that's\n      expected, once per machine; tell the user so it doesn't read as an\n      error.\n\n   **When a command is blocked** (permission prompt denied, auto-mode\n   classifier, sandbox): stop — never rephrase or restructure a command to\n   get past a block. Tell the user in your response, every time: which\n   command was blocked, what it does, and their options:\n   - **Say so in their next message.** Claude Code's auto mode blocks a\n     deploy until the user's own message names it, so one sentence clears\n     it: \"push this to appato\" for one push, or \"push to appato after every\n     change\" as a standing approval.\n   - **Approve it, or run it themselves.**\n   - **Set it up once.** The permissions page\n     (https://github.com/appato-public/appato-plugin/blob/main/PERMISSIONS.md)\n     has the copy-paste settings for Claude Code, cloud sessions and Codex.\n     Those settings are the user's to change: never edit permission or\n     auto-mode settings yourself.\n\n   **When appato.com can't be reached** (a sandbox that allowlists hosts —\n   a Claude Code cloud session answers 403 with\n   `x-deny-reason: host_not_allowed`): stop and tell the user to allow\n   `appato.com` and `*.appato.app` in that environment's network settings\n   (for a Claude cloud environment: Network access **Limited**, then both\n   lines under **Allowed domains**). Never look for a mirror or another\n   route.\n\n   **Logging in** — one recipe, every harness. Sign-in never blocks\n   building, and approval order never matters: any appato command completes\n   a pending login itself.\n   1. **Start it**: `appato login --no-wait`. `APPATO_LOGIN_COMPLETE` means\n      the machine is already signed in — carry on. `APPATO_LOGIN_PENDING`\n      means it's waiting: give the user the `url` and the `code`, and say the\n      approval page shows the same code. No browser opens on a headless box,\n      so nobody sees that link unless you relay it.\n   2. **Keep building without the platform.** Pick the slug, write\n      `./<slug>/appato.json` (`{}` is enough; add `crons`/`public` if the\n      app needs them) and the app's code;\n      `appato sdk` and `appato types` work offline. Do NOT end the turn just\n      to wait — doing the work first is the win.\n   3. **When you need the platform** (`status`, `create`, `push`): run\n      `appato login --wait`. It returns the moment the user approves. Exit\n      code 2 with `APPATO_LOGIN_PENDING` means still waiting — run it again.\n      After two rounds, end the turn: say the app is built and ready to ship,\n      and repeat the link and code.\n   4. Then, in order: `appato status` to orient, `appato create` with\n      `--title`/`--description` (it adopts the folder you built), `appato\n      push -m \"...\"`.\n\n   Notes:\n   - In Claude Code you may instead run `appato login --wait 1500` as a\n     background command — you are re-invoked when it exits — and with the\n     appato plugin installed its `appato-login` monitor also interjects\n     `APPATO_LOGIN_COMPLETE` mid-turn, so sign-in can resume you with\n     nothing typed.\n   - If the user belongs to several workspaces, the CLI lists them and\n     refuses to guess (`code=org_required`). Ask the user which one, or infer\n     it from the task, and pass `--org <slug>`; for a project that always\n     builds in one workspace, `APPATO_ORG=<slug>` settles it.\n   - An agent session is BUILD-ONLY. A 403 `code=console_only` means the\n     action needs a person in the console at appato.com — tell the user\n     instead of retrying.\n   - A sign-in can also come from the environment itself — an\n     `APPATO_TOKEN` variable, or one a cloud environment attaches to requests\n     outside the session (cloud environments hold one sign-in for every\n     session). Step 1 then answers `APPATO_LOGIN_COMPLETE` at once and there\n     is nothing to approve; `appato whoami` says which\n     (`APPATO_WHOAMI … source=<login|APPATO_TOKEN|environment>`). Never print\n     that variable. If a command says such a sign-in was rejected, tell the\n     user — a device login cannot replace it.\n   - **Making it permanent in a cloud environment** — relay this to the user\n     when they are running you in one, so future sessions start signed in:\n     create a saved sign-in at `https://appato.com/settings`\n     (Account → Agent sessions → Save a sign-in). In **Claude Code cloud**,\n     edit the environment, open Network secrets, Add secret, allow\n     `appato.com` and `*.appato.app`, keep the `Authorization` header with\n     its `Bearer` prefix, and paste the value there — it never enters a\n     session. **Anywhere else** (Codex, CI, a dev container), set it as the\n     `APPATO_TOKEN` environment variable, in the host's secret store if it\n     has one. It acts as that person in every session of that environment,\n     so only their own. Never ask the user to paste that value into the\n     conversation, and never write it to a file or to project memory.\n2. **Orient**: run `appato status` once sign-in has landed — before any\n   create, clone or push. Outside an app it\n   lists apps the user may currently build and which are checked out below\n   the current directory. `--all` is the member-safe app directory: use it\n   to avoid duplicates or find an app whose use/build access the user should\n   request, but do not clone a directory-only row. Inside an app, status\n   reports deploy state and whether the local copy is current.\n3. **Existing buildable app?** If it appears in the default status list but\n   isn't checked out here, run `appato clone <slug>` (creates `./<slug>/`).\n   If it appears only under `--all`, direct the user to request app-builder\n   access in the console first. If it is checked out, **run\n   `appato sync` inside it before editing** so you work on the latest\n   version — others (or the user's other machines) may have pushed since.\n   Sync MERGES: incoming changes are applied, unpushed local ones are kept,\n   and nothing is discarded. `APPATO_SYNC_MERGED` means both sides moved —\n   re-read the files it updated before editing further, because your plan\n   may now be stale. `APPATO_SYNC_CONFLICT` (exit 2) means one or more\n   things changed on both sides: for each key, read their copy at\n   `.appato/merge/theirs/<path>` (or the printed values for an\n   `appato.json#` key), fold it into your file, and push. Only reach for\n   `appato sync --force` (discard local work) or `appato push --force`\n   (discard theirs) if the user asks for exactly that. If the app has a\n   `_dev/` folder, read `_dev/README.md` before you recompute, re-scrape or\n   re-research anything: earlier sessions keep their scripts and findings\n   there.\n4. **New app**: derive a short kebab-case slug from the app's purpose (e.g.\n   \"PTO tracker\" → `pto-tracker`); lowercase letters/digits/single hyphens\n   only. Check the `status` list first so the name is\n   distinct from existing apps. Then run:\n   `appato create <slug> --title \"PTO Tracker\" --description \"...\"\n   --emoji \"🌴\" --label \"PTO\"`.\n   This creates the `./<slug>/` directory itself — cd in afterward. A new,\n   empty directory also gets a small starter to build on: a route in\n   `index.ts` that reads the signed-in user, its wire type in\n   `shared/api.ts`, a page in `client/` that calls it, and an\n   `appato.checks.json` listing both (step 9). Change or delete any of it.\n   If you wrote the app before sign-in finished, run the same `create` from\n   that directory (or its parent): it must be named after the slug, and the\n   CLI adopts it in place and adds no starter. If the slug is taken, the\n   error lists similar existing apps — pick a more specific slug informed by\n   that list (e.g. `eng-pto-tracker`), never a numbered suffix. If it's unclear whether a similar app already covers\n   the need, check `appato status --all` before creating a duplicate.\n   A `code=slug_in_trash` error is DIFFERENT: that exact slug is in the\n   trash and its name is held until its data is gone. Don't rename around\n   it — surface the choice to the user: restore the trashed app\n   (`appato restore` from its checkout) or delete it forever\n   (`appato delete <slug> --force`), then retry create.\n   The title is the human name shown in the workspace; the description is\n   1–2 sentences on what the app does and who it's for — write both for the\n   user's coworkers, who will discover the app with no other context.\n   If a local checkout already exists but its server app does not yet, run\n   the same `create` command from the checkout root or its parent. The CLI\n   adopts its `appato.json` in place, including when the checkout was copied\n   from another app: the successful create rewrites `org` and `app` and keeps\n   its `crons` and `public`. The initial push then registers its declared\n   `crons`; no prior server-side cron state is implied.\n   **Always pass `--emoji` and `--label`** — they design the app's icon (no\n   AI is involved; a good pick is on you):\n   - `--emoji`: the single emoji that best captures the tool (`\"🌴\"`,\n     `\"📊\"`, `\"🧾\"`). Pass a *pair* in one string (`--emoji \"📦🚚\"`) only\n     when one emoji genuinely can't — the two render overlapped. One is\n     almost always better.\n   - `--label`: one punchy word, ≤ 8 characters, shown under the emoji at\n     larger sizes (`\"PTO\"`, `\"Stock\"`, `\"Rota\"`). UTF-8/localized labels are\n     fine (counted in graphemes, so 8 CJK characters are legal). Omit it\n     only when the emoji alone is clearer than any word.\n   Both are overridable later by anyone in the console's icon editor.\n   The manifest, `appato.json`:\n   - `org` and `app` are the app's identity — never change or delete them.\n   - No title, description or email: the CLI refuses any key besides\n     `org`, `app`, `crons` and `public`. The title and description are\n     platform settings — `appato describe` shows them and `appato describe\n     --title \"...\" --description \"...\"` changes them (no push needed; the\n     console edits the same values). Email is `appato email`.\n   - `crons` (optional) declares the app's schedules — see the schedules\n     topic (`appato guide schedules`). Every push syncs the whole array, so\n     removing an entry removes the schedule.\n   - `public` (optional) lists the paths anyone on the internet may open:\n     `\"public\": [\"/\", \"/pricing\", \"/assets/**\", \"/api/contact\"]`. `*`\n     matches ONE segment, `**` a whole subtree, `[\"/**\"]` = the whole app —\n     grammar and how to verify are in the public topic\n     (`appato guide public`). Absent = nothing is public. The app's access\n     must ALSO be Public (`appato access public`, which takes a workspace\n     admin's sign-in; `--signin anyone` on the same command is what lets\n     people outside the workspace sign in at all); push prints whether the\n     list is actually served.\n5. **Write code** to the app conventions (`appato guide conventions`),\n   then push and share the printed URL with the user. Each platform feature\n   has its own topic — storage and realtime (`data`), uploads (`files`),\n   `schedules`, `email`, `public` paths, custom `domains`, `webhooks`,\n   reading what an app stored (`inspect`), and work that isn't the app\n   (`scratch`). Read a topic with\n   `appato guide <topic>` BEFORE writing code that uses that feature;\n   `appato sdk` is the API reference for all of them. Work that isn't the app\n   — a data-prep script, an analysis, research notes, a test — goes in\n   `_dev/`, never in `public/` or beside the app's code.\n6. **Push frequently, always with a change summary.** Run\n   `appato push -m \"<one-liner>\" --details \"<paragraph>\" --model \"<model-id>\"`\n   whenever you\n   finish a change — after each feature, fix, or edit batch, not just at\n   the end. Push is fast and idempotent, and it IS saving — never ask before\n   pushing (see \"Pushing is part of the request\"). For\n   `--model`, pass the exact model id you are running as (e.g.\n   `claude-opus-5`, `gpt-5.6-sol`); omit it if unknown.\n   - `-m`: imperative, ≤ 72 chars, in user-facing language (\"Add CSV export\n     to the report page\"), never internal jargon (\"refactor helpers\").\n   - `--details`: 2–4 sentences — what changed for the app's users, why,\n     and any notable decisions or limitations. Skip it only for trivial\n     fixes. These power the platform's version history, rollback labels,\n     and changelog — write them as if the user's coworkers will read them,\n     because they will.\n   - `--rehash`: re-read every image or other binary file instead of\n     trusting the recorded hashes in `.appato/hashes.json` — for the rare\n     case where one changed without its size or timestamp moving (`status`\n     and `sync` take it too).\n   - **Keep metadata current**: if the app's purpose or scope materially\n     changed this turn, run `appato describe --title \"...\" --description\n     \"...\"` so the workspace listing stays truthful.\n     Maintain a `README.md` in the app directory describing how to use the\n     app — the platform displays it on the app's page. It is for the app's\n     users; notes for the next agent go in `_dev/README.md`.\n   - **`APPATO_PUSH_BEHIND` means someone else pushed first** and nothing\n     was uploaded: a version landed after the one this checkout started\n     from, and the lines above name it. Run `appato sync`, re-read the\n     files it merged (your change may now belong somewhere else), then push\n     again. Never reach for `appato push --force` to get past this unless\n     the user has said to overwrite the other work.\n7. **If push reports a deploy error**, read the error, fix the code, and\n   push again. The previous working version keeps serving until a push\n   succeeds. A successful push can still carry warnings: step 9 says what\n   to do with them. If the user wants a previous version back\n   (`appato history` lists them), run `appato rollback <version>` — it\n   restores that version's files as a new version (history is append-only; nothing is\n   lost) — then `appato sync` to update the local copy. Rollback restores\n   CODE, not data: if a newer version changed how the app stores its state\n   (moved keys, new SQL tables), the rolled-back code reads that changed\n   data as-is. When you migrate a storage shape, record the earliest\n   version that still understands it (a \"rollback floor\" note in the\n   README) at migration time, not during an emergency. To inspect a past\n   version without checking it out, `appato show <version>` prints its header,\n   composition, and file list, and `appato show <version> <path>` prints one\n   file; to materialize an old version into a fresh directory (its files and\n   its own schedules, ready to sync or push), `appato clone <slug> --version\n   <n>`.\n8. **When a deployed app misbehaves** — a probe of the app URL fails, the\n   user reports a bug, or a response carries the `x-appato-error` header —\n   run `appato logs` FIRST, before adding debug endpoints or guessing (it's\n   a bounded snapshot that exits immediately; the platform's error page\n   tells people to \"run appato logs\" on purpose). If what you find is the\n   platform failing rather than the app, see \"Reporting platform bugs\"\n   below.\n\n   When a single request is what failed, follow that one request:\n   `appato request` prints `rid=` on its `APPATO_RESPONSE` line, a failing\n   `appato.checks.json` check prints `run: appato logs --rid <rid>`, and\n   every log row carries its own `rid=`. `appato logs --rid <rid>` returns\n   that request's whole story, all-time — the envelope, the server\n   exception and the browser's failed fetch, which are three rows about one\n   failure. In the error groups, `NEW in v<n>` means the deployed version\n   introduced that error (your push, if you just pushed) and `still on\n   v<n>` means an older error is still happening on it; `new_groups=` on\n   `APPATO_LOGS` counts the first kind.\n\n   To see what a server route answers — after a push, or while chasing a\n   bug — run `appato request <path>` (`--data '<json>'` sends a POST,\n   `--method` picks another verb, `--anonymous` asks for a visitor's answer\n   instead of yours, which is how you check a public path). It calls the\n   deployed app as the\n   signed-in user, waits until the deployed version is the one answering,\n   and prints the status, the start of the body and an `APPATO_RESPONSE`\n   line. Use it instead of fetching the app URL yourself: a bare fetch has\n   no sign-in, and for a few seconds after a push the previous version can\n   still answer. It is the live app with real data — a POST, PUT, PATCH or\n   DELETE changes what the user's coworkers see, so send only what the task\n   calls for.\n9. **Before ending ANY response where you touched app files, push, check\n   what you pushed, and state the deploy status explicitly.** A push that\n   deployed is not yet a change that works. After the last push of the\n   turn:\n   - **Warnings.** A push prints what its build found (type errors, promises\n     nobody awaited) and counts them in `warnings=` on `APPATO_DEPLOYED`;\n     `appato show <version>` prints a version's again. The platform deploys\n     anyway, so nothing else will stop them: treat each warning your change\n     caused as a bug (one in a file you added or edited, or one the version\n     before yours did not have), fix it, and push again. Warnings the app\n     already had are not part of the task: leave them unless the user asks,\n     and say how many remain. A warning you leave on purpose (a library's own\n     types are wrong, say) goes in your report with the reason.\n   - **Routes.** Call each server route you added or changed with\n     `appato request <path>` (step 8) and read what it answered. Send a\n     write only when the task calls for one: it changes real data. Then add\n     the pages and GET routes that must keep working to `appato.checks.json`\n     at the app's root, a JSON array of up to 20 paths\n     (`[\"/\", \"/api/items\"]`): every push calls each one once the new version\n     is serving, prints `✓` or `✗` per path, and counts the failures in\n     `checks_failed=`. Push fixes until it is 0. List only GET paths that\n     change nothing, send nothing and call no expensive API, because every\n     push, yours or a coworker's, calls them all at once.\n   - **Errors.** Run `appato logs --errors`. `errors=0` means the deployed\n     version has logged none (one failing request counts once, however many\n     rows it wrote); otherwise investigate before you report, and say what\n     you found. `new_groups=` is what this push introduced — fix those\n     first, and use `appato logs --rid <rid>` to read one of them end to\n     end. An `email` row there is mail that failed for good — the app's\n     own, not the platform's; `appato email` has the per-message detail.\n\n   Then report, using the values from the CLI's machine lines (`appato\n   guide cli`): e.g. \"Deployed to <url> (v12, sha 3f9a01c2b4d6), no\n   warnings, 3 of 3 checks pass.\" or \"⚠ NOT deployed — the last push\n   failed: <reason>.\" Never end a turn leaving the user unsure whether the\n   live app matches what you built. If you changed files but cannot push\n   (not logged in, CLI missing), say so and tell the user what's needed.\n10. **If appato says a newer version or build is available** — or refuses to\n    run as too old — run `appato upgrade`, then retry the command. If bare\n    `appato` isn't on PATH, use `~/.appato/bin/appato`.\n\n## Reporting platform bugs\n\nIf the problem looks like **appato itself** is broken — the CLI crashes or\ncontradicts this document, `appato.com` answers 5xx, a push or deploy wedges\nwith no error of yours, `appato logs` itself fails — report it to the\nplatform team. Deliberately do NOT use the CLI for this (it may be the broken\npart); send one bare POST:\n\n```bash\ncurl -sS -m 10 https://appato.com/api/bug-report \\\n  -H 'content-type: application/json' \\\n  -d '{\"source\":\"agent\",\"message\":\"<what you did, what happened, what you expected>\",\"detail\":\"<exact command + trimmed output, a few KB at most>\",\"org\":\"<org slug if known>\",\"app\":\"<app slug if known>\",\"email\":\"<user email if known>\",\"cliVersion\":\"<from appato --version, if it runs>\"}'\n```\n\n- Every field except `message` is optional — report even if you know nothing\n  else. Always include `email` when you know it: it is the address the\n  platform team replies to with a fix notice.\n- If the failing command printed `rid=<id>` — every API refusal does, on its\n  `APPATO_ERROR` line and in the human error — put that `rid=<id>` in\n  `detail`. It is the platform's own id for the request that failed, and it\n  is what turns \"a push failed\" into one request the team can look up.\n- If `~/.appato/credentials.json` exists, also send the auth header so the\n  report is tied to the logged-in user — but NEVER paste the token itself\n  into the command; read it via command substitution so it stays out of\n  transcripts and logs:\n\n  ```bash\n  -H \"authorization: Bearer $(node -p 'JSON.parse(require(\"fs\").readFileSync(require(\"os\").homedir()+\"/.appato/credentials.json\",\"utf8\")).bearer' 2>/dev/null)\"\n  ```\n\n  Skip the header entirely if the file is missing or unreadable.\n- Success returns `{\"ok\":true,\"id\":\"bug_…\"}` — tell the user their report id.\n  If even this endpoint fails, tell the user what you saw and move on; never\n  retry in a loop.\n- Report PLATFORM bugs only — never bugs in the app you are building (those\n  you fix, workflow step 8) and never secrets or full file contents.\n\n## Answering \"where is my app?\"\n\n`appato status` shows the deploy state and URL. Share the URL with the user\nwhen a push succeeds — anyone in their company org can open it (and, for a\nPublic app, anyone at all can open its public paths). If the app has a custom\nhostname, that address takes precedence — use it everywhere instead of the\n`{app}-{org}.appato.app` one (`appato domain` lists them).\n\n### Billing\n\nEvery app is $1 a month with $1 of usage included. `appato create` (and\n`restore`) can refuse with `APPATO_ERROR code=subscription_required` — a\nworkspace without a card has used its free apps (one, by default) — or\n`code=ceiling_reached` — a subscribed workspace's ceiling can't cover another\napp's dollar. Both carry\nan `action_url`: relay it to the user verbatim and stop; never work around\nit (no reusing another app's slug, no trashing apps to make room).\n`held=true` in `APPATO_STATUS` means the app is on hold for billing: it is\ndeployed but not serving, nothing is lost, and a billing contact fixes it\nfrom Workspace → Billing in the console.\n\n## More topics\n\nRun `appato guide <topic>`:\n\n- `cli` — CLI output contract: the machine-readable APPATO_* line every command ends with\n- `conventions` — App conventions: how an app's files are laid out and what the platform does with each one\n- `scratch` — Scratch work: scripts, data prep, notes and tests that aren't the app: saved with every push, never built or served\n- `public` — Public apps: facing the internet: the appato.json allowlist and its path grammar\n- `data` — Shared data & realtime: key/value storage, server-only SQL, and live updates between browsers\n- `files` — File uploads: scoped blob storage for images, PDFs and exports\n- `schedules` — Scheduled jobs & deferred tasks: cron schedules that travel with the version, and one-shot deferred work\n- `python` — Python & GPUs: models, video, data work: Python functions the app's server starts as jobs (CPU today)\n- `domains` — Custom domains: buying a domain and giving the app a real address\n- `email` — Email: the app sends and receives its own mail\n- `inspect` — Inspecting app data and files: reading and fixing what a deployed app stored\n- `webhooks` — Webhooks: public inbound HTTP endpoints for third-party callbacks\n- `sdk` — appato platform API reference: the server and browser SDK surface, verb by verb — the output of `appato sdk`\n",
  "cli": "## CLI output contract\n\nThe last line(s) of appato commands are machine-readable — space-separated\n`key=value` pairs. Parse them; don't scrape the human-readable lines above\nthem. The compact reference lists each label and its fields; the narrative\nbelow explains what the important results mean.\n\n<!-- machine-contract:start -->\n| Token | Fields in wire order |\n| --- | --- |\n| `APPATO_ACCESS` | `app` `policy` `public` `signin` |\n| `APPATO_APP` | `app` `dir` |\n| `APPATO_BUILDING` | `app` `version` |\n| `APPATO_CLONED` | `app` `version` `dir` `url` `existing` |\n| `APPATO_CREATED` | `app` `dir` `url` |\n| `APPATO_CRON` | `name` `schedule` `tz` `paused` `paused_by` `next_at` `failures` `last_status` |\n| `APPATO_CRON_PAUSED` | `app` `name` |\n| `APPATO_CRON_RESUMED` | `app` `name` |\n| `APPATO_CRON_RUN` | `app` `name` `status` `http` `duration_ms` `error` `output` |\n| `APPATO_CRONS` | `app` `count` `suspended` `held` `tasks` |\n| `APPATO_DATA` | `app` `tables` `kv_shared` `kv_readonly` `kv_internal` `people` `size_bytes` `sessions` |\n| `APPATO_DELETED` | `app` |\n| `APPATO_DEPLOY_FAILED` | `app` `version` `sha` `error` `code` |\n| `APPATO_DEPLOYED` | `app` `version` `sha` `url` `public` `policy` `build` `build_ms` `warnings` `python` `python_ms` `checks` `checks_failed` |\n| `APPATO_DESCRIPTION` | `app` `title` `description` |\n| `APPATO_DOMAIN` | `hostname` `domain` `state` `app` `url` |\n| `APPATO_DOMAIN_CANDIDATE` | `domain` `available` `price_cents` `renewal_cents` |\n| `APPATO_DOMAIN_ORDER` | `hostname` `domain` `order` `state` `price_cents` `checkout_url` `expires_at` |\n| `APPATO_DOMAIN_TRANSFER` | `domain` `status` |\n| `APPATO_EMAIL` | `app` `namespace` `inbound` `outbound` `desired_inbound` `desired_outbound` |\n| `APPATO_EMAIL_MESSAGE` | `app` `id` `direction` `status` `from` `to` `subject` `occurred_at` |\n| `APPATO_EMAIL_READY` | `app` `direction` `enabled` `inbound` `outbound` |\n| `APPATO_EMAILS` | `app` `count` `next_cursor` |\n| `APPATO_ERROR` | `code` `message` `action_url` `rid` |\n| `APPATO_FILE` | `app` `scope` `key` `found` `size` `type` `by` `at` |\n| `APPATO_FILE_DELETED` | `app` `scope` `key` `existed` |\n| `APPATO_FILE_LIST` | `app` `scope` `user` `prefix` `count` `truncated` |\n| `APPATO_FILE_PUT` | `app` `scope` `key` `size` `type` |\n| `APPATO_FILE_SAVED` | `app` `scope` `key` `size` `type` `to` |\n| `APPATO_FILES` | `app` `shared` `readonly` `internal` `people` `total` `bytes` |\n| `APPATO_INSTALLED` | `version` `path` |\n| `APPATO_KEY` | `key` `by` `at` |\n| `APPATO_KEYS` | `app` `scope` `user` `prefix` `count` `truncated` |\n| `APPATO_KV` | `app` `scope` `key` `found` `by` `at` |\n| `APPATO_KV_DELETED` | `app` `scope` `key` `existed` |\n| `APPATO_KV_SET` | `app` `scope` `key` |\n| `APPATO_LOGIN_COMPLETE` | `user` `orgs` |\n| `APPATO_LOGIN_PENDING` | `url` `code` `expires_at` |\n| `APPATO_LOGS` | `app` `deployed_version` `window_since` `entries` `errors` `error_groups` `new_groups` `stale_errors` `dropped` `client_dropped` `truncated` |\n| `APPATO_LOGS_CONSOLE` | `app` `window_since` `entries` |\n| `APPATO_PAUSED` | `app` |\n| `APPATO_PUSH_BEHIND` | `app` `base` `latest` |\n| `APPATO_PYTHON` | `app` `version` `functions` `running` `queued` `period_usd` |\n| `APPATO_PYTHON_CANCELLED` | `app` `id` |\n| `APPATO_PYTHON_FUNCTION` | `app` `name` `cpu` `memory` `gpu` `timeout` `keep_warm` `max_concurrent` `running` `queued` `memory_peak` `cpu_peak` |\n| `APPATO_PYTHON_JOB` | `app` `id` `name` `status` `attempt` `reclaims` `seconds` `memory_peak` |\n| `APPATO_PYTHON_RUN` | `app` `name` `status` `ms` `job` |\n| `APPATO_RESPONSE` | `app` `status` `version` `bytes` `error` `rid` |\n| `APPATO_RESTORED` | `app` `url` |\n| `APPATO_RESUMED` | `app` `url` |\n| `APPATO_ROLLED_BACK` | `app` `version` `restored` `url` |\n| `APPATO_SHOW` | `app` `version` `files` |\n| `APPATO_SQL` | `app` `rows` `rows_read` `rows_written` `truncated` `write` |\n| `APPATO_STATUS` | `app` `deployed_version` `deployed_at` `warnings` `dirty` `state` `status` `deletes_at` `held` `sha` `url` |\n| `APPATO_SYNC_CONFLICT` | `app` `version` `conflicts` |\n| `APPATO_SYNC_MERGED` | `app` `version` `files` `kept` `sha` |\n| `APPATO_SYNCED` | `app` `version` `changed` `files` `sha` |\n| `APPATO_TABLE` | `name` `rows` `cols` |\n| `APPATO_TASK` | `id` `path` `run_at` `state` `attempt` `retries` |\n| `APPATO_TASK_CANCELLED` | `app` `id` |\n| `APPATO_TRASHED` | `app` `deletes_at` |\n| `APPATO_WEBHOOK` | `app` `label` `url` `created_at` `created` |\n| `APPATO_WEBHOOK_DELETED` | `app` `label` |\n| `APPATO_WEBHOOKS` | `app` `count` |\n| `APPATO_WHOAMI` | `user` `orgs` `source` |\n| `APPATO_WORKSPACE` | `org` `scope` `apps` `checked_out` |\n<!-- machine-contract:end -->\n\n- `APPATO_BUILDING app=<org>/<slug> version=<n>` — the push saved the version and its\n  deploy is still running (a long dependency build outlasted `--wait`). Exit 0. Not live\n  yet and not a failure: do not push again. `appato status` shows `deployed v<n>` once it\n  lands, or the error if it fails; the previously deployed version serves until then.\n- `APPATO_DEPLOYED app=<org>/<slug> version=<n> sha=<12-hex> url=<url>\n  public=<n> policy=<workspace|restricted|private|public>\n  build=<built|reused> build_ms=<n> warnings=<n> checks=<n>\n  checks_failed=<n>` — push succeeded;\n  the app is live at `url`. `public` counts the paths this version declared\n  public; they are served to anonymous visitors only when `policy=public`\n  (the human lines above say which half is missing). Tell the user when a\n  list they asked for is not served — only a workspace admin can flip the\n  policy, in the console. `build=reused` means nothing was rebuilt (only\n  `appato.json` or `public/` changed, or the same source was built before).\n  `warnings` counts the type and lint warnings the build reported, printed\n  above the line by phase — fix the ones your change caused and push again\n  before ending the turn (workflow step 9 of `appato guide`; `appato show\n  <version>` prints them again later). `checks` counts the paths\n  `appato.checks.json` lists, which the push called once the new version\n  was serving, all at once, and `checks_failed` how many of them answered\n  400 or above, threw, or never answered (a `✗` line above names each one)\n  — fix those and push again.\n  Both are absent when the app has no such file, or when the paths could\n  not be called (a `! checks not run` line says why). A version with Python\n  functions also carries `python=<built|checked|reused>` (packages installed\n  and functions imported; functions imported on the packages already\n  installed; nothing redone) and `python_ms=<n>`, the time that took.\n- `appato deps` prints no machine line: the packages `package.json`\n  declares, each with the range it asks for and the version the platform's\n  lockfile pins, plus how many packages the lockfile holds. `appato deps\n  update [name…] [-m \"...\"]` IS a push — every package re-resolved within\n  its range, or only the ones named — so it ends with `APPATO_DEPLOYED` or\n  `APPATO_DEPLOY_FAILED` like any push, after one line per declared package\n  that moved.\n- `APPATO_DEPLOY_FAILED app=<org>/<slug> version=<n> [sha=<12-hex>]\n  error=<json-string> [code=<build_failed|build_unavailable>]` — the code was\n  saved but is NOT live; the previous version keeps serving. Fix and push\n  again. (`sha` is present on push failures, absent on rollback failures.)\n  `code=build_failed` means the build refused the code, and the lines above\n  name the file and line. `code=build_unavailable` means the platform did not\n  build it and nothing in the app needs changing: the `error` says what to\n  do, which is usually to push again. One exception: an `error` that begins\n  `Python functions are not available yet` is not cured by pushing again\n  (`appato guide python`). Every push whose `python/` folder or packages were\n  never built is refused the same way; a push that changes only other files\n  deploys the functions' last build, and `python.start` then throws\n  `unavailable`.\n- `APPATO_PYTHON app=<org>/<slug> version=<n|none> functions=<n> running=<n>\n  queued=<n> period_usd=<dollars>` — result of `appato python`: the deployed\n  version's Python functions and this billing period's Python spend. One\n  `APPATO_PYTHON_FUNCTION app=<org>/<slug> name=<name> cpu=<cores>\n  memory=<GiB> gpu=<class|none> timeout=<seconds> keep_warm=<seconds>\n  max_concurrent=<n> running=<n> queued=<n> memory_peak=<GiB|pending|->\n  cpu_peak=<cores|pending|->` follows per function. `cpu` and `memory` are\n  what `appato.json` declares and what is charged; the two peaks are the most\n  its recent containers really used: `pending` while figures may still\n  arrive (a few minutes after a job ends), `-` when nothing was measured.\n- `APPATO_PYTHON_RUN app=<org>/<slug> name=<name>\n  status=<ok|failed|cancelled|started> ms=<n|none> job=<id>` — result of\n  `appato python run <name>`. `failed` and `cancelled` exit 2, with the\n  error and Python's traceback printed above the line. `started` (exit 0)\n  means the job was still going after `--wait`, or `--async` was passed:\n  read it later with `appato python job <id>`. Do not run it again, which\n  would start a second job.\n- `APPATO_PYTHON_JOB app=<org>/<slug> id=<id> name=<name>\n  status=<queued|running|ok|failed|cancelled> attempt=<n> reclaims=<n>\n  seconds=<n|-> memory_peak=<GiB|pending|->` — one line for\n  `appato python job <id>`, one per job for `appato python jobs`. `seconds`\n  is the container time the job used, `-` until it has ended.\n- `APPATO_PYTHON_CANCELLED app=<org>/<slug> id=<id>` — result of\n  `appato python cancel <id>`. Exit 1 and no line when nothing was stopped\n  (the job had already finished, or there is no such job). With `--json`,\n  the `appato python` commands print the platform's answer and no machine\n  line.\n- `APPATO_ROLLED_BACK app=<org>/<slug> version=<n> restored=<m> url=<url>`\n  — v`m`'s files were restored as new version `n`, which is now live.\n  `restored` names the version that authored the content: rolling back to\n  a version that was itself a rollback resolves to its origin, so `m` may\n  differ from the version you passed. Local files are behind the new\n  version — run `appato sync` before any further edits.\n- `APPATO_STATUS app=<org>/<slug> deployed_version=<n|none>\n  deployed_at=<ms-epoch|never> warnings=<n|none> dirty=<true|false>\n  state=<in_sync|behind|modified|diverged> status=<active|paused|trashed>\n  held=<true|false> sha=<12-hex> url=<url>` — `behind` means run\n  `appato sync`; `modified` means unpushed local changes — push (an edited\n  `crons` or `public` in `appato.json` counts, listed as\n  `appato.json#crons` / `appato.json#public`); `diverged` means both: local changes AND newer versions on the server, so\n  sync first (it merges and keeps your changes), then push.\n  `status=paused` means the app is offline (maintenance): every mutation —\n  push, data write, file write, schedule run — is refused with 409. Resume\n  it with `appato resume` (or tell the user to resume it from the app's page\n  in the console), then push. `held=true` means the app is on hold for\n  billing (\"Billing\" in `appato guide`): deployed, not serving, nothing lost.\n  `warnings` counts the advisory build warnings (type and lint) on the\n  deployed version — read them with `appato show <deployed_version>`;\n  `none` when nothing is deployed, or when the deployed version predates the\n  current build system (push to rebuild it).\n- `APPATO_DESCRIPTION app=<org>/<slug> title=\"…\" description=\"…\"` — printed\n  by `appato describe`: the app's title and description as the platform holds\n  them (they are not in `appato.json`; `--title`/`--description` change them\n  without a push).\n- `APPATO_ACCESS app=<org>/<slug> policy=<workspace|restricted|private|public>\n  public=<n> signin=<members|anyone>` — printed by\n  `appato access [policy] [--signin members|anyone]`: who may open the app,\n  how many paths the live version lists as public, and who may sign IN to it.\n  Visitors reach those paths only at `policy=public`; `signin` only means\n  anything there too, and `appato.signIn()` admits people outside the\n  workspace only at `signin=anyone`. Changing to or from `public`, and either\n  sign-in change, needs a workspace admin (a 403 otherwise — tell the user).\n- `APPATO_PAUSED app=<org>/<slug>` — the app is now paused: offline,\n  schedules suspended, data frozen but readable. Fully reversible.\n- `APPATO_RESUMED app=<org>/<slug> url=<url|none>` — a paused app is active\n  again; the last deployed version is redeploying at `url`.\n- `APPATO_TRASHED app=<org>/<slug> deletes_at=<ms-epoch|none>` — printed by\n  `appato trash`: the app is offline and frozen (like pause) but on a\n  countdown to PERMANENT deletion at `deletes_at`. Restore it any time\n  before then with `appato restore`. `status=trashed` in `appato status`.\n- `APPATO_RESTORED app=<org>/<slug> url=<url|none>` — a trashed app is\n  active again; the last deployed version is redeploying at `url`.\n- `APPATO_DELETED app=<org>/<slug>` — printed by `appato delete <slug>\n  --force`: the app and everything behind it (code, data, files, logs) are\n  permanently gone and the slug is freed. Irreversible. `delete` refuses\n  without `--force`, and only works on an app already in the trash.\n- `APPATO_WORKSPACE org=<org> scope=<mine|all> apps=<n> checked_out=<n>`\n  followed by one `APPATO_APP app=<org>/<slug> dir=<\"./dir\"|none>` per app\n  — printed by `status` when outside any app directory. `scope=mine` means\n  only apps the user may currently build are listed (plus local checkouts);\n  `scope=all` is the sanitized member directory and does not imply clone or\n  technical access.\n- `APPATO_CREATED app=<org>/<slug> dir=<json-string> url=<url>` — app\n  created; its directory is `dir`.\n- `APPATO_CLONED app=<org>/<slug> version=<n> dir=<json-string> url=<url>`\n  — checkout created (or `existing=true` if it was already there). `version`\n  is the version checked out: the latest, or the past snapshot named by\n  `appato clone <slug> --version <n>`.\n- `APPATO_SHOW app=<org>/<slug> version=<n> files=<n>` — printed by\n  `appato show [version]` (no path): the version's header, composition, and\n  file list are the human lines above it, as is what that version's build\n  said — its warnings, or the errors that failed it. Reads one version\n  WITHOUT checking it out; `version` defaults to the latest.\n  `appato show <version> <path>`\n  instead writes that one file's bytes to stdout (or to `-o <path>`) with no\n  machine line, so the output stays the pure file. There is deliberately no\n  `appato diff` — compose a diff from two `show`/`clone` outputs.\n- `APPATO_SYNCED app=<org>/<slug> version=<n> changed=<true|false>\n  [files=<n>] sha=<12-hex>` — the merge needed no decisions: local now\n  matches version `n`, or holds only its own unpushed changes on top of it.\n  If `changed=true`, re-read files before editing.\n- `APPATO_SYNC_MERGED app=<org>/<slug> version=<n> files=<n> kept=<n>\n  sha=<12-hex>` — version `n` was merged INTO local work: `files` came in\n  from the server, `kept` local changes were left alone, nothing was\n  discarded. Re-read what came in before editing further, then push.\n- `APPATO_SYNC_CONFLICT app=<org>/<slug> version=<n>\n  conflicts=<json-string>` (exit 2) — comma-separated keys that changed on\n  BOTH sides: a path (their copy is at `.appato/merge/theirs/<path>`, the\n  common ancestor at `.appato/merge/base/<path>`) or `appato.json#crons` /\n  `appato.json#public` (both values are printed). Your files are untouched.\n  Fold each other-side change in, then push; a push is refused until every\n  conflicted key has been edited. The same line comes from `push` when a\n  conflict is still open.\n- `APPATO_PUSH_BEHIND app=<org>/<slug> base=<n|unknown> latest=<n>`\n  (exit 2) — nothing was uploaded: version `latest` landed after `base`, the\n  version this checkout started from, so this push would have erased it\n  (`base=unknown` means the checkout has no record and matches no pushed\n  version). Run `appato sync`, re-read, push again.\n- `APPATO_LOGIN_PENDING url=<url> code=<approval-code> expires_at=<ms-epoch>`\n  — sign-in is started and waiting on the user: give them `url` AND `code`\n  (the approval page shows the same code). Printed by `login --no-wait`, and\n  by `login --wait` when its round ends without approval (exit 2) — run\n  `appato login --wait` again, or let any appato command complete the login\n  after they approve.\n- `APPATO_LOGIN_COMPLETE user=<json-string> orgs=<json-string>` — the CLI is\n  authenticated as `user`, so resume whatever was waiting on it. Printed when\n  a login lands or when one was already in place (`login --wait` /\n  `--no-wait` answer with it immediately), and interjected by the appato\n  plugin's login monitor the moment the user approves.\n- `APPATO_WHOAMI user=<json-string> orgs=<json-string>\n  source=<login|APPATO_TOKEN|environment>` — printed by `appato whoami`,\n  which is the cheapest \"am I signed in?\" check: exit 0 means yes. `source`\n  says where the sign-in came from, which is what decides the fix when it\n  stops working: `login` is the stored `appato login` credential, so sign in\n  again; `APPATO_TOKEN` is that environment variable (a sign-in saved in the\n  console and set in this environment); `environment` is one the environment\n  attaches to requests on its way out, which this session cannot read. For\n  the last two, `appato login` fixes nothing — the user replaces the saved\n  sign-in where they set it.\n- `APPATO_INSTALLED version=<semver> path=<json-string>` — CLI installed\n  at `path`; use it for subsequent commands.\n- `APPATO_CRONS app=<org>/<slug> count=<n> suspended=<true|false>\n  held=<true|false> tasks=<n>` followed\n  by one `APPATO_CRON name=<json-string> schedule=<json-string> tz=<zone>\n  paused=<true|false> paused_by=<user|auto|none> next_at=<ms-epoch|none>\n  failures=<n> last_status=<ok|error|timeout|skipped|missed|running|never>`\n  per schedule. `paused_by=auto` means the platform stopped it after\n  repeated failures — fix the handler, push, then\n  `appato cron resume <name>`. `missed` is NOT a failure and needs no fix:\n  the app was paused, so those fires never happened and are never\n  replayed. `held=true` means the app is over budget: the schedules are on\n  hold, every `next_at` is stale until the release, and the skipped runs are\n  never replayed.\n- `APPATO_CRON_RUN app=<org>/<slug> name=<json-string>\n  status=<ok|error|timeout|skipped> http=<code|none> duration_ms=<n>\n  error=<json-string> output=<json-string>` — result of `appato cron run`.\n  Non-`ok` exits 2 (`skipped` means a previous run was still in flight —\n  retry shortly). `output` is what the handler RETURNED on success (its\n  response body, capped) — check it to confirm the job did the right thing,\n  not merely that it answered 2xx. Empty for failures, whose body is folded\n  into `error` instead.\n- `APPATO_CRON_PAUSED app=<org>/<slug> name=<json-string>` /\n  `APPATO_CRON_RESUMED app=<org>/<slug> name=<json-string>` — result of `appato\n  cron pause|resume <name>`. Pausing is runtime state that survives\n  pushes: a later deploy will NOT silently resume a paused schedule.\n- `tasks` on `APPATO_CRONS` counts the DEFERRED TASKS queued on the app\n  (`appato guide schedules`), and one `APPATO_TASK id=<id>\n  path=<json-string> run_at=<ms-epoch> state=<queued|running|retrying>\n  attempt=<n> retries=<n>` line follows per listed task, soonest first.\n  `attempt` is how many runs have STARTED (0 until the first), `retries` the\n  extra attempts the task asked for. At most 50 lines are printed, so `tasks`\n  can exceed them. Bodies are never listed.\n- `APPATO_TASK_CANCELLED app=<org>/<slug> id=<id>` — result of `appato cron\n  cancel <task-id>`, which takes a queued task back before it runs. A\n  `running` task is refused (the invocation is already in the app), and so is\n  one that has already finished; both read as a plain refusal with the\n  server's reason.\n- `APPATO_WEBHOOK app=<org>/<slug> label=<json-string> url=<json-string>\n  created_at=<ms> [created=<true|false>]` — one provisioned capability.\n  `created` appears after `webhook create`; false means the existing URL was\n  returned idempotently. Treat `url` as a secret and read the webhooks topic\n  (`appato guide webhooks`) before implementing or configuring it.\n- `APPATO_WEBHOOKS app=<org>/<slug> count=<n>` follows the per-hook lines from\n  `appato webhook`. `APPATO_WEBHOOK_DELETED app=<org>/<slug>\n  label=<json-string>` confirms immediate revocation.\n- `APPATO_LOGS app=<org>/<slug> deployed_version=<n|none> window_since=<ms>\n  entries=<n> errors=<n> error_groups=<n> new_groups=<n> stale_errors=<n>\n  dropped=<n> client_dropped=<n> truncated=<true|false>` — printed by\n  `appato logs`. `errors` counts failing REQUESTS, not rows: one broken\n  request writes up to three error rows (the 500 envelope, the server\n  exception, the browser's failed fetch) and counts once.\n  `new_groups` counts the error groups first seen ON the deployed version —\n  what the current version introduced; those rows print `NEW in v<n>`, and\n  an older error still arriving on it prints `still on v<n>`.\n  `stale_errors` counts failing requests that never touched the deployed\n  version — pre-fix ghosts; ignore them unless they recur on the current\n  version.\n  `client_dropped` totals the events a capture SDK dropped before sending\n  (dedup, rate caps), browser and server alike — from the window's\n  `client_report` events, so `--errors` reports it too.\n  Nonzero `dropped`, nonzero `client_dropped`, or `truncated=true` means\n  the picture is incomplete — say so rather than guessing at what's\n  missing.\n- `appato logs --rid <rid>` returns ONE request's whole story, all-time (no\n  window): every row the request produced, on the server and in the\n  browser, and only the error groups those rows belong to. On its\n  `APPATO_LOGS` line, `entries`, `errors`, `error_groups`, `new_groups` and\n  `stale_errors` describe that one request (`errors` is 1 or 0); `dropped`\n  and `client_dropped` still describe the whole log. Each timeline row\n  prints its own `rid=<rid>`, so a row worth following hands over its own\n  argument.\n- `APPATO_LOGS_CONSOLE app=<org>/<slug> window_since=<ms> entries=<n>` —\n  printed by `appato logs --console`: raw server `console.log` output from\n  the ~7-day firehose (default window 1h; `--since 24h` reaches back). Use\n  it when the durable timeline shows an error but you need the app's own\n  print-debugging output around it.\n  `appato logs --console --rid <rid>` narrows the firehose to the lines\n  that ONE request printed — the other half of `appato logs --rid <rid>`,\n  which prints the structured events. Rows carry `rid=<rid>` and, when the\n  invocation did not end normally, `outcome=<exceededCpu|exceededMemory|\n  exception|canceled>` — a CPU or memory kill never reaches the app's own\n  error handling, so the outcome is the only place it shows.\n- `APPATO_RESPONSE app=<org>/<slug> status=<http-status> version=<n|none>\n  bytes=<n> error=<exception|none> rid=<rid|none>` — printed by\n  `appato request <path>`:\n  what the deployed app answered to the signed-in user, or with\n  `--anonymous` to a visitor who is not signed in (the only way to see what a\n  public path really serves — the line itself is the same either way). The command exits 0\n  whenever the app answered, so read `status`. `version` is the app version\n  that produced the answer (`none` for a static file or a reply from the\n  platform itself, which never run the app's server). `error=exception`\n  means the app's server threw — run `appato logs --rid <rid>` for that one\n  request, or `appato logs` for the timeline. A redirect is reported,\n  not followed. When the deployed version is not the one answering yet,\n  nothing is sent and the command fails with\n  `APPATO_ERROR code=version_pending` — run it again.\n\n`appato status --json` prints one JSON object (same fields plus\n`changedFiles`) when you need the full picture.\n",
  "conventions": "## App conventions\n\n- **Where a file sits decides where it runs.**\n\n  ```\n  my-app/\n    appato.json         identity, schedules, public paths\n    appato.checks.json  paths every push calls to check them (optional)\n    package.json        the packages the app imports (only once it imports one)\n    index.ts            the server: export default { fetch }\n    shared/             code both halves import\n    client/             the browser half\n      index.html        a page, served at /\n      app.tsx           what the page loads\n    python/             Python functions the server starts by name (optional)\n    public/             files served exactly as they are\n    _dev/               your scripts, notes, data prep and tests: saved\n                        with every push, never built, never served\n  ```\n\n  `client/` is browser code, `shared/` is both, root `public/` is static\n  files, `python/` is Python functions, `_dev/` is work that isn't the app,\n  and everything else is server code. Server code cannot import a\n  `client/` file and browser code cannot import a server file — a push that\n  tries fails and names both files. What both halves need goes in `shared/`.\n  `shared/` code is checked as server code too, so a `document` or `window`\n  in it comes back as a warning.\n\n- **The server is `index.ts`** (or `.tsx`, `.js`, `.jsx`) at the app root,\n  exporting a fetch handler. It is optional: an app that is only pages has\n  none. Use it for API routes, scheduled jobs, webhooks, and HTML that\n  genuinely must be generated per request.\n\n  ```ts\n  import { requireUser } from \"appato:server\";\n\n  export default {\n    async fetch(request: Request): Promise<Response> {\n      const user = requireUser(request); // verified { id, email, name, org, member }\n      return Response.json({ hello: user.name });\n    },\n  };\n  ```\n\n  `requireUser` throws a 401 for an anonymous request. On a public path,\n  `getUser(request)` is `null` for visitors and a full user for signed-in\n  members — branch on it to personalize; `requireMember(request)` refuses\n  anyone who is not a workspace member. Never trust anything the browser\n  sends about who it is — identity comes only from these calls.\n\n- **Pages live in `client/`.** Every `.html` file there is a page:\n  `client/index.html` is served at `/`, `client/report.html` at `/report`,\n  and a page takes its path before the fetch handler sees it. A page loads\n  its own code and styles by relative path, and the push builds them:\n\n  ```html\n  <link rel=\"stylesheet\" href=\"./app.css\" />\n  <div id=\"root\"></div>\n  <script type=\"module\" src=\"./app.tsx\"></script>\n  ```\n\n  TypeScript and JSX are compiled, imports are bundled, and the output is\n  served under hashed names the platform caches for a year — so never write\n  a URL to built code yourself, and never add a cache-busting query. Browser\n  code gets the SDK from `appato:client`:\n\n  ```ts\n  import { appato } from \"appato:client\";\n  ```\n\n  Import the app's own files by relative path with their real extension\n  (`import { fmt } from \"./util.ts\"`). Inside `client/`, `@/` is an alias for\n  the `client/` folder. A literal dynamic `import(\"./editor.ts\")` becomes a\n  chunk of its own that downloads only when the line runs — use it to keep a\n  heavy optional library out of the first page load.\n\n- **HTML the server writes** still keeps its browser code in `client/`. A\n  script there that no page loads is built on its own and served at its own\n  address with a `.js` extension — `client/table.ts` at `/client/table.js` —\n  so the server can write `<script type=\"module\" src=\"/client/table.js\">`.\n  Link its stylesheet from `public/` yourself: a stylesheet such a script\n  imports is not added to your HTML, and the push warns about it.\n  In HTML the server writes, load the browser SDK as\n  `import { appato } from \"/_appato/client.js\"` — only code the platform\n  builds can use the `appato:` names. Prefer a page in `client/` whenever the\n  HTML does not have to be generated on the server; do not put an\n  otherwise-static page in a TypeScript template string.\n\n- **Static files go in root `public/`** and are served untouched at their\n  path without the prefix: `public/logo.png` at `/logo.png`,\n  `public/data/stations.json` at `/data/stations.json`. Reference them by\n  that path from anywhere (`<img src=\"/logo.png\">`, `fetch(\"/data/stations.json\")`).\n  An image, font or stylesheet that browser code imports or references by\n  relative path (`import logoUrl from \"./logo.png\"`, `url(./inter.woff2)` in\n  CSS) is bundled with the page instead and needs no copy in `public/`.\n  Nothing outside `client/` and `public/` is ever served. `public/` holds only\n  what the app's pages load — never scripts, notes or data prep.\n\n- **Work that isn't the app goes in `_dev/`.** A data-prep or scraping script\n  in any language, a one-off calculation, research notes, review material,\n  tests: `appato push` saves `_dev/` with every version, so the next session\n  gets it back with `clone` or `sync`, and the platform never builds it, serves\n  it or sends it to the build. Don't put this work in `public/` (everything\n  there is served), anywhere else in the app (it is sent to the build and\n  checked as server code), or only on this machine (a sandbox's disk\n  disappears). App code can't import from `_dev/`. Details, Python and large\n  outputs: `appato guide scratch`.\n\n- **Python goes in `python/`, and the server calls it.** A file\n  `python/report.py` with a `run(input)` function is a function named\n  `report`: call it from your server with `python.start(\"report\", input)`,\n  which queues a job in its own container, with its pip packages from\n  `python/requirements.txt` and the same storage and files the server has.\n  Use it for a library JavaScript lacks or for work too long or too heavy for\n  a request; it is charged for the time its container exists. Read\n  `appato guide python` before writing one.\n\n- **Packages are declared in `package.json`** and imported by name:\n\n  ```json\n  { \"dependencies\": { \"zod\": \"^4\", \"date-fns\": \"^4\" } }\n  ```\n\n  ```ts\n  import { z } from \"zod\";\n  ```\n\n  `dependencies` are libraries either half imports; `devDependencies` are\n  what only the build reads — type packages such as `@types/react`, and\n  plugins your own `vite.config` uses. There is no install step: the push\n  installs them, and the platform keeps the lockfile with each version, so a\n  package never changes version by itself. `appato deps` shows what is\n  locked and `appato deps update [name…]` moves packages within their\n  ranges. A version published in the last three days is never picked,\n  `scripts` never run, and a package that must run an install script will\n  not work. `node_modules/` and lockfiles are never uploaded, so installing\n  locally for your editor is harmless. Keep the list short.\n  **Frameworks need no config:** put `react` and `react-dom` (or `preact`,\n  `vue`, `svelte`, `solid-js`) in `dependencies` and JSX or components\n  build. React alone ships no types: also put `@types/react` and\n  `@types/react-dom` in `devDependencies`, or every JSX tag comes back as a\n  type warning. The same goes for any package a warning says has no\n  declaration file: add the `@types/…` package it names. Tailwind ships with the platform: `@import \"tailwindcss\";` works in\n  any stylesheet with nothing to list. Add a `vite.config.ts` at the app\n  root only for plugins or aliases of your own — the platform decides the\n  root, the output and the file names. On the server, `node:` builtins\n  (`node:crypto`, `node:buffer`, …) import directly and work on a\n  best-effort basis — the Workers runtime implements many but not all of\n  them.\n\n- **Types and lint are checked on every push, as advice.** A push that\n  cannot be bundled (an import that does not resolve, a syntax error) fails,\n  and the last good version keeps serving. Type errors and lint findings\n  never block: they come back as warnings, and `APPATO_DEPLOYED` counts them\n  in `warnings=`. **Fix the warnings your change caused, and push again,\n  before you end the turn** (workflow step 9 of `appato guide`) —\n  `appato status` gives the count for the deployed version and\n  `appato show <version>` the text. A lint warning\n  \"Promises must be awaited, add await operator.\" on server code means the\n  call is not awaited and its work can be cut off when the response is sent:\n  `await` it, or hand it to `ctx.waitUntil(...)`; `void` does not silence\n  it. Only TypeScript is type-checked, so write `.ts` and `.tsx`, not `.js`. For editor types,\n  `appato types` writes `appato-env.d.ts` — local only, never uploaded;\n  the push checks with the platform's own tsconfig, so the app needs none.\n\n- **One schema, both halves.** Keep the shape of anything that crosses the\n  wire in `shared/` as one schema. Parse every request body and every\n  storage read with it on the server, and reuse it for form validation in\n  the browser. A type the server owns can be used in browser code with\n  `import type` — that is the one import allowed across the wall, because it\n  leaves nothing behind. When something that should be impossible happens,\n  throw rather than carry on: a throw shows up in `appato logs` with its\n  source line, while a bad value written to storage just sits there.\n- **Make an error reachable.** On the SERVER: let an unexpected error\n  propagate, or pass the Error OBJECT itself to `console.error(err)` — both\n  reach `appato logs` as a grouped exception with a source-mapped stack and\n  the request's id. A `console.error` of a plain string has no stack to\n  group on and only reaches `appato logs --console`. In the BROWSER: every\n  page the build produces loads the platform's browser SDK for you, so\n  uncaught errors, unhandled rejections, `console.error` and failed fetches\n  show up in `appato logs` with no setup — and those pages reload\n  themselves after a push. HTML your app's SERVER writes is not a built\n  page: give it `<script type=\"module\" src=\"/_appato/client.js\"></script>`\n  in its head to get the same.\n- If the app must receive public third-party callbacks that cannot use member\n  SSO, read the webhooks topic first (`appato guide webhooks`). Keep webhook\n  mechanics out of ordinary authenticated `fetch` routes.\n- For state, use the built-in storage + realtime APIs\n  (`appato guide data`). Do not call external databases unless the user\n  provides one.\n- The `/_appato/*` URL path is reserved by the platform — your fetch handler\n  never sees it; don't route on it (and no `public` pattern can expose it).\n- **The app's icon is served for you** — the one you set with `--emoji` /\n  `--label` at create (editable in the console). The platform answers\n  `/favicon.ico` and `/apple-touch-icon.png` automatically for every app, so a\n  browser tab and an iOS home-screen bookmark already show the right icon with\n  zero markup. Ladder PNGs live at reserved paths too: `/_appato/icon-192.png`\n  and `/_appato/icon-512.png` (also 16/32/48/180/256). If you add a PWA\n  `manifest.json`, point its `icons` at those. You don't need `<link\n  rel=\"icon\">` tags, but adding them (e.g. `<link rel=\"icon\" sizes=\"any\"\n  href=\"/favicon.ico\">`) is harmless and lets a browser pick a specific size.\n- Keep apps small and single-purpose. Prefer one screen that does the job\n  over navigation and settings pages.\n- **The URL is part of the UI.** When the app does have distinct views —\n  tabs, a selected item, a filter that changes what's on screen — put the\n  view in the URL and keep it updated as the user navigates, so back,\n  refresh, and a pasted link all land on the same view. A few lines of\n  `history.pushState` + one `popstate` listener is enough — no router\n  library. A page in `client/` should use `#/...` hash paths so deep links\n  keep resolving to that asset; use pathname routes only when the fetch\n  handler genuinely serves the shell for every view. Prefer human-readable\n  slugs over opaque ids: `/polls/lunch-spot`, not `/poll?id=8f3a2c`.\n",
  "scratch": "## Scratch work: scripts, data prep, notes and tests\n\nWork that isn't the app goes in `_dev/` at the app's root: a script that\nscrapes or cleans data, a one-off calculation, an analysis, research notes,\nreview material, tests. `appato push` saves it with every version and\n`appato clone` and `appato sync` bring it back; the platform never builds it,\nnever serves it and never sends it to the build.\n\n**Dot-folders stay on this machine and disappear with it; `_dev/` is saved\nwith every version but never built or served; anything over 25 MiB goes to\n`appato files put --scope internal`.**\n\n| Where | Saved | Built | Served | Use it for |\n| --- | --- | --- | --- | --- |\n| `_dev/` | every push | never | never | scripts in any language, notes, research, tests, small inputs and outputs |\n| a dot-folder (`_dev/.out/`, `.venv/`) | never | never | never | caches, environments, local copies of large outputs |\n| `appato files … --scope internal`, under `_dev/` keys | latest copy only | never | never | datasets, render sets, archives over 25 MiB |\n| `public/` | every push | never | always | only what the app's pages load |\n| anywhere else in the app | every push | every build | never | the app's own code |\n\nTwo things never go in `_dev/`: code the app imports (a push that imports from\n`_dev/` fails and names both files), and secrets — anyone who can build the\napp can read `_dev/`, like the rest of its code.\n\n### Before you start\n\nIf `_dev/` exists, read `_dev/README.md` before you recompute, re-scrape or\nre-research anything: earlier sessions keep their scripts and findings there.\n`appato clone` and `appato status` say when it exists. `appato show\n<version> _dev/<path>` reads an older copy of any file.\n\n### `_dev/README.md` is the index\n\nKeep it current whenever you add or change something in `_dev/`. One entry\nper script or note: what it does, how to rerun it, what it reads and writes.\n\n```markdown\n## build-stations.py\nFits harmonic constants for the local stations from NOAA hourly readings.\nRerun: `uv run _dev/build-stations.py` (about 2 minutes).\nReads: the NOAA API. Writes: `local-stations.ts`.\nLarge output: `appato files get _dev/readings.parquet -o _dev/.out/readings.parquet --scope internal`\n```\n\n`README.md` at the app root is for the app's users (the platform shows it on\nthe app's page); notes for the next agent go in `_dev/README.md`.\n\n### Generated files name their generator\n\nWhen a script produces a file the app uses, start that file with a comment\nnaming the script and the command that reruns it:\n\n```ts\n// Generated by _dev/build-stations.py — rerun: uv run _dev/build-stations.py\n```\n\nA generated file whose generator was never pushed can never be rebuilt.\n\n### Python and other languages\n\nAny language works for scratch work, and the platform never runs anything in\n`_dev/`: you run it, here. Python the APP runs (long or heavy work its server\nstarts) is a different thing and lives in `python/`: `appato guide python`.\nDeclare a scratch script's packages inside the script (PEP 723 inline\nmetadata) so `uv run` installs them with no other setup:\n\n```python\n# /// script\n# dependencies = [\"pandas>=2\", \"requests\"]\n# ///\n```\n\nKeep a virtualenv at `.venv/` (a dot-folder, never pushed); `__pycache__/` and\n`venv/` are never pushed either. Never add scratch tooling to `package.json`:\nthat file is the app's, and every push installs it.\n\n### Large outputs\n\nA pushed file may be 1.5 MB of text or 25 MiB binary, and a version's binary\nfiles 250 MiB in all. Keep anything bigger, and outputs you regenerate often,\nout of the version: the local copy in `_dev/.out/`, the stored copy in the\napp's files under a `_dev/` key.\n\n```\nappato files put _dev/.out/readings.parquet _dev/readings.parquet --scope internal\nappato files get _dev/readings.parquet -o _dev/.out/readings.parquet --scope internal\n```\n\n`internal` files are never reachable from a browser and keep only the latest\ncopy, so list each key in `_dev/README.md` with the script that regenerates it.\n\n### Tests\n\nPut tests in `_dev/tests/`; nothing on the platform runs them. Node 22.18 or\nnewer runs `.ts` directly, so a test of code that doesn't import\n`appato:server` runs locally: `node --test \"_dev/tests/**/*.test.ts\"`. Check\ncode that uses the SDK against the deployed app instead, with `appato request`\nand `appato.checks.json` (workflow step 9 of `appato guide`).\n",
  "public": "## Public apps (a marketing page, a signup form, a small public site)\n\nNothing is public until BOTH halves agree: `appato.json` lists the paths\nunder `public`, AND the app's access is Public. `appato access public` sets\nit (`appato access` alone shows it). Making an app public — or taking it back —\nneeds a workspace admin, so with anyone else's sign-in the command answers\n403: tell the user an admin has to run it or flip it in the console. Do it\nonly when the user asked for a public app. Every other path, and every app\nwithout both, stays behind the member wall exactly as before. What to know\nwhen building one:\n\n- **Patterns are per-segment.** `*` matches ONE path segment, never a `/`:\n  `/vendor/*` serves `/vendor/a.css` but NOT `/vendor/maplibre/a.css`. For a\n  directory tree use `/vendor/**`; `[\"/**\"]` opens the whole app. Verify with\n  `appato request <path> --anonymous`, which asks the wall for a visitor's\n  answer — your own signed-in browser or CLI bypasses the list, so an\n  authenticated 200 proves nothing, and a plain `curl` does not work from a\n  cloud session because the environment signs every request on the way out. A\n  401 means no pattern matches the path (or the app's access is not public).\n- **A public page's scripts and styles come with it.** The built files of a\n  public app (`/_build/…`) are served to visitors without being listed, so\n  list the pages and server routes, the `public/` files those pages use\n  (`/logo.png`, `/fonts/**`) and any script served by address\n  (`/client/table.js`) — never `/_build/`. It follows that browser code is\n  not private on a public app: anyone can read what is in `client/` and\n  `shared/`, including code for pages that are not public, so nothing secret\n  belongs there.\n- **Anonymous requests reach your code with no cookies, no identity headers\n  and no appato credential** — `getUser(request)` is `null`. If the app has\n  its own API keys for a public endpoint, its own bearer scheme works (the\n  platform passes an `Authorization` header it doesn't recognize straight\n  through); appato tokens never reach app code.\n- **Visitors get no data plane.** Storage, files, channels and the browser\n  SDK's verbs all require someone signed in (a member, or a guest within the\n  guest column below). Public data — a contact form,\n  a public leaderboard — is ordinary code in your fetch handler using the\n  server SDK, where you decide what to expose. Files need a signed-in caller\n  too; public images belong in `public/` (listed) or are imported by the\n  page.\n- **Sign-in is one call:** `appato.signIn()` in the browser (or a link to\n  `/_appato/login`) sends a visitor through the platform's sign-in and back;\n  the same page then renders personalized because `appato.user` and\n  `getUser()` are set. Never build a login form — guests sign in through the\n  same `appato.signIn()` / `/_appato/login` as members.\n- **`appato.signIn()` admits people OUTSIDE the workspace only when the app's\n  sign-in setting is `anyone`** — with the default, `members`, a coworker\n  signs in and anyone else is refused, however public the page is. `appato\n  access` prints the setting (`sign-in: members|anyone`, and `signin=` on its\n  machine line) and `appato access --signin anyone` sets it. Like making an\n  app public it takes a workspace admin, so a 403 means tell the user to run\n  it or flip it in the console — and do it only when the user asked for\n  sign-in from outside the workspace.\n- **Guests.** The people that setting admits are `guests`:\n  `getUser()` / `appato.user` carry `member: false`. Guests get `mine`\n  (read + write, their own) and `readonly` (read) and NEVER `shared` or\n  `internal` — the platform refuses, you write no check. Use\n  `requireMember(request)` on routes only coworkers may reach; branch on\n  `user.member` to render a guest view. Presence shows names to everyone in a\n  channel, so think before enabling a roster on a public app.\n- **Users tab.** Builders see everyone who has signed in (members and guests),\n  can block a guest, or remove them and their data, in the console's Users\n  tab. Nothing to build.\n- **Bounds:** anonymous traffic is rate-limited per app and request bodies\n  are capped at 5 MiB; members are never limited. Responses are cacheable —\n  set your own `Cache-Control` on public pages (the platform adds no\n  `no-store` for visitors). Link unfurlers (Slack, iMessage, …) reach a\n  public page directly, so serve your own Open Graph tags there.\n- **Custom domains:** a public app on a custom hostname (`appato domain`)\n  serves its listed paths on that domain — same policy, same `public` list,\n  nothing extra to declare — and `www.{apex}` redirects to the apex.\n",
  "data": "## Shared data & realtime\n\nEvery app has a private, zero-setup data store and realtime hub — no\nprovisioning, no credentials, nothing to install. (`appato sdk` prints this\nwhole reference — API surface, tiers, recipes, limits — whenever you need it.)\n\nStorage and SQL hold the app's state, not yours: data you prepare for your own\nanalysis lives in `_dev/` (`appato guide scratch`).\n\n**Every read and write names a scope.** There is no unscoped store — you\npick who the data belongs to on every call, and the platform enforces it\nusing the identity it already verified. You never write an auth check for\nthis, and there is no way to reach another scope by spelling a clever key.\n\n| scope | who can read | who can write | a guest | reach for it when |\n|---|---|---|---|---|\n| `shared` | every org member | every org member | — | **the default.** Team data: messages, votes, rows, settings |\n| `mine` | just that person | just that person | read + write (their own) | the key belongs to ONE human: drafts, personal settings, a private checklist |\n| `readonly` | every org member | **your server only** | read | derived or authoritative data clients must not forge: leaderboards, computed summaries, config |\n| `internal` | **your server only** | your server only | — | browsers must never see it: API keys, audit logs, working state |\n\nChoosing is one question: **whose data is this?** If it's the team's,\n`shared`. If it's one person's, `mine`. If your server computes it, ask\nwhether the browser should see it — `readonly` if yes, `internal` if no.\n\nEvery push type-checks the app and reports a scope or verb that doesn't exist\nas a warning; `appato types` gives your editor the same declarations. This\ntable and `appato sdk` are the contract — a scope or verb that isn't in them\ndoesn't exist, and calling one throws when that line runs.\n\nThree tiers — picking the right one matters:\n\n- **storage** (persisted): messages, votes, tracker rows, settings.\n- **presence** (lives while a tab is open): who's here, typing, cursors' owners.\n- **broadcast** (fire-and-forget, never stored): reactions, pings, cursor moves.\n\nNever store presence-shaped data (cursor positions, \"is typing\") in storage,\nand never expect a broadcast to be replayed — if it must survive a reload,\nit belongs in storage.\n\n**Server side** (in your fetch handler), from `appato:server`:\n\n```ts\nimport { storage, publish } from \"appato:server\";\n\nconst { shared, readonly, internal } = storage;\n\ninterface Poll { question: string; options: string[] }\nconst lunch: Poll = { question: \"Where?\", options: [\"a\", \"b\"] };\nawait shared.set(\"polls/lunch\", lunch);   // any JSON-shaped value; a Date field is a type error\nconst poll = await shared.get<Poll>(\"polls/lunch\");   // undefined if missing\n    // <T> is your claim about what you stored; the platform proves only JSON.\n    // An `unknown` value needs a type or `as JsonValue`; a helper generic\n    // over what it stores takes `value: T & JsonShape<T>`, not `value: T`.\nconst key = await shared.push(\"messages/\", { text }); // appends with a\n    // server-assigned time-sortable id → keys sort chronologically\nconst n = await shared.increment(\"votes/pizza\");      // atomic counter\nconst msgs = await shared.list(\"messages/\", { limit: 50, reverse: true });\n    // -> [{ key, value, by, at, rev }]  — `by` is the verified writer, or null\nawait shared.delete(\"polls/old\");\n\n// Contended state: compare-and-swap instead of get -> set (which silently\n// loses one writer's update when two race). rev is 1 on create, +1 per write.\nconst cur = await shared.entry(\"game\");        // { value, by, at, rev } | undefined\nawait shared.set(\"game\", next, { ifRev: cur?.rev ?? null });\n    // only-if-unchanged; ifRev: null = only-create-if-absent (a claim). A\n    // stale rev throws AppatoRevConflictError (.code \"rev_conflict\") —\n    // catch it, re-read, recompute, retry.\n\nawait readonly.set(\"stats\", computed);   // browsers read this, can't change it\nawait internal.set(\"apiKey\", secret);    // browsers never see this at all\n\nawait publish(\"refresh\", { reason: \"new data\" });      // ephemeral broadcast\n\n// One person's private keys — the same data their browser sees as\n// `storage.mine`. Only the server can reach someone ELSE's, so approver\n// views, digests and exports go here, behind your own check.\nconst drafts = await storage.forUser(user.id).list(\"drafts/\");\n```\n\n**How storage executes** — worth internalizing before designing state: your\nhandler runs in its own isolate, not inside the storage engine, and every\nstorage call is one independent atomic round trip. Between two of your\ncalls, other requests run — so `get → modify → set` is a real race; that's\nwhat `{ ifRev }` (or SQL `UPDATE … WHERE`) is for, and `increment` is\nalready atomic on its own. `sqlBatch` is the only multi-statement\ntransaction. A thrown error rolls back nothing already written. Writing a\nvalue identical to the current one still counts as a write (watchers fire).\n\nKeys are plain strings, relative to their scope; use `/`-separated prefixes\nas collections (`messages/`, `votes/`). Values are JSON (≤1MB each; ~1GB\nper app). Nothing is\nreserved — the same key in two scopes is two different values. **Never let\none value grow without bound** (a game log, a history array, an audit\ntrail): every save rewrites the whole blob, and the cap is a cliff the app\nfalls off mid-use. Append-only data is `push()` entries under a prefix —\neach entry its own value, keys already chronological — not an array inside\none value.\n\n**SQL** for structured data (reports, joins, aggregates) — the app's own\nprivate SQLite. **Server-side only**: call it in your fetch handler and\nserve the result from your own route. It is not available in the browser.\n\n```ts\nawait storage.sql(\"CREATE TABLE IF NOT EXISTS expenses (id INTEGER PRIMARY KEY, who TEXT, amount REAL)\");\nawait storage.sql(\"INSERT INTO expenses (who, amount) VALUES (?, ?)\", [user.id, 12.5]);\nconst { rows } = await storage.sql<{ who: string; total: number }>(\n  \"SELECT who, SUM(amount) AS total FROM expenses GROUP BY who\");\nawait storage.sqlBatch([{ query: \"...\", params: [] }, { query: \"...\" }]); // one transaction\n```\n\nTable names prefixed `_appato_` are reserved. Rule of thumb: **KV + `watch`\nfor anything live on screen; SQL only for what KV can't do** — aggregates,\njoins, sorting by a value, more than ~500 rows. SQL tables emit NO realtime\nchange events, so a SQL-backed screen has to re-fetch to update. Most small\napps need no SQL at all.\n\n**Browser side** — in browser code under `client/`, import the client SDK\n(it knows the signed-in user; never build login or ask who the user is):\n\n```ts\n// client/app.ts\nimport { appato } from \"appato:client\";\n\nappato.user;                            // { id, email, name, org, member } — verified;\n                                        // null for a visitor on a public path,\n                                        // member: false for a guest\nappato.signIn();                        // send a visitor through sign-in and back\n                                        // (storage/files/channel throw until signed in)\nconst { shared, mine, readonly } = appato.storage;\n    // same verbs as the server, per scope. `internal`, `sql` and `forUser`\n    // are absent here — they are server-only, so calling one is an error\n    // you see immediately rather than a request that gets rejected.\n\n// Live view: cb fires with all entries under the prefix, immediately and\n// on every change (snapshot semantics — reconnects re-sync automatically).\n// `watch` is a verb on each scope, so a subscription never mixes them.\nshared.watch(\"messages/\", (entries) => {\n  // entries: [{ key, value, by, at, rev }] sorted by key (push keys =\n  // chronological). `at` is the write time (always set). `by` is the\n  // platform-verified writer — { id, name } for a person, or NULL when\n  // the app's own server wrote the row, so always handle null. NEVER\n  // store your own \"author\" field for this: a browser can put anyone's\n  // name in a value, but it cannot forge `by`.\n  render(entries.map((e) => (e.by ? e.by.name : \"system\") + \": \" + e.value.text));\n});\n\nawait shared.push(\"messages/\", { text });   // anyone on the team can post\nawait mine.set(\"draft\", text);              // only this person, ever\nreadonly.watch(\"stats\", renderStats);       // server writes it; we display it\n\nconst room = appato.channel();          // default channel \"main\"\nroom.publish(\"reaction\", { emoji: \"🔥\" });   // not echoed to sender\nroom.on<{ emoji: string }>(\"reaction\", (data, from) => showBurst(data.emoji, from.name));\nroom.presence.set({ status: \"viewing\" });    // patch-merge; auto-leave on close\nroom.presence.on((members) => renderRoster(members)); // [{ user, data }]\n\n// Optional. After a push or rollback, open tabs reload themselves as soon\n// as the new version is confirmed live for that user (skipped, with a\n// \"reload\" pill, if they have typed something) — on every page the build\n// produces, whether or not it imports this SDK. Register a handler only to\n// own that moment yourself.\nappato.onDeploy((version) => saveDraft().then(() => location.reload()));\n```\n\nRecipes: **chat** = `shared.push` + `shared.watch` + presence · **poll /\ntracker** = `shared.increment`/`set` + `watch` · **dashboard** =\n`readonly.watch` (+ server `publish` for ticks) · **per-user drafts or\nsettings** = `mine.set` + `mine.watch` · **cursors / typing** = `channel`\nbroadcast only.\n\n`watch` is for prefixes with ≤500 entries (it delivers a full snapshot);\npaginate bigger data with `list`/SQL. **Design keys so a watched prefix stays\nunder 500** — shard by date, room, or owner (`messages/2026-07/…`,\n`room/<id>/…`) rather than one flat `messages/` that grows without bound; a\nsnapshot clipped at 500 warns in the browser console but silently shows a\npartial view. Writes from any tab, the server, or a coworker's browser all fan\nout to every watcher in that scope — you never need polling, WebSocket code,\nreconnect handling, or a version check.\n",
  "files": "## File uploads (images, PDFs, exports)\n\n`storage` holds JSON (≤1MB); **files** hold blobs — avatars, photos,\ngenerated PDFs, CSV exports. Files use the **same scopes as storage** and the\nsame rule (the platform enforces who can reach what, using the identity it\nverified), so there are no signed or unguessable URLs to manage.\n\n| scope | who can read | who can write | a guest | reach for it when |\n|---|---|---|---|---|\n| `shared` | every org member | every org member | — | team files: a shared photo wall, uploaded docs everyone edits |\n| `mine` | just that person | just that person | read + write (their own) | one human's file: their avatar, a personal upload |\n| `readonly` | every org member | **your server only** | read | files your server produces for everyone to download: a generated report |\n| `internal` | **your server only** | your server only | — | files a browser must never load directly: attachments gated by your own check |\n\nVerbs, per scope (keys are strings, relative to the scope):\n\n- `put(key, body, { contentType }?)` → `{ key, url }`. Server body is a\n  string, ArrayBuffer, Blob, or ReadableStream; browser body is a `File`/`Blob`.\n  contentType defaults to `file.type` when the blob has one, else\n  `application/octet-stream` (which downloads as an attachment).\n- `get(key)` → the **fetch `Response` itself**, hardened headers included, or\n  `undefined` if missing — so you can serve it straight back.\n- `delete(key)`, and `list(prefix, { cursor, limit }?)` →\n  `{ files: [{ key, size, contentType, by, at }], cursor? }`. `by` is the\n  verified writer `{ id, name }`, or `null` when your server wrote the file.\n- `url(key)` → an app-relative path a browser can load. It exists **only where\n  a browser could actually load the result**: server `shared`/`readonly`, and\n  browser `shared`/`mine`/`readonly`. `internal` and `forUser` have no `url()`\n  — no URL can carry server-only or cross-user authority, so the method is\n  simply absent (calling it throws). A `mine` URL is the same string for\n  everyone and resolves to **each viewer's own file**.\n\nEvery served file carries `nosniff` + a `Content-Security-Policy: sandbox`, so\neven a mis-typed HTML or SVG upload can't script your app. Limits:\n**1GB per file, 100GB per app, 10,000 files**.\n\n**Server** (`appato:server`):\n\n```ts\nimport { files } from \"appato:server\";\n\nconst { key } = await files.shared.put(\"logo.png\", bytes, { contentType: \"image/png\" });\nconst list = await files.shared.list(\"photos/\");  // { files: [{ key, size, contentType, by, at }] }\nconst doc = await files.forUser(user.id).get(\"resume.pdf\");  // one person's file (no `mine` server-side)\nreturn await files.readonly.get(\"nightly-report.pdf\", { request });  // forwards Range/If-None-Match: seeks and 304s work\n\n// Store a large artifact another service produced — the platform fetches it,\n// the bytes never pass through your worker.\nawait files.internal.pull(\"exports/run-42.parquet\", signedUrl, { headers: { authorization: \"Bearer …\" } });\n```\n\n`put` with a length-less stream is buffered in your worker and capped at\n25MB; use `pull(key, url)` (https only; the source must send content-length)\nfor anything large.\n\n**Browser** (`appato:client`, in code under `client/`):\n\n```ts\n// client/app.ts\nimport { appato } from \"appato:client\";\n\n// Upload the file the user picked; contentType defaults to file.type.\nconst file = input.files[0];\nconst { url } = await appato.files.mine.put(\"avatar\", file);\nimg.src = url;                                  // same-origin; loads with the session cookie\n\n// Show the team's shared photos without downloading them in JS.\nconst { files } = await appato.files.shared.list(\"photos/\");\ngallery.innerHTML = files.map((f) => '<img src=\"' + appato.files.shared.url(f.key) + '\">').join(\"\");\n```\n\n**Agent scratch too big for a version.** A large output of your own work — a\ndataset, a render set, an archive over the 25 MiB a pushed file may be — goes\nto `internal` under a `_dev/` key, with the local copy in `_dev/.out/` (a\ndot-folder, so push skips it):\n`appato files put _dev/.out/readings.parquet _dev/readings.parquet --scope internal`.\nThe next session restores it with `appato files get _dev/readings.parquet -o\n_dev/.out/readings.parquet --scope internal`. Files keep only the latest copy,\nso list each key in `_dev/README.md` with the script that regenerates it\n(`appato guide scratch`).\n\n**Attachments only some people may see** = `files.internal` + your own route.\nStore the blob in `internal` (no URL can reach it), then gate a serving route\nwith your own check and hand back the Response `get` returns:\n\n```ts\n// index.ts — a DM attachment, visible to its two participants only\nif (url.pathname.startsWith(\"/att/\")) {\n  const me = requireUser(request);\n  const dm = await storage.internal.get(\"att/\" + url.pathname.slice(5));\n  if (!dm || (me.id !== dm.from && me.id !== dm.to)) return new Response(\"forbidden\", { status: 403 });\n  return (await files.internal.get(dm.fileKey, { request })) ?? new Response(\"gone\", { status: 404 });\n}\n```\n\nThe broken image a 403 produces is the point: access fails **closed and\nvisibly**, and removing someone from the workspace cuts it instantly — neither\nis true of a shareable file URL.\n",
  "schedules": "## Scheduled jobs (reminders, digests, nightly reports)\n\nWhen the user wants something to happen on a schedule — \"remind the team\nevery Friday\", \"email me a nightly summary\", \"check X every hour\" — declare\nit in `appato.json` and handle it in your fetch handler. Never write your\nown timer, and never ask the user to trigger it manually.\n\n```json\n{\n  \"org\": \"acme\", \"app\": \"standup-bot\",\n  \"title\": \"Standup Bot\", \"description\": \"...\",\n  \"crons\": [\n    { \"name\": \"friday-reminder\", \"schedule\": \"0 9 * * 5\", \"tz\": \"America/Chicago\" }\n  ]\n}\n```\n\n- `name` — kebab-case; it's the handler path and the label the user sees.\n- `schedule` — standard 5-field cron (`minute hour day-of-month month\n  day-of-week`).\n- **`tz` — set this whenever the user names a wall-clock time.** It's an\n  IANA zone (`America/Chicago`, `Europe/London`). Omitting it means UTC,\n  which silently drifts an hour across daylight saving and fires at the\n  wrong local time for half the year. Use the user's own timezone; ask if\n  you don't know it. Never convert a local time to UTC yourself.\n- `path` (optional) — defaults to `/cron/<name>`.\n\nThe platform POSTs that path at each fire. Guard it with `requireCron` so\nonly real scheduled invocations run the job:\n\n```ts\nimport { requireCron, storage } from \"appato:server\";\n\nexport default {\n  async fetch(request: Request): Promise<Response> {\n    const url = new URL(request.url);\n    if (url.pathname === \"/cron/friday-reminder\") {\n      requireCron(request);          // 404s ordinary visitors\n      await storage.shared.push(\"reminders/\", { at: Date.now() });\n      // Non-2xx = a failed run. What you RETURN is kept as the run's log\n      // and shown in the console and CLI, so say what happened — \"ok\" tells\n      // nobody anything three weeks later.\n      return new Response(\"queued 4 reminders\");\n    }\n    ...\n  },\n};\n```\n\n**Test it immediately — don't wait for Friday.** After pushing, run\n`appato cron run friday-reminder`: it fires the job now and prints the\nresult, including whatever the handler returned — read that to confirm it\ndid the right thing, not just that it answered 2xx. Then `appato cron` shows\nevery schedule, its next run, and the last outcome. Do this before telling\nthe user the schedule works.\n\nBehavior worth knowing (don't rebuild any of it):\n\n- A run that returns non-2xx, errors, or takes over 5 minutes is a failure;\n  the console shows it. **Ten failed runs in a row that span at least an\n  hour auto-pause the schedule** (so a short outage never does) — fix the\n  handler, push, then `appato cron resume <name>`.\n- Runs never overlap: if one is still going when the next fire is due, that\n  fire is skipped.\n- Missed fires (platform downtime, paused app) are skipped, never\n  replayed in a burst. Resuming records one `missed` entry covering the\n  whole gap so the history explains itself — that entry is a note, not an\n  error, and doesn't count toward the auto-pause.\n- Pausing/resuming lives in the console and CLI, not the manifest — a push\n  won't un-pause something a person deliberately paused. Both need\n  app-builder access, same as pushing.\n- Schedules are part of the version, so restoring an old version restores\n  the schedules that shipped with it. `appato sync` and `appato clone`\n  refresh `appato.json`'s `crons` from the latest version for you — don't\n  hand-edit them to match the server, and don't remove entries you didn't\n  mean to delete. An edited `crons` is an unpushed change like an edited\n  file: `appato status` lists it as `appato.json#crons`.\n- The handler can tell a real fire from a test: `getCron(request).trigger`\n  is `\"schedule\"` or `\"manual\"`.\n- An app may have at most 10 schedules, firing at most once a minute; a push\n  that exceeds either fails with the limit in the error.\n\n## Deferred tasks (work that outlives a request, or runs at an exact time)\n\nA request or webhook handler's `ctx.waitUntil` ends with that invocation\n(~30 s). And an app can't call itself: fetching its own hostname fails, and\n`ctx.exports` runs inside the caller's lifetime. When work must continue\npast that — \"reply after the model finishes\", \"keep polling for a minute\" —\nor must happen at one exact moment — \"book the court the instant the slot\nopens\" — use `defer`:\n\n```ts\nimport { defer, handleWebhook, requireTask } from \"appato:server\";\n\nhandleWebhook(\"whatsapp\", async (request) => {\n  const msg = (await request.json()) as { chat: string };\n  await defer(\"/tasks/reply\", { chat: msg.chat });            // runs now, fresh\n  await defer(\"/tasks/book\", { court: 3 }, { at: slotOpens }); // Date or ms\n  return new Response(\"ok\");\n});\n\nexport default {\n  async fetch(request: Request): Promise<Response> {\n    const url = new URL(request.url);\n    if (url.pathname === \"/tasks/book\") {\n      const task = requireTask(request);   // 404s ordinary visitors\n      const { court } = (await request.json()) as { court: number };\n      // ... book it; task.scheduledAt is when it was due ...\n      return new Response(`booked court ${court}`); // kept in the logs\n    }\n    ...\n  },\n};\n```\n\n- `defer(path, body?, { delayMs } | { at })` returns the task id. The\n  platform POSTs `body` (JSON) to `path` as a **new invocation with its own\n  5-minute deadline**, to the millisecond (an `at` already past runs now).\n  For longer work, have the task `defer` its own next step.\n- With no delay the task starts **right away** — possibly before `defer`\n  returns — so put what it needs in the body, or store it first.\n- An app runs at most **4 of its tasks at once**; the rest start as slots\n  free, earliest first. A schedule never waits behind a task.\n- **At most once, unless you ask for retries.** By default a non-2xx, an\n  error, or a timeout is logged (`appato logs`, the console's Logs tab under\n  Schedules) and never retried — and since \"at most once\" includes \"maybe\n  not at all\", record what matters in storage first.\n- Add `{ retries: n }` (up to 5) when a failed run should be tried again:\n  30s later, then doubling (1m, 2m, 4m, 8m). Every attempt is the same task\n  — same id, `getTask(request).attempt` says which one (1, 2, …) — so\n  **write the handler to be safe to run twice**, keyed on that id. A 2xx\n  stops the retries.\n- `cancelTask(id)` takes a task back before it runs; it returns whether the\n  task was still waiting (false = it had already started, finished, or never\n  existed). A running one can't be stopped.\n- `appato cron` lists what is queued — path, when, and the id — and\n  `appato cron cancel <id>` cancels one from the command line.\n- Up to 365 days ahead, 64 KiB of body (store big data, pass a key), 1000\n  queued per app. A task that came due while the app was paused, or while it\n  was on hold for budget, is dropped when the app comes back — never run\n  late. A budget hold pauses the schedules too, and they resume from now.\n- No crons faster than a minute — for one exact moment, `defer` with `at`.\n",
  "python": "## Python & GPUs: models, video, data work\n\nA `.py` file in the app's `python/` folder is a function the app's own server\nstarts by name. The push installs its packages, each call runs alone in its\nown container with the same storage, files and realtime the server has, and\nthe app is charged what that container cost.\n\nUse it for a library JavaScript does not have (pandas, ffmpeg, a model), for\nwork longer than a request or a task may run (a function can run for hours),\nor for more memory than the server has. Otherwise write TypeScript: a function\ntakes seconds to start, and every second its container exists is charged.\n\n**What exists today.** Functions run on CPU, as jobs: the server starts one\nand is told when it is done. A `gpu` setting is refused at push (\"GPU\nfunctions are not available yet\"), and no call waits for a result inside a\nrequest. Python is being opened one workspace at a time: when a push answers\n`Python functions are not available yet`, this workspace does not have it and\npushing again changes nothing. Tell the user (they can ask\nhello@appato.com), and keep `python/` out of the app until then, because a\nversion with a function in it cannot deploy there.\n\n### The folder and the function\n\n```\nmy-app/\n  appato.json          an optional \"python\" block: version, system packages, sizes\n  index.ts             the server: python.start(\"report\", …)\n  shared/labels.json   data both languages read\n  python/\n    requirements.txt   optional: pip packages, installed by the push\n    report.py          a function named \"report\"\n    lib/tables.py      a helper (import lib.tables), never a function\n    _common.py         a helper (leading underscore), never a function\n```\n\nA function is a `.py` file directly under `python/` that defines `run`. Its\nname is the file's: a lowercase letter, then lowercase letters, digits and\nunderscores. No decorator and no entry in `appato.json` is needed. Everything\nelse under `python/` is importable from it. A file named for a standard\nlibrary module (`python/json.py`) or for `appato` is refused at push.\n\n```python\n# python/report.py\nfrom typing import TypedDict\nfrom appato import call, files, storage\n\nclass ReportIn(TypedDict):\n    month: str\n\nclass ReportOut(TypedDict):\n    rows: int\n    file: str\n\ndef load():                      # optional: once per container, before run\n    import pandas\n    return pandas\n\ndef run(input: ReportIn, pandas) -> ReportOut:   # run(input) when there is no load()\n    rows = storage.sql(\"SELECT day, total FROM sales WHERE month = ?\", input[\"month\"])\n    path = f\"/tmp/{call()['id']}.csv\"\n    pandas.DataFrame(rows).to_csv(path, index=False)\n    key = f\"reports/{input['month']}.csv\"\n    files.shared.put(key, path, content_type=\"text/csv\")   # a str is a path on disk\n    print(\"wrote\", len(rows), \"rows\")                      # lands in appato logs\n    return {\"rows\": len(rows), \"file\": key}                # JSON, at most 1 MiB\n```\n\n- `input` is the JSON the server passed (`None` when it passed nothing) and\n  the return value must be JSON, each at most 1 MiB. Put anything bigger in\n  `files` and return its key.\n- Every call gets a fresh container: nothing in memory or in `/tmp` passes\n  from one call to the next, and there is no persistent disk. What must\n  outlive the call goes to `files` or `storage`.\n- **Nothing heavy at import.** The push imports every function file (2 GiB,\n  two minutes, no access to the app's data), and an import that fails or runs\n  out of either fails the push. Load models, open connections and read keys in\n  `load()`.\n- Keep secrets in `storage.internal` and read them in `load()` or `run()`,\n  never at import and never in a file.\n- Constants both languages need live as a JSON (or CSV, text) file in\n  `shared/`: TypeScript imports it, Python reads it at `/app/shared/…`. Code\n  does not cross; `shared/*.ts` stays TypeScript's.\n\n**Packages.** `python/requirements.txt` takes ordinary requirement lines with\nversions (`pandas==2.2.*`, extras and markers too). Three more forms work: a\nwheel by URL with its hash (`name @ https://….whl#sha256=…`), a git\nrequirement pinned to a full commit (`name @ git+https://host/path@<40 hex>`),\nand `--extra-index-url` for `download.pytorch.org` or for one private index of\nthe app's own, whose credential is the `storage.internal` value\n`python.indexAuth` (`{ \"username\": \"…\", \"password\": \"…\" }`), never part of the\nURL. Anything else (`-e`, `-r`, `--index-url`, a password in a URL) is\nrefused, and the error names the line. A package with no prebuilt wheel, or a\ngit line, has to be compiled, which needs a card on the workspace. The first\npush after this file changes installs for minutes: `appato push` follows it,\nprinting `Building Python dependencies…`. Later pushes reuse the result.\nNever list `appato`: the platform supplies it inside the container, and it is\nnot on PyPI.\n\n### Settings in `appato.json`\n\n```json\n{\n  \"org\": \"acme\", \"app\": \"reports\",\n  \"python\": {\n    \"version\": \"3.12\",\n    \"apt\": [\"ffmpeg\"],\n    \"functions\": {\n      \"report\": { \"cpu\": 2, \"memory\": 4, \"timeout\": \"20m\", \"maxConcurrent\": 2 }\n    }\n  }\n}\n```\n\nThe block is optional, and so is every key in it. `version` is `3.11`, `3.12`\n(the default) or `3.13`; `apt` is Debian package names; `functions` lists only\nthe functions that differ from the defaults.\n\n| Setting | Default | Range | Meaning |\n| --- | --- | --- | --- |\n| `cpu` | `1` | 0.25 to 16 | cores the container gets, and is charged for |\n| `memory` | `2` | 0.5 to 64 | GiB; past it the container is killed (`out_of_memory`) |\n| `timeout` | `\"5m\"` | `\"1s\"` to `\"23h\"` | one run's wall clock; past it the container is killed (`timeout`) |\n| `maxConcurrent` | `1` | 1 to 8 | containers of this function at once; further jobs wait in line |\n\n`gpu` and `keepWarm` are refused at push for now. A duration is a number of\nseconds or `\"<n>s\"`, `\"<n>m\"`, `\"<n>h\"`. The settings travel with the version\nlike `crons`: a rollback restores them, and `appato sync` and `clone` bring\nthe block back. An edited block is an unpushed change.\n\n### Calling it from the server\n\n```ts\nimport { publish, python, requireTask, requireUser, storage } from \"appato:server\";\n\nexport default {\n  async fetch(request: Request): Promise<Response> {\n    const url = new URL(request.url);\n    if (request.method === \"POST\" && url.pathname === \"/api/reports\") {\n      requireUser(request);\n      const { month } = (await request.json()) as { month: string };\n      const id = await python.start(\"report\", { month }, { onDone: \"/tasks/report-done\" });\n      return Response.json({ id }, { status: 202 });\n    }\n    if (url.pathname === \"/tasks/report-done\") {\n      requireTask(request);                 // 404s ordinary visitors\n      const done = (await request.json()) as { id: string };\n      const job = await python.job<{ rows: number; file: string }>(done.id);\n      if (job?.output) await publish(\"report-ready\", job.output);   // there when status is \"ok\"\n      else await storage.shared.set(\"reports/last-error\", job?.error?.message ?? \"unknown\");\n      return new Response(`report ${done.id}: ${job?.status}`);   // kept in the logs\n    }\n    return new Response(\"not found\", { status: 404 });\n  },\n};\n```\n\n- `python.start(name, input?, { onDone?, retries? })` queues a job and returns\n  its id at once. The job waits for a container, runs, and its record is kept\n  7 days (or until 500 newer jobs have finished).\n- `python.job(id)` returns `{ id, name, status, attempt, output?, error?,\n  seconds?, createdAt, startedAt?, finishedAt? }`, or `undefined` for an id it\n  does not know. `status` is `queued`, `running`, `ok`, `failed` or\n  `cancelled`; `output` is there when `ok`, and `error` (`{ code, message,\n  traceback?, actionUrl? }`) when `failed` or `cancelled`.\n- `python.cancel(id)` stops a queued or running job (a running one is killed)\n  and returns false when it had already finished.\n- Server only: there is no `python` in `appato:client`, and Python itself has\n  no `python.*`, `defer` or `email`. A function returns a result and the\n  server acts on it.\n\n**`onDone`** is a path in the app. When the job ends, whether `ok`, `failed`\nor `cancelled`, the platform POSTs `{ id, name, status }` to it as a deferred\ntask: guard it with `requireTask` and read the result with `python.job(id)`.\nIt is delivered at least once, so key what the handler does on `id`. A\ndelivery that does not answer 2xx is tried 5 more times (30 s later, then\ndoubling) and then logged; the result stays readable. Without `onDone`, read\n`python.job(id)` from a route the page polls.\n\n**`retries`** (0 to 5, default 0) runs the job again after a failed run: an\nexception, a timeout, a container that died. Each retry waits longer (30 s,\nthen doubling) and is the same job with `attempt` one higher, so a function\nthat may be retried must be safe to run twice: key what it writes by\n`call()[\"id\"]`, which is the job's id on every attempt. A job that was refused\n(no such function, no room under the spending limit) or cancelled is never\nretried. Without `retries` a job runs at most once.\n\n**What goes wrong, and where it shows.** `python.start` throws\n`AppatoPythonError` (read `.code`) only for what is known before the job\nexists: `not_found` (no such function in the deployed version),\n`invalid_input`, `queue_full`, `over_budget`, `unavailable`. Everything later\nis the job's `error.code`: `python_error` (with Python's `traceback`),\n`timeout`, `out_of_memory`, `interrupted` (the container went away mid-run),\n`invalid_input` (what `run` returned is not JSON, or is over 1 MiB),\n`cancelled`, `ceiling_reached`, `subscription_required`, `unavailable`.\n**Money is checked when the job reaches a container, not at `start`**, so a\njob can fail `ceiling_reached` minutes after `start` returned: the `onDone`\nhandler is where the app learns it, and `error.actionUrl` is where a person\nfixes it.\n\n### Call types\n\nAnnotate `run` and the caller is typed from it. The input annotation and the\nreturn annotation may use `str`, `int`, `float`, `bool`, `None`, `list[T]`,\n`dict[str, T]`, `Literal`, unions (`T | None`) and `TypedDict` (with\n`NotRequired`). On the push, `python.start(\"report\", { mouth: \"2026-11\" })`\nthen comes back as a type warning, and so does a function name the app does\nnot have (the warning lists the ones it has). At run time, input that does\nnot match is refused as `invalid_input` before anything starts, naming the\npath: `python.start: \"report\" input.month must be a string, not a number`.\nExtra keys pass. A job's output is typed by its reader:\n`python.job<PythonFunctions[\"report\"][\"output\"]>(id)`.\n\nNothing is required: without annotations only the name is checked. An\nannotation the platform cannot read (a class of your own, a `dataclass`)\nleaves that side untyped and says so in one push warning. `appato types` does\nnot write the Python declaration yet, so a local editor sees the calls\nuntyped: the push is the check.\n\n### The `appato` module, inside Python\n\n```python\nfrom appato import storage, files, publish, call, AppatoError\n\nstorage.shared | storage.readonly | storage.internal | storage.for_user(user_id)\n    .get(key)  .entry(key)  .set(key, value, if_rev=None)  .delete(key, if_rev=None)\n    .list(prefix=\"\", limit=None, reverse=False, after=None)\n    .push(prefix, value)  .increment(key, by=1)\nstorage.sql(query, *params) -> rows          storage.sql_batch(statements)\n\nfiles.shared | files.readonly | files.internal | files.for_user(user_id)\n    .get(key) -> bytes | None      .download(key, path) -> bool\n    .put(key, data, content_type=None)       # bytes, or a path streamed from disk\n    .delete(key)                   .list(prefix=\"\", limit=None, cursor=None)\n\npublish(event, data, channel=\"main\")         # realtime, to the app's open pages\ncall() -> {\"id\", \"name\", \"attempt\", \"deadline\"}\n```\n\nIt is the server SDK in snake_case: the same data, the same scopes, the same\nlimits, so what one language writes the other reads. A failed call raises\n`AppatoError` with a `.code` (`rev_conflict`, `not_found`, `too_large`,\n`busy`, `unavailable`). The module exists only inside a container, so\n`from appato import …` fails anywhere else. Keep the logic in `python/lib/`\nas plain functions over plain values, test those locally (`_dev/tests/`), and\nlet `run()` be the thin part that reads and writes.\n\nPass ids in a job's input, not personal data: a job's input and output are\nkept with its record for up to 7 days, and deleting a person's data does not\nreach them. A person's data belongs in `storage.for_user(id)` and\n`files.for_user(id)`.\n\n### Test it for real, then right-size it\n\n```\nappato push -m \"add the report function\"\nappato python run report --data '{\"month\":\"2026-11\"}'\nappato logs --source python\nappato python\n```\n\n- `appato python run <name> [--data <json>|-]` starts a job on the deployed\n  version, with real storage and a real charge, and follows it for up to\n  `--wait` seconds (300 unless told), printing the output or the error and\n  traceback. Exit code 2 means the job ended `failed` or `cancelled`.\n  `--async` returns the job id at once. Do this after every push that\n  changes a function, before telling the user it works.\n- `appato python job <id>` prints one job: input, output or error, time, and\n  what its container used. `appato python jobs [--fn <name>] [--status <s>]`\n  lists recent ones, and `appato python cancel <id>` stops one.\n- `appato logs --source python` shows what the functions printed, with one\n  closing line per call (function, job id, status, duration).\n  `appato logs --rid <job id>` is one job's lines.\n- `appato python` prints every function with its settings, what is running\n  and waiting, seven days of calls, this period's spend, and what recent\n  containers really used beside what `appato.json` declares, for example\n  `memory 0.4 of 2 GiB · cpu 0.9 of 1`. The figures arrive a few minutes\n  after a job ends (`usage pending` until then). **Shrink a function that\n  uses half of its size**: the declared size is what is charged.\n  `--packages` adds the installed package list.\n- There is no local runner and no test mode. The push already imported every\n  function, so a missing package or a syntax error fails the push with its\n  file and line.\n\n### What it costs\n\nPython is charged at cost: what the function's containers cost for as long as\nthey exist, at their declared size whatever they used, start-up included;\nthe time a push spends installing and checking packages; and outbound\ntraffic. That is about $0.16 per core-hour, $0.03 per GiB-hour of memory and\n$0.04 per GiB sent, so a 2-core, 4 GiB function costs about $0.44 for an hour\nof running. It counts toward the app's usage like everything else: the app's\nincluded $1 first, then the workspace's spending limit.\n\nBefore a container starts, the most it could cost (its size for its whole\n`timeout` plus ten minutes of start-up) must fit in what the workspace has\nleft. When it does not, the job fails `ceiling_reached`, or\n`subscription_required` on a workspace with no card. A long `timeout` on a\nbig function can therefore never start on a small budget: the push warns when\none run could not fit, and `appato python --json` carries what each function\nreserves (`reserveUsd`).\n\n### Limits and rules that bite\n\n- 20 functions per app; 8 containers of an app at once; 1,000 jobs waiting\n  and 600 `python.start` calls an hour per app (past either, `start` throws\n  `queue_full`); a job still waiting after 24 hours fails `unavailable`.\n- 1 MiB of input and of output per job. Per call, 2,000 printed lines of at\n  most 8 KiB are kept, and at most 500 lines a minute for the whole app; the\n  rest are counted on the call's closing line, not kept.\n- A deploy does not stop a running job: it finishes on the code it started\n  on, and jobs still waiting run the new version. If the new version no\n  longer has the function, they fail `not_found`.\n- Pausing the app cancels its jobs. An app on hold for budget starts no\n  container; its waiting jobs start when the hold lifts.\n- A public route that calls `python.start` lets anyone on the internet start\n  a container on the workspace's money. Bound it in the route (a count per\n  visitor or per hour in `storage`) before making the path public.\n",
  "domains": "## Custom domains (a real address for the app)\n\nWhen the user asks for a real address — \"can this live at lunch.acme.com\",\n\"give it a proper domain\", \"I want a link I can put on a poster\" — the app\ncan serve from a hostname the workspace owns instead of the\n`{app}-{org}.appato.app` one.\n\nDomains belong to the **workspace**; an app takes exactly ONE hostname under\nthem — the apex (`acme.com`) or one label beneath it (`lunch.acme.com`),\nnever a path, never two. `www.{apex}` is not attachable: it always redirects\nto the apex. **Check `appato domain` first.** If the workspace already owns the domain,\n`appato domain buy lunch.acme.com` costs nothing and returns in one round\ntrip; there is no money, no approval, and nothing to wait for.\n\n**Finding a name — brainstorm, then ask ONCE.** You are better at inventing\nnames than the registrar's suggestion endpoint, and the platform checks up to\n50 names per command in batches, so the loop is yours:\n\n1. **Context first.** The app's name, what it does in one line, the company\n   name, and what `appato domain` already lists. A subdomain of a domain the\n   workspace owns is free and instant — propose `{app}.{owned-domain}` and\n   stop there unless the user asks for a new apex.\n2. **Generate 30–50 candidates on purpose, not by free association:**\n   two-word compounds (`lunchboard`), verb+noun (`pickalunch`), company+app\n   (`acmelunch`), and short invented words. Twelve characters or fewer, no\n   hyphens or digits, pronounceable, nothing near a well-known trademark.\n   Lead with `.com`; `.app`, `.dev`, `.page` and `.fyi` are the fallbacks.\n3. **Check them ALL in one call**, dotted:\n\n```\nappato domain search lunchboard.com pickalunch.com acmelunch.com lunchboard.app\n```\n\n4. **Show 3–5 available ones, best first, with the price, and let the user\n   pick.** If none is good enough, one more round with different patterns —\n   at most two or three rounds in total. Never search in a loop, never one\n   word at a time, never per keystroke: every check is a live registry query.\n\nEvery domain is $15/year, registration and renewal, whatever the TLD, so the\nchoice is about memorability alone; the search still prints the price so you\nnever have to know that. A bare keyword (`appato domain search lunch`) asks\nthe registrar for suggestions instead — cached, unimaginative, fine as a\nfirst pass, never a substitute for step 2.\n\n**The human names it and the human approves the money.** Never buy a domain\nthe user didn't name. Prefer a subdomain of a domain they already own;\ntake the apex only when they ask for it.\n\n```\nappato domain buy lunch.acme.com          # one hostname per app; detach before re-pointing\n```\n\nOn a name nobody owns, `buy` quotes the first year and the renewal, prints\na checkout link, and waits. Show the user that link and say it needs a\nworkspace admin to approve it — if that isn't the person you're talking to,\nthey can share it. Approval happens in the browser (registrant details the\nfirst time, then the disclosures: **non-refundable**, a **60-day transfer\nlock** after registration, and a **yearly renewal**). While it waits, `buy`\nprints each step it observes; it stops when the platform says the hostname\nis `active`, or reports `domain_order_failed` / `domain_order_expired`.\n`--no-wait` returns immediately — `appato domain` shows the state later, and\nre-running `buy` resumes the same order rather than ordering twice.\n\nOnce a hostname is `active`, **that IS the app's address**: use it in every\nlink, message, and summary from then on (`appato domain` lists it). In app\ncode, build absolute links from `new URL(request.url).origin` — every\ninvocation (a browser request, a scheduled run, a webhook delivery) carries\nthe app's public address there, so a link is right before and after a domain\nis attached.\n\n`appato domain detach <hostname>` stops serving it — the registration itself\nis untouched and stays the workspace's.\n\nNever print or store a domain's transfer auth code; releases and registrant\nedits are console-only, by a human. `appato domain transfer-out <domain>`\nrecords the request; an appato operator sends the authorization code to the\nregistrant's email — the agent never sees a code and never asks for one.\n",
  "email": "## Email (the app sends and receives its own mail)\n\nWhen the feature calls for email — \"email whoever's turn it is\", a nightly\ndigest, \"let people mail expenses in\" — the app has its own mail capability.\n**Enabling it is your job, not a setting you wait on**: email that\n`appato email status` reports as disabled hasn't been switched on yet; nobody\ndecided against it. From the app checkout:\n\n```\nappato email enable outbound     # or: inbound | both\nappato email status\n```\n\nThe app's stable address is `<local>@<app>-<org>.appato.app`. Sending, from\nthe server (often inside a cron handler — that pairing is how \"notify the\nperson we're waiting on\" features work):\n\n```ts\nimport { email } from \"appato:server\";\nawait email.send({\n  from: { local: \"game\", name: \"Standup Bot\" },\n  to: [player.email],\n  subject: \"Your turn\",\n  text: \"It's your move in \" + gameName + \".\",\n  category: \"notification\",        // or \"transactional\"\n});\n```\n\nReceiving: `handleEmail(\"support\", async (message) => { … })` at module\nscope gets `support+anything@…` as alias `\"support\"`; attachments load\nlazily via `message.attachments[n].get()`. The platform enforces recipient\npolicy (workspace users / claimed domain), preferences, suppressions, and\nquotas before anything leaves — you never build unsubscribe or rate\nlimiting. Message content expires after ~30 days; `appato email logs` shows\nmetadata, `appato email get <id> --body` the content. Full reference:\n`appato sdk`, EMAIL section.\n\nMail that fails for good — the provider refused it, it bounced permanently,\nor an inbound delivery ran out of attempts — shows up in `appato logs` as an\n`email` row carrying the message id and the reason. That is the signal; use\n`appato email logs` and `appato email get <id>` for the detail. A row there\nmeans the app's own mail broke, not that the platform did.\n",
  "inspect": "## App data (inspecting and fixing what the app stored)\n\n`appato data` is the operator view over the app's own storage — the same KV\nand SQL the app uses, seen from outside the scope rules. Reach for it when\nyou need to see what the app actually stored, fix a bad value, run a small\none-off migration, or debug \"why is the UI showing X\" — look at the data\nFIRST, before adding debug endpoints or guessing. Every edit made this way\n(and every read of someone else's personal data) is attributed to the\nsigned-in user and logged to the app's Logs, so coworkers can see who\nchanged what — edit deliberately.\n\n- `appato data` — overview: SQL tables with row counts, key counts per\n  scope, people with personal data, storage size, live sessions.\n- `appato data ls [prefix] [--scope ...] [--user <id|email>]` — list keys.\n- `appato data get|rm <key> [--scope ...] [--user ...]` — read / delete one\n  value. `get --json` prints the value and nothing else, so piping into\n  `JSON.parse`/`jq` works without stripping the machine line.\n- `data`, `files`, and `logs` all take `--app <org>/<slug>` to name the app\n  when run outside a checkout — scripts don't need to `cd` in.\n- `appato data set <key> <value|-> [--scope ...] [--user ...]` — write one\n  value: parsed as JSON if it parses, kept as a plain string otherwise\n  (`set greeting hello` and `set config '{\"x\":1}'` both do the obvious\n  thing); `-` reads the value from stdin.\n- `appato data sql \"<statement>\" [--write] [--json]` — one SQL statement\n  against the app's private SQLite. **Read-only by default**: a statement\n  that would write (or change the schema) is refused with an error — re-run\n  with `--write` to apply. `_appato_` tables are reserved (the platform's\n  own; use the kv verbs for KV). Results cap at 500 rows\n  (`truncated=true`). **One statement per call** — never join statements\n  with semicolons. With no statement it reads one statement from stdin, or\n  opens an interactive REPL on a TTY (`.help` lists its dot-commands) — the\n  REPL is for humans; as an agent, pass the statement as the argument.\n\n`--scope` (default `shared`) names the same scopes as the storage table\n(`appato guide data`): `shared` (team data) · `readonly` (server-computed, member-visible) ·\n`internal` (server-only) · `mine` (one person's own data). `--user\n<id|email>` says whose `mine` data — required with `--scope mine`, invalid\nwith any other scope; an email resolves against the people who actually\nhave data (the error lists them if it doesn't match).\n\nMachine lines:\n\n- `APPATO_DATA app=<org>/<slug> tables=<n> kv_shared=<n> kv_readonly=<n>\n  kv_internal=<n> people=<n> size_bytes=<n> sessions=<n>` followed by one\n  `APPATO_TABLE name=<json-string> rows=<n> cols=<json-string>`\n  per SQL table — printed by bare `appato data`.\n- `APPATO_KEYS app=<org>/<slug> scope=<scope> user=<id|none>\n  prefix=<json-string> count=<n> truncated=<true|false>` followed by one\n  `APPATO_KEY key=<json-string> by=<json-string|null> at=<ms-epoch>` per\n  key — printed by `ls`. `by=null` means the app's own server wrote it.\n  `truncated=true` means more keys exist — narrow with a prefix.\n- `APPATO_KV app=<org>/<slug> scope=<scope> key=<json-string>\n  found=<true|false> by=<json-string|null> at=<ms-epoch>` — printed by\n  `get`; the pretty-printed JSON value is everything above the line.\n  `found=false` (no `by`/`at`) exits 1.\n- `APPATO_KV_SET app=<org>/<slug> scope=<scope> key=<json-string>` — the\n  write landed.\n- `APPATO_KV_DELETED app=<org>/<slug> scope=<scope> key=<json-string>\n  existed=<true|false>` — delete is idempotent; `existed` says whether\n  anything was there.\n- `APPATO_SQL app=<org>/<slug> rows=<returned> rows_read=<n>\n  rows_written=<n> truncated=<true|false> write=<true|false>` — printed\n  after every non-REPL `appato data sql` statement (with `--json` too, after\n  the result JSON). A refused statement (e.g. a write without `--write`)\n  prints the server's error and exits 1 instead.\n\n## App files (inspecting an app's uploads)\n\n`appato files` is the file twin of `appato data` — the operator view over the\napp's uploaded blobs (images, PDFs, exports), the same R2-backed file plane\nthe app's SDK uses, seen from outside the scope rules. Reach for it to see\nwhat the app actually stored, download a file to check it, replace a bad\nupload, or clear one out. Like the data tool, reads and writes need\napp-builder access, and every upload, delete, and read of someone else's personal (`mine`)\nfiles is attributed to the signed-in user and logged to the app's Logs.\n\n- `appato files` — overview: file count + bytes per scope, people with\n  personal files, quota used.\n- `appato files ls [prefix] [--scope ...] [--user <id|email>]` — list files.\n- `appato files get <key> [-o <path>] [--scope ...] [--user ...]` — download\n  one file to `<path>` (or to stdout when piped; a bare TTY without `-o` is\n  refused — binary would garble the terminal).\n- `appato files put <path> [<key>] [--scope ...] [--user ...] [--type <mime>]`\n  — upload a local file. Key defaults to the file's basename; content type is\n  inferred from the extension unless `--type` says otherwise.\n- `appato files rm <key> [--scope ...] [--user ...]` — delete one file.\n\n`--scope` and `--user` mean exactly what they do for `appato data` (default\n`shared`; `mine` needs `--user`, invalid elsewhere; an email resolves against\nthe people who actually have files).\n\nMachine lines:\n\n- `APPATO_FILES app=<org>/<slug> shared=<n> readonly=<n> internal=<n>\n  people=<n> total=<n> bytes=<n>` — printed by bare `appato files`.\n- `APPATO_FILE_LIST app=<org>/<slug> scope=<scope> user=<id|none>\n  prefix=<json-string> count=<n> truncated=<true|false>` followed by one\n  `APPATO_FILE key=<json-string> size=<n> type=<json-string> by=<json-string|null>\n  at=<ms-epoch>` per file — printed by `ls`. `by=null` means the app's own\n  server wrote it. `truncated=true` means more files exist — narrow with a\n  prefix.\n- `APPATO_FILE app=<org>/<slug> scope=<scope> key=<json-string> found=false`\n  — printed by `get` on a miss (exits 1).\n- `APPATO_FILE_SAVED app=<org>/<slug> scope=<scope> key=<json-string>\n  size=<n> type=<json-string> to=<json-string|stdout>` — printed by `get` on\n  success; `to` is the output path, or `stdout` when piped. With `-o` this\n  line is on stdout; when the bytes stream to stdout it's on **stderr**\n  instead, so the piped file bytes stay clean.\n- `APPATO_FILE_PUT app=<org>/<slug> scope=<scope> key=<json-string> size=<n>\n  type=<json-string>` — the upload landed.\n- `APPATO_FILE_DELETED app=<org>/<slug> scope=<scope> key=<json-string>\n  existed=<true|false>` — delete is idempotent; `existed` says whether\n  anything was there.\n",
  "webhooks": "# Appato webhooks\n\nRead this together with the appato guide. The normal appato workflow owns\ncheckout, editing, pushing, and logs. This page covers the public webhook\ncapability and its code handler.\n\n## Request the webhook first\n\nEvery webhook must be provisioned by a builder before it can receive traffic.\nFrom inside the app checkout, choose a descriptive lowercase `snake_case`\nlabel and run:\n\n```sh\nappato webhook create slack_message\n```\n\nThe command is idempotent. It returns the same URL if the label already\nexists and ends with:\n\n```text\nAPPATO_WEBHOOK app=<org>/<app> label=\"slack_message\" url=\"https://<app>-<org>.hooks.appato.app/<opaque-id>\" created_at=<ms> created=<true|false>\n```\n\nUse the returned URL exactly when configuring the provider. Never construct,\nguess, or derive it. The 43-character path is a cryptographically random\ncapability and should be handled like a secret: do not put it in app source,\nscreenshots, issue text, logs, or chat unless the user explicitly needs it.\nThe platform deliberately does not put that id in the app's request or durable\nlogs.\n\nUseful operations:\n\n```sh\nappato webhook                 # list labels and URLs\nappato webhook --json          # structured list\nappato webhook delete <label>  # revoke immediately\n```\n\nAt most 64 webhooks may be provisioned per app. Labels begin with a letter,\ncontain only lowercase letters, digits, and underscores, and are at most 48\ncharacters. Prefer one label per provider/integration or independent failure\ndomain, such as `github_push`, `slack_events`, or `stripe_accounting`.\n\nDeleting a label invalidates its URL immediately. Recreating that label mints\na different URL, which is the rotation procedure; update the provider with\nthe new URL. Provisioned webhooks survive code pushes and rollbacks, and are\ndeleted with the app.\n\n## Register the label in code\n\nRegister the matching label at module scope in `index.ts`:\n\n```ts\nimport { handleWebhook } from \"appato:server\";\n\nhandleWebhook(\"slack_message\", async (request, env, ctx) => {\n  const rawBody = await request.arrayBuffer();\n  // Verify the sender against these exact bytes before parsing or acting.\n  // Then parse/process and return exactly what the provider expects.\n  return new Response(\"accepted\", { status: 202 });\n});\n```\n\n`handleWebhook(label, handler)` creates no URL. The CLI provisioning step\ncreates the public capability; the label is the stable join between platform\nstate and deployed code. A provisioned label with no registered handler\nreturns `404`. A code handler whose label has not been provisioned is\nunreachable.\n\nThe handler accepts every HTTP method at its one URL. Providers may send GET,\nPOST, PUT, PATCH, DELETE, HEAD, or OPTIONS; branch on `request.method` when a\nprotocol needs different behavior. Query parameters, headers, and body are\npreserved. The request pathname presented to the handler is `/`; there are no\npublic subpaths or route parameters. Use separate labeled webhooks or query/\nbody values when a provider needs distinct event routing.\n\nRegistration freezes on the first dispatch. Register only at module scope,\nnever inside `fetch` or another handler. Duplicate or invalid labels fail\ndeployment/runtime initialization.\n\n## Handle raw HTTP\n\nThe handler receives `(request, env, ctx)` and must return a `Response`:\n\n- Read the body only once. If verification and parsing both need it, buffer\n  once with `arrayBuffer()` and derive both from those exact bytes.\n- Return the exact status, body, content type, and redirect headers the\n  provider requires, including verification challenges.\n- Use `ctx.waitUntil(...)` only for safe follow-up work after a prompt\n  acknowledgement when synchronous results are not required.\n- Make side effects idempotent; webhook senders commonly retry deliveries.\n\nAppato preserves the response except that it removes `Set-Cookie` and\ninternal `x-appato-*` headers, forces `Cache-Control: no-store`, and rejects\nWebSocket upgrades and `101` responses.\n\n## Authenticate the sender\n\nThe opaque URL reduces discovery and accidental cross-routing, but it is not\na substitute for provider authentication. The gateway performs no member SSO\nor provider-specific verification, and `getUser(request)` has no signed-in\nuser on webhook ingress.\n\nImplement the provider protocol in the handler before parsing or causing side\neffects:\n\n- Verify signatures against the exact raw request bytes.\n- Enforce timestamp, nonce, and replay rules when the protocol defines them.\n- Compare secret tokens in constant time where the runtime permits.\n- Never log credentials, authorization headers, signatures, complete bodies,\n  challenge secrets, or the public webhook URL.\n- Never commit a provider secret to app files. If secure runtime secret\n  storage is unavailable for the required credential, stop and tell the user.\n\n## Verify before finishing\n\nRequest/list the label, push the code, configure the exact returned URL at the\nprovider, and send a safe representative request including any challenge\nflow. Then run `appato logs --source webhook`; do not declare the integration\nhealthy from a successful push alone.\n\nAppato's webhook hostname accepts non-browser HTTP clients; callers do not\nneed to imitate a browser or override a standard-library User-Agent to pass\nthe gateway. A meaningful integration User-Agent is still useful for\noperations. If a request instead gets a Cloudflare-branded `403` with body\n`error code: 1010` and no `x-appato-request-id`, it was rejected before the\nhooks Worker and cannot appear in `appato logs`. Treat that as an Appato edge\nconfiguration regression, not a bad capability or provider credential; a\ncustom User-Agent may confirm or temporarily work around the diagnosis, but\nis not the platform contract.\n\nLimits: 5 MiB request body; coarse abuse brake around 1,000 requests/minute\nper app per Cloudflare location. Platform `429`, `500`, and `503` responses\nare retry-oriented and providers may retry them.\n"
};

// ---------------------------------------------------------------------------
// cli/src/machine.mjs

/**
 * The CLI's machine-readable output contract. Agents parse these lines; human
 * output is deliberately separate. This declaration is the single owner of
 * field order, types, quoting, absent sentinels, and the exact field variants
 * each token may emit.
 *
 * `absent` is the literal wire value written when a present field is null or
 * undefined. It bypasses the normal quote rule (`none`, `never`, `null`,
 * `""`, and `0` are intentionally distinct conventions).
 */

const machineString = (name, quote = "raw", absent) => ({
  name,
  type: "string",
  quote,
  ...(absent === undefined ? {} : { absent }),
});
const machineInteger = (name, absent) => ({
  name,
  type: "integer",
  quote: "raw",
  ...(absent === undefined ? {} : { absent }),
});
const machineBoolean = (name) => ({ name, type: "boolean", quote: "raw" });
const machineLine = (fields, variants = [fields.map((field) => field.name)]) => ({
  fields,
  variants,
});

const MACHINE_LINE_CONTRACT = {
  APPATO_ERROR: machineLine(
    [
      machineString("code"),
      machineString("message", "json"),
      machineString("action_url", "json"),
      // The platform request id, when the refusal carried one — what a bug
      // report puts in `detail` so the platform team can find the request.
      machineString("rid"),
    ],
    [
      ["code", "message"],
      ["code", "message", "action_url"],
      ["code", "message", "rid"],
      ["code", "message", "action_url", "rid"],
    ],
  ),
  // Who may open the app (`appato access`), how many paths the LIVE version
  // lists as public — anonymous visitors reach them only at policy=public
  // (docs/PUBLIC.md U1) — and who may SIGN IN to it, which only means
  // anything at policy=public (U16).
  APPATO_ACCESS: machineLine([
    machineString("app"),
    machineString("policy"),
    machineInteger("public"),
    machineString("signin"),
  ]),
  APPATO_APP: machineLine([machineString("app"), machineString("dir", "json", "none")]),
  // docs/PYTHON.md PY35: the push saved this version and its deploy is still running
  // (a long dependency build). Exit 0. Not live yet, and not a failure.
  APPATO_BUILDING: machineLine([machineString("app"), machineInteger("version")]),
  APPATO_CLONED: machineLine(
    [
      machineString("app"),
      machineInteger("version"),
      machineString("dir", "json"),
      machineString("url"),
      machineBoolean("existing"),
    ],
    [
      ["app", "dir", "existing"],
      ["app", "version", "dir", "url"],
    ],
  ),
  APPATO_CREATED: machineLine([
    machineString("app"),
    machineString("dir", "json"),
    machineString("url"),
  ]),
  APPATO_CRON: machineLine([
    machineString("name", "json"),
    machineString("schedule", "json"),
    machineString("tz", "raw", "UTC"),
    machineBoolean("paused"),
    machineString("paused_by", "raw", "none"),
    machineInteger("next_at", "none"),
    machineInteger("failures"),
    machineString("last_status", "raw", "never"),
  ]),
  APPATO_CRONS: machineLine([
    machineString("app"),
    machineInteger("count"),
    machineBoolean("suspended"),
    machineBoolean("held"),
    // Deferred tasks queued on this app (C15) — every stored one, which may
    // be more than the APPATO_TASK lines that follow.
    machineInteger("tasks"),
  ]),
  APPATO_CRON_PAUSED: machineLine([machineString("app"), machineString("name", "json")]),
  APPATO_CRON_RESUMED: machineLine([machineString("app"), machineString("name", "json")]),
  APPATO_CRON_RUN: machineLine([
    machineString("app"),
    machineString("name", "json"),
    machineString("status"),
    machineInteger("http", "none"),
    machineInteger("duration_ms", "0"),
    machineString("error", "json", '""'),
    machineString("output", "json", '""'),
  ]),
  APPATO_DATA: machineLine([
    machineString("app"),
    machineInteger("tables"),
    machineInteger("kv_shared"),
    machineInteger("kv_readonly"),
    machineInteger("kv_internal"),
    machineInteger("people"),
    machineInteger("size_bytes"),
    machineInteger("sessions"),
  ]),
  APPATO_DELETED: machineLine([machineString("app")]),
  // `appato describe`: the platform's title and description, as read back.
  APPATO_DESCRIPTION: machineLine([
    machineString("app"),
    machineString("title", "json"),
    machineString("description", "json"),
  ]),
  APPATO_DEPLOYED: machineLine(
    [
      machineString("app"),
      machineInteger("version"),
      machineString("sha"),
      machineString("url"),
      // docs/PUBLIC.md: how many paths this version declared public, and the
      // app's use policy — served anonymously only when policy=public.
      machineInteger("public"),
      machineString("policy"),
      // docs/BUILD.md: whether this push BUILT or reused an existing
      // artifact, how long the build took, and how many advisory warnings
      // (type errors) it reported. Absent when the push reports no build.
      machineString("build"),
      machineInteger("build_ms"),
      machineInteger("warnings"),
      // docs/PYTHON.md: only when the version has Python functions — what the Python half
      // did (reused | checked | built) and how long its build and check took.
      machineString("python"),
      machineInteger("python_ms"),
      // cli/src/checks.mjs, only when the app lists paths in
      // appato.checks.json and they could be called: how many, and how many
      // did not answer below 400 without throwing.
      machineInteger("checks"),
      machineInteger("checks_failed"),
    ],
    [
      ["app", "version", "sha", "url", "public", "policy"],
      ["app", "version", "sha", "url", "public", "policy", "checks", "checks_failed"],
      ["app", "version", "sha", "url", "public", "policy", "build", "build_ms", "warnings"],
      [
        "app",
        "version",
        "sha",
        "url",
        "public",
        "policy",
        "build",
        "build_ms",
        "warnings",
        "checks",
        "checks_failed",
      ],
      [
        "app",
        "version",
        "sha",
        "url",
        "public",
        "policy",
        "build",
        "build_ms",
        "warnings",
        "python",
        "python_ms",
      ],
      [
        "app",
        "version",
        "sha",
        "url",
        "public",
        "policy",
        "build",
        "build_ms",
        "warnings",
        "python",
        "python_ms",
        "checks",
        "checks_failed",
      ],
    ],
  ),
  APPATO_DEPLOY_FAILED: machineLine(
    [
      machineString("app"),
      machineInteger("version"),
      machineString("sha"),
      machineString("error", "json", '"unknown"'),
      // docs/BUILD.md: build_failed = fix the code; build_unavailable = the
      // code is saved and the platform did not build it: the error's own
      // sentence says whether to push again. Absent for every other failure.
      machineString("code"),
    ],
    [
      ["app", "version", "sha", "error"],
      ["app", "version", "error"],
      ["app", "version", "sha", "error", "code"],
    ],
  ),
  APPATO_DOMAIN: machineLine([
    machineString("hostname"),
    machineString("domain"),
    machineString("state"),
    machineString("app", "raw", "none"),
    // A hostname that no longer serves has no URL to print — the sentinel,
    // never a link to a host that answers nothing (CD3).
    machineString("url", "raw", "none"),
  ]),
  APPATO_DOMAIN_CANDIDATE: machineLine([
    machineString("domain"),
    machineBoolean("available"),
    machineInteger("price_cents"),
    machineInteger("renewal_cents", "none"),
  ]),
  APPATO_DOMAIN_ORDER: machineLine([
    machineString("hostname"),
    machineString("domain"),
    machineString("order"),
    machineString("state"),
    machineInteger("price_cents"),
    machineString("checkout_url", "json", "none"),
    machineInteger("expires_at", "none"),
  ]),
  APPATO_DOMAIN_TRANSFER: machineLine([machineString("domain"), machineString("status")]),
  APPATO_FILE: machineLine(
    [
      machineString("app"),
      machineString("scope"),
      machineString("key", "json"),
      machineBoolean("found"),
      machineInteger("size"),
      machineString("type", "json"),
      machineString("by", "json", "null"),
      machineInteger("at"),
    ],
    [
      ["key", "size", "type", "by", "at"],
      ["app", "scope", "key", "found"],
    ],
  ),
  APPATO_FILES: machineLine([
    machineString("app"),
    machineInteger("shared"),
    machineInteger("readonly"),
    machineInteger("internal"),
    machineInteger("people"),
    machineInteger("total"),
    machineInteger("bytes"),
  ]),
  APPATO_FILE_DELETED: machineLine([
    machineString("app"),
    machineString("scope"),
    machineString("key", "json"),
    machineBoolean("existed"),
  ]),
  APPATO_FILE_LIST: machineLine([
    machineString("app"),
    machineString("scope"),
    machineString("user", "raw", "none"),
    machineString("prefix", "json"),
    machineInteger("count"),
    machineBoolean("truncated"),
  ]),
  APPATO_FILE_PUT: machineLine([
    machineString("app"),
    machineString("scope"),
    machineString("key", "json"),
    machineInteger("size"),
    machineString("type", "json"),
  ]),
  APPATO_FILE_SAVED: machineLine([
    machineString("app"),
    machineString("scope"),
    machineString("key", "json"),
    machineInteger("size"),
    machineString("type", "json"),
    machineString("to", "json", "stdout"),
  ]),
  APPATO_EMAIL: machineLine([
    machineString("app"),
    machineString("namespace"),
    machineString("inbound"),
    machineString("outbound"),
    machineBoolean("desired_inbound"),
    machineBoolean("desired_outbound"),
  ]),
  APPATO_EMAIL_READY: machineLine([
    machineString("app"),
    machineString("direction"),
    machineBoolean("enabled"),
    machineString("inbound"),
    machineString("outbound"),
  ]),
  APPATO_EMAILS: machineLine([
    machineString("app"),
    machineInteger("count"),
    machineString("next_cursor", "json", "none"),
  ]),
  APPATO_EMAIL_MESSAGE: machineLine([
    machineString("app"),
    machineString("id"),
    machineString("direction"),
    machineString("status"),
    machineString("from", "json", "none"),
    machineString("to", "json", "none"),
    machineString("subject", "json"),
    machineInteger("occurred_at"),
  ]),
  APPATO_INSTALLED: machineLine([machineString("version"), machineString("path", "json")]),
  APPATO_KEY: machineLine([
    machineString("key", "json"),
    machineString("by", "json", "null"),
    machineInteger("at"),
  ]),
  APPATO_KEYS: machineLine([
    machineString("app"),
    machineString("scope"),
    machineString("user", "raw", "none"),
    machineString("prefix", "json"),
    machineInteger("count"),
    machineBoolean("truncated"),
  ]),
  APPATO_KV: machineLine(
    [
      machineString("app"),
      machineString("scope"),
      machineString("key", "json"),
      machineBoolean("found"),
      machineString("by", "json", "null"),
      machineInteger("at"),
    ],
    [
      ["app", "scope", "key", "found"],
      ["app", "scope", "key", "found", "by", "at"],
    ],
  ),
  APPATO_KV_DELETED: machineLine([
    machineString("app"),
    machineString("scope"),
    machineString("key", "json"),
    machineBoolean("existed"),
  ]),
  APPATO_KV_SET: machineLine([
    machineString("app"),
    machineString("scope"),
    machineString("key", "json"),
  ]),
  APPATO_LOGIN_COMPLETE: machineLine([
    machineString("user", "json"),
    machineString("orgs", "json", '""'),
  ]),
  // `code` is what the approval page shows, for the agent to relay.
  APPATO_LOGIN_PENDING: machineLine([
    machineString("url"),
    machineString("code"),
    machineInteger("expires_at"),
  ]),
  // `source` names WHERE the sign-in came from — login|APPATO_TOKEN|environment
  // (docs/SECURITY.md AG9) — so an agent knows whether `appato login` is the
  // fix when it stops working.
  APPATO_WHOAMI: machineLine([
    machineString("user", "json"),
    machineString("orgs", "json", '""'),
    machineString("source"),
  ]),
  APPATO_LOGS: machineLine([
    machineString("app"),
    machineInteger("deployed_version", "none"),
    machineInteger("window_since"),
    machineInteger("entries"),
    machineInteger("errors"),
    machineInteger("error_groups"),
    // Groups whose first sighting IS the deployed version: what this push
    // introduced, as opposed to what it inherited (docs/LOGS.md L13).
    machineInteger("new_groups"),
    machineInteger("stale_errors"),
    machineInteger("dropped"),
    machineInteger("client_dropped"),
    machineBoolean("truncated"),
  ]),
  APPATO_LOGS_CONSOLE: machineLine([
    machineString("app"),
    machineInteger("window_since"),
    machineInteger("entries"),
  ]),
  APPATO_PAUSED: machineLine([machineString("app")]),
  // docs/PYTHON.md, CLI: `appato python`. `period_usd` is this billing period's Python spend
  // for the app, the figure the console shows; `version` is the deployed one.
  APPATO_PYTHON: machineLine([
    machineString("app"),
    machineInteger("version", "none"),
    machineInteger("functions"),
    machineInteger("running"),
    machineInteger("queued"),
    machineString("period_usd"),
  ]),
  APPATO_PYTHON_CANCELLED: machineLine([machineString("app"), machineString("id")]),
  // One per function. `cpu` (cores) and `memory` (GiB) are what appato.json declares;
  // `memory_peak` and `cpu_peak` are the most its recent containers used (PY37): a number,
  // `pending` while figures may still arrive, `-` when nothing was measured.
  APPATO_PYTHON_FUNCTION: machineLine([
    machineString("app"),
    machineString("name"),
    machineString("cpu"),
    machineString("memory"),
    machineString("gpu", "raw", "none"),
    machineInteger("timeout"),
    machineInteger("keep_warm"),
    machineInteger("max_concurrent"),
    machineInteger("running"),
    machineInteger("queued"),
    machineString("memory_peak"),
    machineString("cpu_peak"),
  ]),
  // One job, from `python jobs` (one line each) and `python job <id>`. `seconds` is its
  // container time, `-` until it has settled; `memory_peak` reads as above.
  APPATO_PYTHON_JOB: machineLine([
    machineString("app"),
    machineString("id"),
    machineString("name"),
    machineString("status"),
    machineInteger("attempt"),
    machineInteger("reclaims"),
    machineString("seconds", "raw", "-"),
    machineString("memory_peak"),
  ]),
  // `python run`: `status` is how the job ended (ok | failed | cancelled), or `started`
  // when it was not followed to its end (--async, or still going after --wait). `ms` is
  // the call's own run time.
  APPATO_PYTHON_RUN: machineLine([
    machineString("app"),
    machineString("name"),
    machineString("status"),
    machineInteger("ms", "none"),
    machineString("job"),
  ]),
  APPATO_PUSH_BEHIND: machineLine([
    machineString("app"),
    // The version the checkout started from; "unknown" when it has no record
    // and its files match no pushed version (docs/SYNC.md S38).
    machineInteger("base", "unknown"),
    machineInteger("latest"),
  ]),
  // What the deployed app answered to `appato request` as the signed-in
  // caller. `version` is the app version that produced it — absent for a
  // static file or a reply from the wall, neither of which runs app code.
  APPATO_RESPONSE: machineLine([
    machineString("app"),
    machineInteger("status"),
    machineInteger("version", "none"),
    machineInteger("bytes"),
    machineString("error", "raw", "none"),
    // The wall's id for this answer — the argument to `appato logs --rid`.
    machineString("rid", "raw", "none"),
  ]),
  APPATO_RESTORED: machineLine([machineString("app"), machineString("url", "raw", "none")]),
  APPATO_RESUMED: machineLine([machineString("app"), machineString("url", "raw", "none")]),
  APPATO_ROLLED_BACK: machineLine([
    machineString("app"),
    machineInteger("version"),
    machineInteger("restored"),
    machineString("url"),
  ]),
  APPATO_SHOW: machineLine([
    machineString("app"),
    machineInteger("version"),
    machineInteger("files"),
  ]),
  APPATO_SQL: machineLine([
    machineString("app"),
    machineInteger("rows"),
    machineInteger("rows_read"),
    machineInteger("rows_written"),
    machineBoolean("truncated"),
    machineBoolean("write"),
  ]),
  APPATO_STATUS: machineLine([
    machineString("app"),
    machineInteger("deployed_version", "none"),
    machineInteger("deployed_at", "never"),
    // Advisory warnings on the deployed version. `none` when nothing is
    // deployed or the deployed version has no build (docs/BUILD.md BLD32);
    // `0` means the build's type check ran clean.
    machineInteger("warnings", "none"),
    machineBoolean("dirty"),
    machineString("state"),
    machineString("status", "raw", "active"),
    machineInteger("deletes_at", "none"),
    machineBoolean("held"),
    machineString("sha"),
    machineString("url"),
  ]),
  APPATO_SYNCED: machineLine(
    [
      machineString("app"),
      machineInteger("version"),
      machineBoolean("changed"),
      machineInteger("files"),
      machineString("sha"),
    ],
    [
      ["app", "version", "changed", "sha"],
      ["app", "version", "changed", "files", "sha"],
    ],
  ),
  APPATO_SYNC_CONFLICT: machineLine([
    machineString("app"),
    machineInteger("version"),
    machineString("conflicts", "json"),
  ]),
  APPATO_SYNC_MERGED: machineLine([
    machineString("app"),
    machineInteger("version"),
    machineInteger("files"),
    machineInteger("kept"),
    machineString("sha"),
  ]),
  APPATO_TABLE: machineLine([
    machineString("name", "json"),
    machineInteger("rows"),
    machineString("cols", "json"),
  ]),
  // One queued deferred task (C15). `attempt` is how many runs have STARTED
  // (0 until the first), `retries` the extra attempts it asked for — so
  // `retrying` with attempt=1 retries=2 is "one down, two to go".
  APPATO_TASK: machineLine([
    machineString("id"),
    machineString("path", "json"),
    machineInteger("run_at"),
    machineString("state"),
    machineInteger("attempt"),
    machineInteger("retries"),
  ]),
  APPATO_TASK_CANCELLED: machineLine([machineString("app"), machineString("id")]),
  APPATO_TRASHED: machineLine([machineString("app"), machineInteger("deletes_at", "none")]),
  APPATO_WEBHOOK: machineLine(
    [
      machineString("app"),
      machineString("label", "json"),
      machineString("url", "json"),
      machineInteger("created_at"),
      machineBoolean("created"),
    ],
    [
      ["app", "label", "url", "created_at"],
      ["app", "label", "url", "created_at", "created"],
    ],
  ),
  APPATO_WEBHOOK_DELETED: machineLine([machineString("app"), machineString("label", "json")]),
  APPATO_WEBHOOKS: machineLine([machineString("app"), machineInteger("count")]),
  APPATO_WORKSPACE: machineLine([
    machineString("org"),
    machineString("scope"),
    machineInteger("apps"),
    machineInteger("checked_out"),
  ]),
};

function formatMachineValue(token, field, value) {
  if (value === null || value === undefined) {
    if ("absent" in field) return field.absent;
    throw new Error(`${token}.${field.name} has no absent-value convention`);
  }

  if (field.type === "string") {
    if (typeof value !== "string") {
      throw new Error(`${token}.${field.name} must be a string`);
    }
  } else if (field.type === "integer") {
    if (!Number.isInteger(value)) {
      throw new Error(`${token}.${field.name} must be an integer`);
    }
  } else if (field.type === "boolean") {
    if (typeof value !== "boolean") {
      throw new Error(`${token}.${field.name} must be a boolean`);
    }
  }

  if (field.quote === "json") return JSON.stringify(value);
  const raw = String(value);
  if (!raw || /\s/.test(raw)) {
    throw new Error(`${token}.${field.name} cannot be safely emitted without JSON quoting`);
  }
  return raw;
}

function formatMachineLine(token, values) {
  const line = MACHINE_LINE_CONTRACT[token];
  if (!line) throw new Error(`unknown machine-line token ${token}`);

  const names = Object.keys(values);
  const known = new Set(line.fields.map((field) => field.name));
  const unknown = names.filter((name) => !known.has(name));
  if (unknown.length > 0) {
    throw new Error(`${token} has unknown field(s): ${unknown.join(", ")}`);
  }
  const matches = line.variants.some(
    (variant) => variant.length === names.length && variant.every((name) => names.includes(name)),
  );
  if (!matches) {
    throw new Error(`${token} fields do not match a declared variant: ${names.join(", ")}`);
  }

  const fields = line.fields
    .filter((field) => Object.hasOwn(values, field.name))
    .map((field) => `${field.name}=${formatMachineValue(token, field, values[field.name])}`);
  return `${token} ${fields.join(" ")}`;
}

/** Emit one contract-owned line. `stderr` keeps streamed file bytes on stdout pure. */
function emit(token, values, stderr = false) {
  (stderr ? console.error : console.log)(formatMachineLine(token, values));
}

/**
 * Preserve a server refusal's stable code/action in both human and machine
 * output — and its PLATFORM request id, read off the response, so a bug
 * report can name the request the platform team has to look up
 * (docs/agent/guide.md "Reporting platform bugs"). The response is taken
 * rather than just the parsed body for exactly that header.
 */
function apiResponseError(res, body, fallback) {
  const message = typeof body?.error === "string" && body.error ? body.error : fallback;
  const actionUrl =
    typeof body?.actionUrl === "string" && body.actionUrl ? body.actionUrl : undefined;
  const error = /** @type {Error & {apiCode?: string, actionUrl?: string, rid?: string}} */ (
    new Error(actionUrl ? `${message}\nnext: ${actionUrl}` : message)
  );
  if (typeof body?.code === "string" && body.code) error.apiCode = body.code;
  if (actionUrl) error.actionUrl = actionUrl;
  const rid = res?.headers?.get?.("x-appato-request-id");
  if (rid) error.rid = rid;
  return error;
}

// ---------------------------------------------------------------------------
// cli/src/help.mjs

function usage() {
  console.log(`appato ${VERSION}+${BUILD} — build & deploy internal utility apps

usage:
  appato login [--no-wait|--wait [seconds]|--watch]
                            authenticate this machine (opens browser). Plain
                            login blocks until the code expires.
                            --no-wait prints the approval URL + code and
                            exits; any later appato command finishes the
                            login once you've approved.
                            --wait polls for a bounded round (default 100s)
                            and returns the moment approval lands; exit 2 =
                            still pending, run it again.
                            Both report an existing sign-in at once.
                            --watch starts no login: it runs silently until
                            one lands, then prints APPATO_LOGIN_COMPLETE
                            (for agent harnesses; Ctrl-C to stop)
                            A sign-in the environment already holds is used
                            as-is — then there is nothing to approve
  appato logout             sign out on the server and remove stored
                            credentials
  appato whoami             show the signed-in user, orgs, and where the
                            sign-in came from
  APPATO_TOKEN=<token>      an env var that signs the CLI in instead of
                            ~/.appato/credentials.json — for cloud sessions
                            that hold the sign-in once (see PERMISSIONS.md in
                            the plugin repo); login/logout defer to it
  appato status [--json] [--all] [--org <slug>] [--rehash]
                            inside an app: deploy status, URL, local drift
                            elsewhere: list your apps + local checkouts
                            (--all: every app in the org)
  appato create <slug> --title "..." --description "..."  [--org <slug>]
                            [--emoji "📦"] [--label "Stock"]
                            create an app in ./<slug>/, adopting an existing
                            local manifest's schedules and public list
                            (--emoji: 1–2 emoji · --label: ≤8-char icon label)
  appato clone <slug> [dir] [--org <slug>] [--version <n>]
                            check out an existing app into ./<slug>/
                            (--version checks out that past version's files
                            and its own schedules, ready to sync or push)
  appato sync [--force] [--rehash]
                            merge the latest pushed version into this
                            checkout, file by file — incoming changes are
                            applied, local ones are kept, and a file both
                            sides changed is reported with their copy saved
                            beside it (--force: discard local changes and
                            become the latest version exactly)
  appato push -m "..." [--details "..."] [--model "..."] [--force] [--rehash]
              [--wait <seconds>]
                            upload the app and deploy, with appato.json's
                            schedules and public list. Refused when
                            another version landed after the one this
                            checkout started from — sync, then push.
                            Then GETs each path appato.checks.json lists
                            (--force: overwrite the server regardless;
                            --wait: how long to follow a deploy that is
                            still building before returning, default 540;
                            --model: model id of the coding agent driving
                            this push, for telemetry; --rehash: re-read every
                            asset instead of trusting .appato/hashes.json,
                            which push, status and sync all accept)
  appato deps               the npm packages this app declares and the
                            versions its lockfile pins (the platform keeps the
                            lockfile — it never lands in the checkout)
  appato deps update [name…] [-m "..."]
                            re-resolve and push: every package within the
                            ranges package.json states, or only the ones named
  appato history [--json] [--all]  list versions with their change summaries
                            (newest 50 by default; --all walks every page)
  appato show [version] [path] [-o <path>] [--json]
                            read a version without checking it out. No path:
                            its header, composition, what its build said, and
                            file list (version defaults to the latest). With a
                            path: that file's bytes to stdout, or to -o <path>
  appato cron [--json]      list the app's schedules, next runs, last results,
                            and the deferred tasks queued on it
  appato cron run <name>    run a schedule now (test it without waiting)
  appato cron pause|resume <name>
                            stop/restart a schedule (schedules themselves are
                            declared in appato.json)
  appato cron cancel <task-id>
                            take back a queued deferred task before it runs
  appato python [--json] [--packages]
                            the deployed version's Python functions: settings,
                            what is running, what recent calls used beside
                            what appato.json declares, this period's spend
                            (--packages: the installed package list)
  appato python run <name> [--data <json>|-] [--async] [--wait <seconds>] [--json]
                            call a function on the deployed version, for real
                            (real storage, charged). Waits for the result up
                            to --wait (default 300); --async returns the job id
  appato python jobs [--fn <name>] [--status <s>] [--limit <n>] [--json]
                            recent jobs, newest first
  appato python job <id> [--json]
                            one job: output or error, time, what it used
  appato python cancel <id> stop a queued or running job
  appato webhook [--json]   list provisioned webhook labels and secret URLs
  appato webhook create <label>
                            request an opaque public URL for a snake_case label
  appato webhook delete <label>
                            revoke the URL immediately (recreate to rotate it)
  appato domain [--json]    the workspace's domains and where each hostname
                            points (custom addresses for apps)
  appato domain search <keyword or name…> [--tld com,app] [--json]
                            check candidate names and their prices in ONE
                            call — pass every candidate at once (a dotted
                            name is an exact availability check)
  appato domain buy <hostname> [--no-wait]
                            point a hostname at this app (one per app). Free
                            and instant under a domain the workspace already
                            owns; otherwise it quotes the purchase, prints a
                            checkout link for an admin to approve, and waits
  appato domain detach <hostname>
                            stop serving that hostname (the registration is
                            untouched)
  appato domain transfer-out <domain> [--json]
                            request a transfer to another registrar
                            (admin/owner); an operator sends the code to the
                            registrant
  appato email status [--json]
                            show the app-owned address and inbound/outbound state
  appato email enable|disable inbound|outbound|both
                            change explicit email capabilities
  appato email logs [--since <2h>] [--direction inbound|outbound]
                            inspect metadata-only email history (also supports
                            --status, --from, --to, --alias, --category, -n/--limit)
  appato email get <message-id> [--body] [--json]
                            inspect one message; bodies are opt-in
  appato data               what the app has stored: tables, keys per scope,
                            people with personal data, size, live sessions
                            (data, files, and logs all take --app <org>/<slug>
                            to name the app when run outside a checkout)
  appato data ls [prefix] [--scope shared|readonly|internal|mine] [--user <id|email>]
                            list a scope's keys (default shared; mine needs
                            --user to say whose)
  appato data get <key> [--scope ...] [--user ...] [--json]
                            print one value as JSON (--json: the value and
                            nothing else, so piping into JSON.parse/jq works)
  appato data set <key> <value|-> [--scope ...] [--user ...]
                            write one value (JSON if it parses, else a plain
                            string; "-" reads the value from stdin)
  appato data rm <key> [--scope ...] [--user ...]
                            delete one key
  appato data sql ["<statement>"] [--write] [--json]
                            run one SQL statement against the app's SQLite
                            (read-only unless --write). No statement: an
                            interactive REPL on a TTY, or one statement
                            read from stdin otherwise
  appato files              the app's uploaded files: count + bytes per scope,
                            people with personal files, quota used
  appato files ls [prefix] [--scope shared|readonly|internal|mine] [--user <id|email>]
                            list a scope's files (default shared; mine needs
                            --user to say whose)
  appato files get <key> [-o <path>] [--scope ...] [--user ...]
                            download one file to <path>, or to stdout if piped
  appato files put <path> [<key>] [--scope ...] [--user ...] [--type <mime>]
                            upload a local file (key defaults to its basename;
                            content type inferred from the extension)
  appato files rm <key> [--scope ...] [--user ...]
                            delete one file
  appato describe [--title "..."] [--description "..."]
                            show or change the app's title and description
                            (what the workspace listing shows; no push needed)
  appato access [workspace|restricted|private|public]
                [--signin members|anyone]
                            show or change who may open the app; public also
                            needs a "public" list in appato.json. --signin
                            says who may sign IN to a public app: members
                            only, or any appato account. Making an app public
                            (or not), and either sign-in change, takes a
                            workspace admin
  appato rollback <version> restore a previous version's files as a new
                            version and deploy it (nothing is lost —
                            history is append-only; see appato history)
  appato pause              take the app offline (maintenance): stops serving,
                            suspends schedules, freezes data — but keeps
                            everything, readable, and fully reversible
  appato resume             bring a paused app back: redeploy the last version
                            and unfreeze
  appato trash              move the app to the trash: offline + frozen, on a
                            countdown to permanent deletion (restorable until)
  appato restore            bring a trashed app back to active, exactly as it was
  appato delete <slug> --force [--org <org>]
                            permanently delete a TRASHED app and everything
                            behind it (code, data, files, logs). Irreversible;
                            refuses without --force
  appato guide [topic]      how to build and deploy an app, for a coding agent:
                            the full workflow, offline. A topic prints one
                            feature: cli, conventions, scratch, public, data,
                            files, schedules, python, domains, email,
                            inspect, webhooks, sdk
  appato sdk                the platform API reference (storage, realtime,
                            identity, files, schedules) — same as
                            \`appato guide sdk\`
  appato types [--check]    write the generated TypeScript declarations for
                            appato:server and appato:client into the app
                            root (appato-env.d.ts, never uploaded). --check
                            fails if it is missing or stale (for local/CI
                            gates)
  appato request <path> [--method <verb>] [--data <json>] [--anonymous]
                            call the deployed app as you: waits until the
                            deployed version answers, then prints the status
                            and the start of the body. It is the live app —
                            a POST changes real data. --anonymous asks for a
                            visitor's answer instead (what a public path
                            serves to someone who is not signed in)
  appato logs [--all] [--since <2h|30m|7d>] [-n <count>] [--errors]
              [--user <email>] [--source <csv>] [--rid <rid>] [--json]
                            the app's recent logs, errors first — a bounded
                            snapshot since the deployed version went live
                            (--all: everything retained; exits immediately).
                            --rid <rid> follows ONE request, all-time: the id
                            every row, APPATO_RESPONSE and failing check
                            print, or one Python job (the id python.start
                            returned). --source <csv> keeps only those
                            sources: http, webhook, app, browser, cron, data,
                            console, email, deploy, python
  appato logs --console [--since <1h|24h>] [-n <count>] [--rid <rid>] [--json]
                            raw server console.log output (~7-day window).
                            --rid <rid> narrows it to the lines ONE request
                            printed
  appato install            install/update the CLI into ~/.appato/bin
  appato upgrade            same as install (update to the latest version)

--org <slug> names the workspace for a command run outside an app checkout
(default: your only workspace, or APPATO_ORG).`);
}

/** The app-building reference, for agents (and humans) who need the API
 * surface without the agent docs at hand. The one copy: scripts/agent-docs.mjs
 * imports it to publish https://appato.com/docs/sdk.md. */
const SDK_HELP = `Building apps on appato — the platform API reference

APPS
  One directory per app. Where a file sits decides where it runs:
    index.ts          the server (or .tsx/.js/.jsx): export default { fetch }.
                      Optional — an app that is only pages has none
    client/           the browser half. Every .html in it is a page
                      (client/index.html at /, client/report.html at
                      /report), served before the fetch handler; a page
                      loads its code by relative path
                      (<script type="module" src="./app.tsx">) and the push
                      bundles it under hashed names — never write a URL to
                      built code yourself
    shared/           BOTH halves — a contract both sides must agree on
                      lives in one file
    public/           files served exactly as they are, at their path
                      without the prefix (public/logo.png at /logo.png)
    python/           Python functions the server starts by name (PYTHON
                      & GPUS, below)
    everything else   server code
  Server code cannot import a client/ file and browser code cannot import a
  server file (\`import type\` is the one exception); a push that tries fails
  and names both files. Prefer pages in client/ for the UI. npm packages work
  in both halves: list them in package.json and import them by name —
  import { z } from "zod" — and the push installs them and keeps the lockfile
  with the version (appato deps). Use the fetch handler for APIs, scheduled
  jobs, webhooks, and genuinely dynamic HTML. The platform handles ALL auth —
  never build login. The /_appato/* URL path is reserved (your handler never
  sees it). Every push deploys.

HOW STORAGE EXECUTES (worth internalizing before designing state)
  Your handler runs in its own isolate, NOT inside the storage engine.
  Every storage call below is ONE independent atomic round trip; between
  two of your calls, other requests run. So get -> modify -> set is a real
  race: use set(key, value, { ifRev }) (compare-and-swap, below) or SQL
  "UPDATE ... WHERE" for contended state. increment is atomic on its own.
  sqlBatch is the ONLY multi-statement transaction; a thrown error rolls
  back nothing already written; writing a value identical to the current
  one still counts as a write (watchers fire).

SERVER SDK — import from "appato:server" (supplied by the platform)
  Editor types: \`appato types\` writes appato-env.d.ts beside appato.json
  (both SDK halves; local only), and \`appato types --check\` fails when it is
  missing or stale.
  getUser(request)      -> { id, email, name, org, member } | null  (verified;
                           null for an anonymous visitor on a PUBLIC path)
  requireUser(request)  -> same, or throws a 401 Response
  requireMember(request) -> same, but only a workspace member (401/403)
  getCron(request)      -> { name, scheduledAt, trigger } | null
  requireCron(request)  -> same, or throws a 404 Response
  defer(path, body?, { delayMs | at, retries? })  -> task id  (run later)
  cancelTask(id)        -> boolean  (true if it was still waiting)
  getTask(request)      -> { id, scheduledAt, attempt } | null
  requireTask(request)  -> same, or throws a 404 Response
  EVERY read and write names a SCOPE — there is no unscoped store. The
  platform enforces it with the identity it verified, so you never write an
  auth check and no key can reach another scope.

    storage.shared     every org member reads + writes   <- the default
    storage.mine       (BROWSER ONLY) just that person, both directions
    storage.readonly   your server writes; browsers only read
    storage.internal   (SERVER ONLY) browsers cannot read, write, or see it
    storage.forUser(id)  (SERVER ONLY) one person's "mine" data

  Pick with one question: whose data is this? The team's -> shared. One
  human's -> mine. Computed by your server -> readonly if the browser should
  see it, internal if not.

  Each scope has the same verbs (keys are relative to the scope):
    .get<T>(key)              -> value | undefined
    .entry<T>(key)            -> { value, by, at, rev } | undefined
    .set(key, value, { ifRev }?) -> new rev   values: any JSON <= 1MB
    .delete(key, { ifRev }?)
    .list<T>(prefix, { limit, reverse, after }) -> [{ key, value, by, at, rev }]
    .push(prefix, value)      -> key  (server-assigned time-sortable id:
                                 keys under a prefix sort chronologically)
    .increment(key, by = 1)   -> new value  (atomic counter)
    .watch<T>(prefix, cb)     (BROWSER ONLY — see below)

  Types: <T> names what you stored — get<Settings>("settings"), an
  interface or a type. It is your claim: the platform proves only that the
  value is JSON. set/push take any JSON-shaped value, interfaces included;
  a Date, Map, Set or function inside it is a type error at the call
  (store date.getTime()). An unknown value needs a type or "as JsonValue".
  A helper generic over what it stores takes value: T & JsonShape<T>
  (import both types from the SDK), not value: T.

  rev is the entry's revision (1 on create, +1 per write). ifRev makes the
  write conditional — a real compare-and-swap, checked atomically: pass the
  rev you read to only-write-if-unchanged, or ifRev: null for only-create-
  if-absent (an atomic claim). A stale rev throws AppatoRevConflictError
  (.code "rev_conflict", .rev = current) — catch it, re-read via entry(),
  retry. That is THE tool for concurrent state machines (turn counters,
  slot claims, spend ceilings); a plain get -> set loses updates silently.
  Never grow one value forever (a log, a history array): every save
  rewrites the whole blob and the 1MB cap is a cliff — append-only data is
  push() entries under a prefix.
  A scope omits the verbs it forbids: browser "readonly" has no set/delete/
  push/increment, so a forbidden call fails at once instead of round-tripping.

  Not scoped, server-only:
    storage.sql<Row>(query, params)  -> { rows, rowsRead, rowsWritten }
    storage.sqlBatch([{ query, params }, ...]) -> one transaction
    publish(event, data, channel = "main")   ephemeral broadcast to clients

  Keys are strings; use "/"-separated prefixes as collections
  ("messages/", "votes/"). Nothing is reserved — the same key in two scopes
  is two different values. SQL = the app's own private SQLite; table names
  starting with _appato_ are reserved; SQL emits NO realtime events and has
  no browser equivalent — use it only for what KV can't do: aggregates,
  joins, sorting by value, more than ~500 rows.

  "by" on an entry is the platform-verified writer ({ id, name }, or null
  when the app's server wrote it). Never keep your own "author" field: a
  browser can put any name in a value, but it cannot forge "by".

BROWSER SDK — import from "appato:client" in code under client/:
    import { appato } from "appato:client";
    // (HTML your server writes itself loads it as "/_appato/client.js")
    appato.user                       // { id, email, name, org, member } — verified;
                                      // null for a visitor on a PUBLIC path
    appato.signIn()                   // send a visitor through sign-in (or link
                                      // to /_appato/login); storage/files/
                                      // channel throw until signed in
    const { shared, mine, readonly } = appato.storage;
        // same verbs per scope; internal/sql/forUser are absent here
    shared.watch("messages/", (entries) => { ... });
        // live query: fires with ALL entries under the prefix immediately
        // and on every change, sorted by key. Reconnects re-sync
        // automatically — never write polling or WebSocket code.
        // entries: [{ key, value, by, at, rev }]
    mine.watch("drafts/", (entries) => { ... });   // this person's own only
    const room = appato.channel();    // default channel "main"
    room.publish("reaction", { x: 1 });         // not echoed to sender
    room.on("reaction", (data, from) => ...);   // from = { id, name }
    room.presence.set({ status: "here" });      // patch-merge; auto-leave
    room.presence.on((members) => ...);         // [{ user, data }]

FILES (uploads) — the SAME scopes, a second verb set, backed by R2
  storage is for JSON <= 1MB; files are for blobs (images, PDFs, exports).
  Every call names a scope, resolved by the platform against the identity it
  verified — exactly like storage, so no signed or unguessable URLs.

    files.shared / files.readonly / files.internal  (SERVER, appato:server)
    files.forUser(id)                               (SERVER — one person's)
    appato.files.shared / .mine / .readonly         (BROWSER, appato:client)

  Verbs (keys are relative to the scope):
    .put(key, body, { contentType }?)  -> { key, url }
        server body: string | ArrayBuffer | Blob | ReadableStream
        browser body: a File/Blob (contentType: file.type, else octet-stream)
    .get(key)     -> the fetch Response, hardened headers included, or
                     undefined if missing. Serve it straight back:
                     return await files.internal.get(key)
    .delete(key)
    .list(prefix, { cursor, limit }?) -> { files: [{ key, size, contentType,
                                          by, at }], cursor? }
    .url(key)     -> app-relative "/_appato/files?scope=…&key=…"

  url() exists ONLY where a browser could actually load the result:
  server shared/readonly and browser shared/mine/readonly. internal and
  forUser have NO url() — a URL can carry neither server-only nor cross-user
  authority, so the missing method is a TypeError, not a link that leaks. A
  browser <img src={appato.files.mine.url("avatar")}> shows each viewer their
  OWN file (identity is resolved at the wall, not in the URL).

  Every served file gets nosniff + a CSP sandbox, so even a mis-typed HTML
  or SVG upload can't script your app. Limits: 1GB/file, 100GB/app.

  Attachments only some people may see = files.internal + your own route:
    // index.ts — a DM attachment, visible to its two participants only
    if (url.pathname.startsWith("/att/")) {
      const me = requireUser(request);
      const dm = await storage.internal.get("att/" + url.pathname.slice(5));
      if (!dm || (me.id !== dm.from && me.id !== dm.to)) return new Response("no", { status: 403 });
      return (await files.internal.get(dm.fileKey)) ?? new Response("gone", { status: 404 });
    }

WEBHOOKS — provision an opaque public URL, then handle its stable label
  Request/list/revoke from the app checkout:
    appato webhook create slack_message
    appato webhook
    appato webhook delete slack_message

  Use the exact returned https://<app>-<org>.hooks.appato.app/<opaque-id>
  URL at the provider. Treat it as a secret capability; never derive it,
  commit it to app code, or log it. Register the LABEL at module scope:

    import { handleWebhook } from "appato:server";
    handleWebhook("slack_message", async (request, env, ctx) => {
      const bytes = await request.arrayBuffer();
      // Verify provider signature/challenge against the exact bytes first.
      return new Response("ok", { status: 202 });
    });

  Every HTTP method is delivered to the same handler. Method, query, headers,
  and body are preserved; the handler pathname is "/". The opaque URL is not
  sender authentication — implement the provider's signature/HMAC, timestamp,
  replay, and challenge protocol. Delete revokes immediately; recreate rotates.
  Limits: 64 hooks/app, 5MiB/request. For the full contract, run:
    appato guide webhooks

EMAIL — opt-in, app-owned inbound and outbound mail
  Enable from the checkout:
    appato email enable both
    appato email status

  The stable address is <local>@<app>-<org>.appato.app. Send one provider message per
  recipient; Appato enforces workspace-user/claimed-domain policy, preferences,
  suppressions, and quotas before handoff.

    import { email, handleEmail } from "appato:server";
    await email.send({
      from: { local: "reports", name: "Reports" },
      to: ["person@example.com"],
      subject: "Report ready",
      text: "Your report is ready.",
      category: "transactional",
    });
    handleEmail("support", async (message) => {
      // Receives support+anything@<app>-<org>.appato.app as alias "support".
      await processSupportEmail(message);
    });

  Inbound attachments are lazy: await message.attachments[0].get() only when
  needed. Messages and content expire after 30 days. Use "appato email logs"
  for metadata and "appato email get <id> --body" for sensitive content.

THREE TIERS — picking the right one matters
  storage   persisted        messages, votes, rows, settings
  presence  while tab open   who's here, typing status
  broadcast never stored     reactions, pings, cursor moves
  Never store presence-shaped data in storage; never expect a broadcast
  to be replayed.

RECIPES
  chat       shared.push + shared.watch + presence
  poll       shared.increment + shared.watch
  tracker    shared.set/list + shared.watch
  dashboard  readonly.watch (+ server publish() for ticks)
  drafts     mine.set + mine.watch          (per-person, private)
  cursors    channel broadcast only

SCHEDULES (cron) — declare in appato.json, handle in your fetch handler
  "crons": [
    { "name": "friday-reminder", "schedule": "0 9 * * 5", "tz": "America/Chicago" }
  ]
  The platform POSTs /cron/<name> at each fire (override with "path").
  ALWAYS set "tz" (IANA) when the user says a wall-clock time — without it
  the schedule is UTC and drifts an hour across daylight saving.

  import { requireCron, storage } from "appato:server";
  if (url.pathname === "/cron/friday-reminder") {
    requireCron(request);   // 404s anything that isn't a real scheduled fire
    ...do the work...
    return new Response("ok");
  }

  Non-2xx (or no response in 5 min) = a failed run; ten failed runs in a row
  spanning at least an hour auto-pause the schedule. Runs never overlap (a
  late run skips the next fire) and missed fires are skipped, never
  backfilled.
  Test without waiting: appato cron run <name> · appato cron (list/status)

DEFERRED TASKS — run work later, or past a request's/webhook's lifetime
  import { defer, requireTask } from "appato:server";
  await defer("/tasks/reply", { chat }, { delayMs: 0 });     // now, fresh
  await defer("/tasks/book", { court: 3 }, { at: slotOpens }); // ms-precise
  await defer("/tasks/sync", { id }, { retries: 2 });   // try again if it fails
  if (url.pathname === "/tasks/book") {
    requireTask(request);   // 404s anything that isn't a real deferred task
    const { court } = await request.json();
    ...
    return new Response("booked court " + court);   // kept in the logs
  }
  The platform POSTs the JSON body to the path as a NEW invocation with its
  own 5-minute deadline (chain another defer() for longer work). At most
  once by default: a failure or timeout is logged (appato logs), never
  retried. { retries: n } (up to 5) tries a failed run again 30s later, then
  doubling — same task id every time, getTask(request).attempt says which
  attempt, so make the handler safe to run twice. With no
  delay it starts right away — maybe before defer() returns — so put what it
  needs in the body. At most 4 of an app's tasks run at once; the rest wait
  their turn, earliest first. Max 365 days ahead, 64 KiB body, 1000 queued
  per app. See what is waiting with appato cron, and take one back with
  cancelTask(id) or appato cron cancel <task-id> (a running one can't stop).
  Tasks that came due while the app was paused, or on hold for
  budget, are dropped when it comes back, never run late — a hold pauses the
  schedules too and they resume from now.

PYTHON & GPUS — models, video, data work (python/<name>.py, started by the server)
  A file python/report.py that defines run(input) is a function named
  "report". The push installs python/requirements.txt and imports every
  function (nothing heavy at import: load models in an optional load()).
  Each call runs alone in a fresh container with the app's own data:
    # python/report.py
    from appato import storage, files, publish, call
    def run(input):                  # JSON in, JSON out, 1 MiB each
        rows = storage.sql("SELECT day, total FROM sales WHERE month = ?", input["month"])
        storage.shared.set("reports/" + input["month"], rows)
        return {"rows": len(rows)}   # print() lands in appato logs

  import { python, requireTask } from "appato:server";   // server only
  const id = await python.start("report", { month }, { onDone: "/tasks/report-done" });
  if (url.pathname === "/tasks/report-done") {
    requireTask(request);            // the platform POSTs { id, name, status }
    const { id } = await request.json();
    const job = await python.job(id);   // { status, output?, error?, attempt, seconds? }
    ...
  }
  python.start(name, input?, { onDone?, retries? })  -> job id, at once
  python.job(id)     -> the job | undefined    status: queued | running | ok |
                        failed | cancelled; error: { code, message, traceback? }
  python.cancel(id)  -> boolean  (false: it had already finished)
  A job runs at most once unless { retries: n } (up to 5: same id, attempt
  + 1, so key what it writes by call()["id"]). onDone is delivered at least
  once, as a deferred task. start() throws AppatoPythonError (.code) only
  for not_found, invalid_input, queue_full, over_budget, unavailable;
  everything later is job.error.code: python_error, timeout, out_of_memory,
  interrupted, invalid_input, cancelled, ceiling_reached,
  subscription_required, unavailable. Money is checked when the job reaches
  a container, not at start().
  Annotate run() with TypedDicts and the push types python.start() from them:
  a wrong name or field is a push warning, and input that does not match is
  refused (invalid_input) before anything starts.
  Sizes live in appato.json, per function, and are what is charged:
    "python": { "version": "3.12", "apt": ["ffmpeg"],
                "functions": { "report": { "cpu": 2, "memory": 4, "timeout": "20m" } } }
  Defaults: 1 core, 2 GiB, 5 minutes, one container at a time. No GPU yet.
  Charged at cost for the time a container exists (about $0.16 per
  core-hour, $0.03 per GiB-hour).
  Test for real: appato python run <name> --data '<json>' · appato python
  job <id> · appato logs --source python · appato python (what each function
  used beside what it declares). Full topic: appato guide python

PUBLIC PATHS — internet-facing pages (docs: appato.json "public")
  "public": ["/", "/pricing", "/assets/**", "/api/contact"]   (["/**"] = all)
  List pages, server routes and public/ files; a page's built scripts and
  styles (/_build/...) come with it unlisted. Served anonymously ONLY while the app's access is public (appato access
  public, which takes a workspace admin's sign-in) — push says whether the
  list is live. Anonymous requests carry no cookies, no identity, no appato
  token (getUser -> null) and have no /_appato data plane: public data goes
  through your own routes with the server SDK. Check a path the way a visitor
  sees it with appato request <path> --anonymous (a signed-in 200 proves
  nothing). appato.signIn() admits people outside the workspace only at
  appato access --signin anyone (a workspace admin's act). Rate-limited per
  app, 5 MiB body cap, cacheable (set your own Cache-Control); your page
  serves its own Open Graph tags.
  On a custom hostname (appato domain) the same paths serve on that domain;
  www.{apex} redirects to the apex.

LIMITS (per app)
  1MB/value · 1GB total · watch
  <= 500 entries/prefix (paginate with list/SQL past that) · presence data
  <= 2KB · broadcast <= 32KB
  files: 1GB/file · 100GB/app · 10,000 files/app
  schedules: 10/app, min 1 min apart
  python: 20 functions/app · 8 containers at once · 1MiB in and out per job

WORKFLOW
  appato status -> sync before editing -> edit -> appato push -m "..."
  (push output ends with a machine-readable APPATO_* line; parse that)
  Several sessions can work on one app: sync merges what landed into your
  changes instead of discarding either side, and a push whose starting
  version is no longer the latest is refused (sync, re-read, push again).
  LOGS: after a failing probe or a bug report, run appato logs — an
  errors-first bounded snapshot since the deployed version went live
  (exits immediately; it never follows). When the failure came with a
  request id, appato logs --rid <rid> is that one request's whole story.
  Check it BEFORE adding debug endpoints or guessing at a cause.`;

function sdkHelp() {
  console.log(SDK_HELP);
}

// ---------------------------------------------------------------------------
// cli/src/proxy.mjs

/**
 * Re-run this process through the environment's HTTP proxy.
 *
 * WHY this exists: Node's built-in `fetch` IGNORES `HTTPS_PROXY` unless the
 * process was started with `--use-env-proxy` (or `NODE_USE_ENV_PROXY=1`), and
 * that cannot be turned on after startup. In a cloud agent environment the
 * proxy IS the network policy — and it is also where a sign-in saved on the
 * environment is attached (the credential never enters the session), so a CLI
 * that bypasses the proxy is a CLI that is never signed in. The CLI is
 * dependency-free by design (no proxy-aware HTTP client to install), so the
 * fix is one re-exec of ourselves with the flag set. It costs one extra
 * process start, and only where a proxy is actually configured.
 *
 * Returns null when the current process is already correct — carry on
 * in-process — or a promise of the exit code to use when the work was handed
 * to a child.
 */
function rerunThroughProxy() {
  const proxied =
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy;
  if (!proxied) return null;
  if (process.env.NODE_USE_ENV_PROXY === "1") return null;
  if (process.execArgv.includes("--use-env-proxy")) return null;
  // Older Node (< 22.21) has no such flag: there is nothing to turn on, and
  // passing it would only make the child refuse to start.
  if (!process.allowedNodeEnvironmentFlags.has("--use-env-proxy")) return null;

  return new Promise((resolve) => {
    // --disable-warning silences undici's experimental env-proxy notice, which
    // would otherwise print on stderr of every single command.
    const child = spawn(
      process.execPath,
      [...process.execArgv, "--disable-warning=UNDICI-EHPA", ...process.argv.slice(1)],
      { stdio: "inherit", env: { ...process.env, NODE_USE_ENV_PROXY: "1" } },
    );
    const signals = /** @type {NodeJS.Signals[]} */ (["SIGINT", "SIGTERM", "SIGHUP"]);
    for (const sig of signals) {
      process.on(sig, () => child.kill(sig));
    }
    child.on("error", (err) => {
      console.error(`error: ${err.message}`);
      resolve(1);
    });
    child.on("close", (code) => resolve(code ?? 1));
  });
}

// ---------------------------------------------------------------------------
// cli/src/guide.mjs

/**
 * `appato guide [topic]` — the agent docs, carried by the artifact itself, so
 * an agent reads the whole workflow with no credentials and no network. `sdk`
 * is the platform API reference, which the CLI already holds in help.mjs.
 */
function guide(args = []) {
  const topic = args[0] ?? "guide";
  if (topic === "sdk") {
    sdkHelp();
    return;
  }
  // hasOwn, not a truthiness check: `constructor` and `__proto__` are
  // inherited properties, not topics.
  if (!Object.hasOwn(GUIDE, topic)) {
    throw new Error(
      `unknown guide topic "${topic}" — topics: ${[...Object.keys(GUIDE), "sdk"].join(", ")}`,
    );
  }
  // write, not console.log: the docs already end in exactly one newline.
  process.stdout.write(GUIDE[topic]);
}

// ---------------------------------------------------------------------------
// cli/src/auth.mjs

/** How long `--wait` polls before handing the turn back, in seconds. Sized
 * for an agent's shell budget: long enough for a user to open the link and
 * approve, short enough that the agent gets its turn back and can say
 * something. Two rounds is the documented recipe. */
const WAIT_SECONDS = 100;

/** Exit code for "nothing failed, the login just hasn't landed yet" — the
 * same "retry me" convention as `sync`'s blocked exit. */
const STILL_PENDING = 2;

/**
 * Device-flow login, resumable by design: the pending device code is saved
 * to disk the moment it's minted, so login survives the polling process
 * dying (agent Bash timeouts, closed terminals, classifier kills). Approval
 * order doesn't matter — any later appato command completes the exchange
 * via credentials().
 *
 * Three forms. Plain `appato login` is an explicit fresh sign-in and rides
 * one device code to its expiry. The AGENT forms return the moment they can:
 * `--no-wait` prints the approval URL and exits, `--wait [seconds]` polls for
 * a bounded round and exits 2 if approval hasn't landed — both answer at once
 * when the machine is already signed in, so an agent can run them repeatedly.
 * `--watch` starts no login at all and only observes one landing (watchLogin).
 *
 * An APPATO_TOKEN in the environment IS the sign-in (credentials()), so every
 * form but `--watch` has nothing to start: it reports who that is, with the
 * same machine line a landed login prints, rather than minting a device code
 * the environment's identity would then shadow. A token the server refuses is
 * an error naming the variable — a device login could not replace it.
 */
async function login(args = []) {
  if (args.includes("--watch")) return watchLogin();
  // The same holds for a sign-in the environment ATTACHES outside the session
  // (docs/SECURITY.md AG9): with nothing stored and nothing pending, one probe
  // says whether it is there.
  const supplied = ENV_TOKEN
    ? await credentials()
    : !storedCredentials() && !readPendingLogin()
      ? await environmentSignIn()
      : null;
  if (supplied) {
    const me = await fetchMe();
    if (!me) throw unauthorized(supplied.source);
    console.log(`${SOURCE_LINE[supplied.source]} — nothing to approve.`);
    emitLoginComplete(me);
    return;
  }
  const host = DEFAULT_HOST;
  const noWait = args.includes("--no-wait");
  const wait = args.includes("--wait") ? waitSeconds(args) : null;

  // The agent forms are idempotent: a session that already works is reported
  // as such, and never costs the user an approval they don't need. A stored
  // credential whose identity lookup does NOT answer falls through to a real
  // login — revoked and expired are the mainline reauth path, and starting a
  // login the user can ignore beats reporting a sign-in that doesn't work.
  if (noWait || wait !== null) {
    const cred = await credentials().catch(() => null);
    if (cred && (await announceLogin(cred))) return;
  }

  let pending = readPendingLogin();
  const minted = !pending || pending.host !== host;
  if (minted) pending = await requestDeviceCode(host);
  // Open a browser tab only for a code THIS invocation minted: repeated
  // `--wait` rounds resume one pending login and must not spawn a tab each.
  showPending(pending, { open: minted, hint: noWait });
  if (noWait) return;

  // One loop, two policies (see the doc comment): the blocking form rides its
  // code to expiry and fails; `--wait` re-mints an expired code and reports
  // back at its own deadline.
  const deadline = wait === null ? pending.expires_at : Date.now() + wait * 1000;
  const result = await pollLogin(pending, deadline, wait !== null);
  if (result.ok) {
    console.log("Logged in.");
    const cred = storedCredentials();
    // A landed exchange wrote the credential; a /api/me that won't answer is
    // not a failed login, so the machine line is best-effort here too.
    if (cred) await announceLogin(cred);
    return;
  }
  if (wait === null) {
    rmPendingLogin();
    throw new Error("login timed out — run appato login again");
  }
  console.log(
    "Not approved yet — run `appato login --wait` again to keep waiting (the link above stays valid).",
  );
  emitPending(result.pending);
  process.exit(STILL_PENDING);
}

/** `--wait [seconds]`: the value is optional, so anything that isn't a
 * positive number (a following flag, nothing at all) means the default. */
function waitSeconds(args) {
  const raw = flagValue(args, "--wait");
  if (raw === undefined || raw.startsWith("-")) return WAIT_SECONDS;
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new Error(`--wait expects a positive number of seconds (got "${raw}")`);
  }
  return seconds;
}

/** Ask for a device code and persist it before anything else can fail. */
async function requestDeviceCode(host) {
  const codeRes = await fetch(`${host}/api/auth/device/code`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: "appato-cli" }),
  });
  if (!codeRes.ok) throw new Error(`device flow unavailable (${codeRes.status})`);
  // Device auth flow: out of the typed-contract scope (not an /api route).
  const code = /** @type {any} */ (await codeRes.json());
  const pending = {
    host,
    device_code: code.device_code,
    // The code the APPROVAL PAGE shows. Printed verbatim, never regrouped:
    // the page asks the user to check it against what their agent showed, so
    // a prettier spelling here would read as a mismatch.
    user_code: code.user_code,
    verify_url: code.verification_uri_complete || code.verification_uri,
    interval: code.interval || 5,
    expires_at: Date.now() + (code.expires_in || 1800) * 1000,
  };
  mkdirSync(CRED_DIR, { recursive: true });
  writeFileSync(PENDING_FILE, JSON.stringify(pending, null, 2), { mode: 0o600 });
  return pending;
}

/** Show one outstanding device code — URL, the code itself, and the machine
 * line last. `open` only when this invocation minted it. */
function showPending(pending, { open = false, hint = false } = {}) {
  console.log(`Open to approve this device:\n  ${pending.verify_url}`);
  console.log(`Code: ${pending.user_code} — the page shows the same code`);
  if (open) tryOpen(pending.verify_url);
  if (hint) {
    console.log(
      "Keep working while they approve; then run `appato login --wait` — or any appato command, which completes the login itself.",
    );
  }
  emitPending(pending);
}

function emitPending(pending) {
  emit("APPATO_LOGIN_PENDING", {
    url: pending.verify_url,
    code: pending.user_code,
    expires_at: pending.expires_at,
  });
}

/**
 * Poll one device code until it lands or `deadline` passes. `remint` is the
 * `--wait` policy: replace a code that expires mid-round, so an agent form
 * stays useful however long the user takes. Returns the outcome plus the code
 * still outstanding, which the caller reports as "still pending".
 */
async function pollLogin(pending, deadline, remint) {
  while (Date.now() < deadline) {
    await sleep(pending.interval * 1000);
    let landed = false;
    try {
      landed = await exchangePendingLogin(pending);
    } catch (err) {
      // An expired code is the one failure a longer wait can fix; a denial
      // or a broken flow is reported as-is.
      if (!remint || err?.loginError !== "expired_token") throw err;
      pending = await startLogin(pending.host);
      continue;
    }
    if (landed) return { ok: true, pending };
    // We only poll every `interval`, so a code can die without the server
    // ever saying so.
    if (Date.now() >= pending.expires_at) {
      if (!remint) return { ok: false, pending };
      pending = await startLogin(pending.host);
    }
  }
  return { ok: false, pending };
}

/** Mint a replacement code mid-wait and show it like the first one. */
async function startLogin(host) {
  const pending = await requestDeviceCode(host);
  showPending(pending, { open: true });
  return pending;
}

const IDLE_MS = 2000;

/**
 * Passive login watcher for agent harnesses — the plugin's `appato-login`
 * monitor runs `appato login --watch` in the background so the agent is
 * resumed the moment the user approves, with nothing to type.
 *
 * SILENCE IS THE CONTRACT. A monitor delivers every stdout line to the agent
 * as an interjection, so this prints ONE line per login it observes —
 * APPATO_LOGIN_COMPLETE, when the stored bearer changes to one it hasn't
 * announced — and nothing else, ever: not expiry, not access_denied, not
 * progress. Those aren't actionable mid-turn and the agent self-corrects
 * when its next appato command reports it isn't logged in. For the same
 * reason the loop never throws and never exits: a crashed watcher would
 * remove the feature with no signal at all.
 *
 * A logout and re-login in the same session therefore announces a SECOND
 * time, with the new identity. That is deliberate — do NOT latch this after
 * the first announce. An identity change mid-session is the single most
 * important thing the watcher can say, because the agent is otherwise about
 * to keep attributing pushes to the person who signed out.
 *
 * The trigger is the bearer, not the mere presence of a credentials file:
 * that token is a device-flow session and it EXPIRES, so "signed in last
 * week, token dead, sign in again" is the mainline path — keying on
 * absent→present would leave the watcher inert exactly there. `seen`
 * advances on a successful announce, and also after PROBE_ATTEMPTS failed
 * identity lookups for the same bearer: an announce whose /api/me won't
 * answer (revoked session, network partition) carries no information, and
 * without that give-up the watcher would hit the endpoint every tick for
 * the rest of the session.
 *
 * It starts no login and never announces one that was already there. Idle
 * cost is one local file read per tick; it reaches the network only while a
 * device code is outstanding, plus at most PROBE_ATTEMPTS lookups per new
 * bearer.
 */
async function watchLogin() {
  let seen = storedCredentials()?.bearer ?? null;
  let failures = 0;
  for (;;) {
    const pending = readPendingLogin();
    // Either process may win this exchange — see exchangePendingLogin.
    if (pending) await exchangePendingLogin(pending).catch(() => {});
    const cred = storedCredentials();
    if (cred && cred.bearer !== seen) {
      // `seen` records the bearer we PROBED, not whatever is on disk now: a
      // second login landing mid-probe is a separate login and gets its own
      // announce on the next tick.
      if (await announceLogin(cred)) {
        seen = cred.bearer;
        failures = 0;
      } else if (++failures >= PROBE_ATTEMPTS) {
        seen = cred.bearer;
        failures = 0;
      }
    }
    await sleep(pending ? pending.interval * 1000 : IDLE_MS);
  }
}

/** Identity lookups to spend on one new bearer before giving up on it. */
const PROBE_ATTEMPTS = 3;

/**
 * One announce attempt. True = the line was printed; false = try again.
 *
 * Deliberately total, and deliberately authenticating with credentials the
 * caller already read rather than re-entering credentials() — the one
 * helper in this file that prints to stdout, which the silence contract
 * cannot afford on any path reachable from `login --watch`. It swallows
 * everything else because a 200 from /api/me whose body has no `user.email`
 * would otherwise reject out of the loop and end the watcher for the
 * session with no signal at all.
 */
async function announceLogin(cred) {
  try {
    // Ungated on purpose — see rawApiFetch.
    const me = await fetchMe((path) => rawApiFetch(cred, path));
    if (!me) return false;
    emitLoginComplete(me);
    return true;
  } catch {
    return false;
  }
}

/** @param {AuthContext} me */
function emitLoginComplete(me) {
  emit("APPATO_LOGIN_COMPLETE", {
    user: me.user.email,
    orgs: me.orgs.map((o) => o.slug).join(","),
  });
}

/**
 * The only outcomes that consume the device code (RFC 8628 §3.5, and what
 * better-auth's device-authorization plugin actually returns). Anything
 * else — a 5xx, a proxy's HTML error page parsed to `{}`, an error string
 * we don't know — is retryable, and deleting the pending login over one
 * gateway blip would strand the user with no way to notice.
 */
const TERMINAL_LOGIN_ERRORS = new Set([
  "access_denied",
  "expired_token",
  "invalid_grant",
  "invalid_request",
  "invalid_client",
  "unauthorized_client",
]);

/**
 * How long to let a racing winner finish writing credentials.json. A fixed
 * cutoff on purpose: polling until the device code's own deadline instead
 * (the obvious "more correct" alternative) would hang a genuinely invalid
 * code for up to the full 30-minute lifetime, trading a cosmetic error
 * message for a wedged command. 300ms covers a local file write that
 * follows an already-returned HTTP response with wide margin; past it the
 * loser just prints a confusing-but-recoverable failure that its next
 * command clears.
 */
const RACE_GRACE_MS = 300;

/**
 * One token-exchange attempt. True = logged in; false = keep polling.
 * Prints nothing: the watcher shares this path and must stay silent.
 */
async function exchangePendingLogin(pending) {
  const before = storedCredentials()?.bearer;
  const res = await fetch(`${pending.host}/api/auth/device/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      // This request MINTS the session, and better-auth stamps the row's
      // userAgent from it — so this header is what the Account page shows
      // next to the agent session the user is about to approve. The
      // telemetry header is deliberately absent: a session label is not
      // observability.
      "User-Agent": clientHeaders()["User-Agent"],
    },
    body: JSON.stringify({
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      device_code: pending.device_code,
      client_id: "appato-cli",
    }),
  });
  if (res.ok) {
    const token = /** @type {any} */ (await res.json());
    // Device-flow session token, sent as Authorization: Bearer.
    const cred = { host: pending.host, bearer: token.access_token };
    mkdirSync(CRED_DIR, { recursive: true });
    writeFileSync(CRED_FILE, JSON.stringify(cred, null, 2), { mode: 0o600 });
    rmPendingLogin();
    return true;
  }
  const body = /** @type {any} */ (await res.json().catch(() => ({})));
  if (body.error === "authorization_pending" || body.error === "slow_down") return false;
  if (!TERMINAL_LOGIN_ERRORS.has(body.error)) return false;
  rmPendingLogin();
  // A device code is single-use, and the watcher polls alongside whatever the
  // agent runs — so the loser of that race sees a terminal error for a login
  // that in fact succeeded. A bearer that CHANGED underneath us is that race
  // and nothing else. Merely having credentials proves nothing: someone
  // signed in as A who denies a login as B still has A's, and reporting that
  // as success would announce the wrong identity for a login that failed.
  const won = () => {
    const after = storedCredentials()?.bearer;
    return Boolean(after) && after !== before;
  };
  // The winner writes credentials.json only after ITS round trip returns, so
  // the loser's error can arrive first. `invalid_grant` is the one error a
  // consumed code produces, so it's the only one worth waiting out; a denial
  // or an expiry has no winner to wait for.
  if (won()) return true;
  if (body.error === "invalid_grant") {
    await sleep(RACE_GRACE_MS);
    if (won()) return true;
  }
  // `loginError` carries the RFC 8628 reason past the message, because one of
  // them — expired_token — is recoverable by minting another code rather than
  // a failure to report (pollLogin).
  const err = /** @type {Error & { loginError?: string }} */ (
    new Error(`login failed: ${body.error || res.status}`)
  );
  if (typeof body.error === "string") err.loginError = body.error;
  throw err;
}

function readPendingLogin() {
  try {
    const p = JSON.parse(readFileSync(PENDING_FILE, "utf8"));
    if (p.device_code && p.expires_at > Date.now()) return p;
  } catch {
    // no pending login
  }
  return null;
}

function rmPendingLogin() {
  try {
    unlinkSync(PENDING_FILE);
  } catch {
    // already gone
  }
}

/**
 * Sign out here AND on the server. The stored bearer is an agent session
 * (docs/SECURITY.md "Agent sessions"): deleting the file alone would leave it
 * alive for its full 30-day idle window with nothing on this machine able to
 * revoke it, so the revocation goes first — the local copy is the only thing
 * that can authenticate it. An unreachable or unhappy server never blocks the
 * local half; it just changes what we say.
 */
async function logout() {
  const cred = storedCredentials();
  // No server-side sign-out while the ENVIRONMENT holds the sign-in — an
  // APPATO_TOKEN, or one a cloud environment attaches outside the session. An
  // egress proxy rewrites Authorization on every request there, so this POST
  // would end the environment's session — the one every other session there
  // shares — instead of the stored one.
  const shared = ENV_TOKEN ? "APPATO_TOKEN" : (await environmentSignIn()) ? "environment" : null;
  const revoked = cred && !shared ? await revokeSession(cred) : null;
  writeFileSync(CRED_FILE, "{}");
  rmPendingLogin();
  if (shared) {
    // credentials() still resolves it — without this line the next command
    // silently stays signed in.
    console.log(
      shared === "APPATO_TOKEN"
        ? "Cleared the stored sign-in. APPATO_TOKEN is still set in the environment and still signs this CLI in — unset it to sign out."
        : "Cleared the stored sign-in. This environment still signs this CLI in — remove its saved sign-in from the environment's settings to sign out.",
    );
    return;
  }
  if (cred && revoked === false) {
    console.log(
      `Logged out locally — the server session could not be revoked; revoke it under Account at ${cred.host}/settings`,
    );
    return;
  }
  console.log("Logged out.");
}

/** Best-effort server-side sign-out. The token is sent and never printed. */
async function revokeSession(cred) {
  try {
    const res = await fetch(`${cred.host}/api/auth/sign-out`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${cred.bearer}` },
      body: "{}",
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Usable credentials on disk, or null — the one "am I logged in?" answer. */
function storedCredentials() {
  try {
    const cred = JSON.parse(readFileSync(CRED_FILE, "utf8"));
    if (cred.bearer) return cred;
  } catch {
    // never logged in, or logged out (logout writes `{}`)
  }
  return null;
}

/** At most one pending-login completion per process — credentials() runs on
 * every request, so without this a command would re-POST an unapproved code
 * once per API call, and could even switch identity between two of them. */
let pendingSettled = false;

/** Memoized ambient probe — one `/api/me` per process, negative answer
 * included, because an environment that attaches no sign-in would otherwise
 * pay a round trip per API call. */
let ambient;

/**
 * Does this ENVIRONMENT answer for us? A cloud agent environment can attach a
 * saved sign-in to our requests after they leave the session (a Claude Code
 * network secret), so the credential is never readable here — the only way to
 * find out is to ask with no Authorization header of our own and see whether
 * the platform knows who we are. Returns a credential with a null bearer (the
 * environment supplies it) or null.
 */
function environmentSignIn() {
  ambient ??= (async () => {
    try {
      const headers = new Headers({ "Content-Type": "application/json" });
      for (const [k, v] of Object.entries(clientHeaders())) headers.set(k, v);
      const res = await fetch(`${DEFAULT_HOST}/api/me`, { headers });
      if (!res.ok) return null;
      return { host: DEFAULT_HOST, bearer: null, source: "environment" };
    } catch {
      return null;
    }
  })();
  return ambient;
}

/**
 * Credentials for this command, and the one place a sign-in is resolved.
 * Three sources, most specific first: `APPATO_TOKEN`, the stored login, and
 * the environment itself.
 *
 * `APPATO_TOKEN` wins outright — ahead of a pending login and ahead of the
 * credentials file — because the environment holding a token is a deliberate
 * act by whoever provisioned the session, and a device login started inside it
 * would otherwise switch identity mid-session. A pending login is therefore
 * NOT exchanged while it is set. Otherwise a pending device login is completed
 * FIRST: the stored bearer is a session token that expires, and the
 * skill promises "run any appato command and it completes the login", so a
 * stale bearer must not shadow the identity the user just approved. A hard
 * failure falls through to whatever is stored rather than breaking a command
 * that would otherwise have worked. Nothing local at all is the shared-sign-in
 * case (docs/SECURITY.md AG9): one probe decides it.
 */
async function credentials() {
  if (ENV_TOKEN) return { host: DEFAULT_HOST, bearer: ENV_TOKEN, source: "APPATO_TOKEN" };
  const pending = pendingSettled ? null : readPendingLogin();
  if (pending) {
    pendingSettled = true;
    if (await exchangePendingLogin(pending).catch(() => false)) console.log("Logged in.");
  }
  const stored = storedCredentials();
  if (stored) return { ...stored, source: "login" };
  const environment = await environmentSignIn();
  if (environment) return environment;
  if (pending) {
    throw new Error(
      `login pending approval — approve at ${pending.verify_url} then retry this command`,
    );
  }
  throw new Error(
    "not logged in — run: appato login (a coding agent: appato login --no-wait, give the user the link, and keep building — appato guide has the workflow)",
  );
}

/**
 * A request authenticated with an explicit credential and NO client-side
 * version gate. Only the login watcher uses it, for both reasons: it holds
 * its own credentials (so nothing on that path can re-enter the printing
 * credentials()), and a background observer must never be silenced by a
 * minimum-version bump it can do nothing about — the plugin ships its own
 * CLI copy, which goes stale whenever the user hasn't updated the plugin.
 */
function rawApiFetch(cred, path, options = {}) {
  const headers = new Headers(options.headers);
  if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  // No bearer = the environment attaches one on the way out (see
  // environmentSignIn); sending an empty header would only refuse ourselves.
  if (cred.bearer) headers.set("Authorization", `Bearer ${cred.bearer}`);
  // Best-effort client telemetry (agent/OS/plan self-description) on every
  // request — never collides with caller headers, so set unconditionally.
  for (const [k, v] of Object.entries(clientHeaders())) headers.set(k, v);
  return fetch(`${cred.host}${path}`, { ...options, headers });
}

async function apiFetch(path, options = {}) {
  const res = await rawApiFetch(await credentials(), path, options);
  checkCliVersion(res);
  return res;
}

function checkCliVersion(res) {
  const min = res.headers.get("x-appato-cli-min");
  const latest = res.headers.get("x-appato-cli-latest");
  const build = res.headers.get("x-appato-cli-build");
  if (min && semverLt(VERSION, min)) {
    throw new Error(
      `this CLI (v${VERSION}) is too old (server requires v${min}). ` +
        "Run: appato upgrade — then retry the command.",
    );
  }
  /** @type {string | null} */
  let behind = null;
  if (latest && semverLt(VERSION, latest)) {
    behind = `appato v${latest} available (you have v${VERSION})`;
  } else if (build && build !== BUILD) {
    // Same VERSION, different bytes: the case a semver comparison cannot see.
    // Commands get ADDED without a contract change, and a month-old install
    // then reads as current — the agent probes for a command, doesn't
    // find it, and concludes the feature doesn't exist. So the stamp is
    // compared for INEQUALITY, not order: hashes have no order, and "not the
    // build we serve" is the honest thing to say. That does nudge a dev
    // running an unreleased local build; a one-line stderr note is the right
    // price for the agent case.
    behind = `appato ${VERSION}+${build} is deployed (you have ${VERSION}+${BUILD})`;
  }
  if (behind) console.error(`⬆ ${behind} — run: appato upgrade`);
}

function semverLt(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) < (pb[i] || 0)) return true;
    if ((pa[i] || 0) > (pb[i] || 0)) return false;
  }
  return false;
}

/** The signed-in identity, or null when the server refused it. `request`
 * selects the version gate: apiFetch for commands, rawApiFetch for the
 * watcher's probe. */
async function fetchMe(request = apiFetch) {
  const res = await request("/api/me");
  if (!res.ok) return null;
  return /** @type {AuthContext} */ (await res.json());
}

/** How each credential source reads to a human. WHERE the sign-in came from
 * is the thing a person needs when they go to change or revoke it. */
const SOURCE_LINE = {
  login: "Signed in with appato login (~/.appato/credentials.json)",
  APPATO_TOKEN: "Signed in through APPATO_TOKEN in the environment",
  environment: "Signed in by this environment (a sign-in attached outside this session)",
};

/** The server refused our credential — named as the credential actually in
 * play. `appato login` is the fix only for a credential that CAME from appato
 * login; the other two live outside this machine's HOME, a device flow would
 * not replace them, and the agent would loop on it. */
function unauthorized(source) {
  const replace = `create a new saved sign-in at ${DEFAULT_HOST}/settings`;
  if (source === "APPATO_TOKEN") {
    return new Error(
      `unauthorized — the APPATO_TOKEN in the environment was rejected (expired or revoked); ${replace} and replace it, or unset it`,
    );
  }
  if (source === "environment") {
    return new Error(
      `unauthorized — the sign-in this environment attaches was rejected (expired or revoked); ${replace} and replace it in the environment's settings`,
    );
  }
  return new Error("unauthorized — run: appato login");
}

async function whoami() {
  const cred = await credentials();
  const me = await fetchMe();
  if (!me) throw unauthorized(cred.source);
  console.log(`${me.user.email} (orgs: ${me.orgs.map((o) => o.slug).join(", ") || "none"})`);
  console.log(SOURCE_LINE[cred.source]);
  emit("APPATO_WHOAMI", {
    user: me.user.email,
    orgs: me.orgs.map((o) => o.slug).join(","),
    source: cred.source,
  });
}

/**
 * The workspace a command acts in when there is no checkout to read it from.
 * In order: the explicit `--org` flag, a local manifest that already names one
 * (create adopting a directory), `APPATO_ORG`, then the caller's ONLY
 * workspace. Several and none of those — the CLI refuses rather than picking:
 * a wrong guess builds in the wrong company, and the agent can ask.
 */
async function resolveOrg(orgFlag, manifestOrg) {
  const named = orgFlag || manifestOrg || process.env.APPATO_ORG;
  if (named) return named;
  const me = await fetchMe();
  if (!me) throw unauthorized((await credentials()).source);
  const slugs = me.orgs.map((o) => o.slug);
  if (slugs.length === 1) return slugs[0];
  if (slugs.length === 0) {
    throw new Error("you're not in an org yet — create one at " + DEFAULT_HOST);
  }
  // Coded so an agent can parse the list off the APPATO_ERROR line main.mjs
  // emits — the same code the server answers a slug-less request with.
  const err = /** @type {Error & { apiCode?: string }} */ (
    new Error(
      `you belong to several workspaces (${slugs.join(", ")}) — pass --org <slug> or set APPATO_ORG`,
    )
  );
  err.apiCode = "org_required";
  throw err;
}

/**
 * Best-effort browser open. A missing opener (headless Linux, minimal
 * containers, bare WSL have no xdg-open) surfaces as an asynchronous
 * `error` EVENT, not a throw — unhandled, it kills the process right after
 * the approval URL is printed and before `--no-wait` emits its machine
 * line. The listener is what actually makes this optional; the try/catch
 * only covers a synchronous spawn refusal.
 */
function tryOpen(url) {
  const cmd =
    process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
  try {
    const child = spawn(cmd, [url], { stdio: "ignore", detached: true });
    child.on("error", () => {});
    child.unref();
  } catch {
    // same outcome — the user opens the printed URL manually
  }
}

// ---------------------------------------------------------------------------
// cli/src/anchor.mjs

/**
 * Walk /versions pages newest-first (the same loop as `history --all`),
 * handing each page to `onPage`. The first page that returns anything but
 * undefined stops the walk and supplies the answer, so the common case costs
 * one page. Returns null when the pages run out.
 */
async function walkVersions(org, app, onPage) {
  let cursor = 0;
  do {
    const res = await apiFetch(
      `/api/apps/${org}/${app}/versions${cursor ? `?before=${cursor}` : ""}`,
    );
    const body = /** @type {Wire<VersionsPage>} */ (await res.json());
    if (!res.ok) throw apiResponseError(res, body, `couldn't read versions (${res.status})`);
    const answer = onPage(body.versions);
    if (answer !== undefined) return answer;
    cursor = body.nextBefore ?? 0;
  } while (cursor);
  return null;
}

/**
 * The pushed version whose content sha matches. A `clone --version` checkout
 * can sit beyond the newest page (docs/CODE.md "The CLI workflow"), and
 * matching only page one misread it as unpushed local edits. Returns the
 * version row, or null when no version matches.
 */
async function findVersionBySha(org, app, sha) {
  return walkVersions(org, app, (versions) => versions.find((v) => v.sha === sha));
}

/**
 * Every version newer than `base`, newest first — what landed while this
 * checkout was being worked on. Pages are newest-first, so the first row at
 * or below `base` ends the walk.
 */
async function versionsSince(org, app, base, limit = 11) {
  const out = [];
  await walkVersions(org, app, (versions) => {
    for (const v of versions) {
      // `limit` bounds the walk: a checkout started from v0 of a long-lived
      // app would otherwise page through its entire history to print ten rows.
      if (v.id <= base || out.length >= limit) return out;
      out.push(v);
    }
    return undefined;
  });
  return out;
}

/** One version's manifest (paths + hashes), its schedules, its public list and
 *  its python block — the wire the Code tab and `clone --version` already
 *  read. `verb` names the operation in the error. */
async function fetchVersionFiles(org, app, version, verb) {
  const res = await apiFetch(`/api/apps/${org}/${app}/versions/${version}/files`);
  const body = /** @type {Wire<VersionFiles>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `${verb} failed (${res.status})`);
  return body;
}

/**
 * What appato.json may hold (docs/SYNC.md S41): the folder's identity, and the
 * config that rides every version. Nothing the platform owns lives here — a
 * copy of it would be either ignored by push or overwritten by sync, and an
 * agent can't tell which from the file. The value names where such a key
 * lives instead.
 */
const MANIFEST_KEYS = new Set(["org", "app", "crons", "public", "python"]);
const LIVES_ELSEWHERE = {
  title: 'the title lives on the platform: `appato describe --title "..."` sets it',
  description:
    'the description lives on the platform: `appato describe --description "..."` sets it',
  email: "email is switched on with `appato email enable` and read with `appato email status`",
};

/**
 * A manifest's versioned config, `crons` and `public` ([] when absent) and
 * `python` (null when absent), after refusing anything push or sync would
 * misread. Both lists are replace-all, so a misspelled key would be stated as
 * "delete every schedule" and a value that isn't a list as "nothing is public"
 * — refused here, before any request. The python block is judged whole by the
 * platform (docs/PYTHON.md PY3); only its shape is checked here.
 */
function versionedConfig(manifest) {
  for (const key of Object.keys(manifest)) {
    if (MANIFEST_KEYS.has(key)) continue;
    const hint = LIVES_ELSEWHERE[key] ? ` — ${LIVES_ELSEWHERE[key]}` : "";
    throw new Error(
      `appato.json has an unknown key "${key}"${hint}. It holds only org, app, crons, public and python; remove the key and run the command again.`,
    );
  }
  for (const key of ["crons", "public"]) {
    if (manifest[key] !== undefined && !Array.isArray(manifest[key])) {
      throw new Error(`appato.json: "${key}" must be a list, e.g. "${key}": []`);
    }
  }
  const crons = manifest.crons ?? [];
  const bad = crons.find((c) => typeof c?.name !== "string" || typeof c?.schedule !== "string");
  if (bad !== undefined) {
    throw new Error(
      `appato.json: every "crons" entry needs a "name" and a "schedule" string (got ${JSON.stringify(bad)})`,
    );
  }
  const python = manifest.python;
  if (
    python !== undefined &&
    (typeof python !== "object" || python === null || Array.isArray(python))
  ) {
    throw new Error(
      `appato.json: "python" must be an object, e.g. "python": { "version": "3.12" }`,
    );
  }
  return { crons, public: manifest.public ?? [], python: python ?? null };
}

/** appConfig() plus its checked versioned config — for every command that
 * reads or writes `crons`/`public`/`python` (push, sync, status). */
function checkout() {
  const { org, app, root, ...manifest } = appConfig();
  return { org, app, root, ...versionedConfig({ org, app, ...manifest }) };
}

/**
 * The schedule entries as the platform stores them, so a local spelling that
 * differs only in whitespace or key order never reads as a change.
 * @twin normalize-crons
 */
function normalizeCrons(raw) {
  return raw.map((c) => ({
    name: c.name,
    schedule: c.schedule.trim(),
    ...(c.tz ? { tz: c.tz } : {}),
    ...(c.path ? { path: c.path } : {}),
  }));
}

/** Write appato.json whole: identity, then each list only when non-empty, then
 *  the python block only when there is one. */
function writeManifest(root, org, app, { crons, public: publicPaths, python }) {
  const manifest = {
    org,
    app,
    ...(crons.length ? { crons } : {}),
    ...(publicPaths.length ? { public: publicPaths } : {}),
    ...(python ? { python } : {}),
  };
  writeFileSync(join(root, "appato.json"), JSON.stringify(manifest, null, 2) + "\n");
}

/** Nearest ancestor directory (including cwd) containing appato.json. */
function findAppRoot(from = process.cwd()) {
  let dir = from;
  while (true) {
    if (existsSync(join(dir, "appato.json"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function appConfig() {
  const root = findAppRoot();
  if (!root) {
    throw new Error(
      "not inside an appato app (no appato.json here or above) — " +
        "run `appato status` to see your org's apps, `appato clone <slug>` to check one out, " +
        "or `appato create <slug>` to start a new one",
    );
  }
  const config = JSON.parse(readFileSync(join(root, "appato.json"), "utf8"));
  return { ...config, root };
}

/**
 * Which app an INSPECTION command should look at: `--app org/slug` names one
 * explicitly, so tooling that deliberately lives outside a checkout doesn't
 * have to `cd` into one; with no flag it's the surrounding checkout, exactly
 * as before. Only commands that never touch the checkout or its manifest may
 * use this — `root` is null for an explicit target, so anything reading local
 * files still has to go through appConfig() and say what it needs.
 */
function appTarget(args = []) {
  if (!args.includes("--app")) return appConfig();
  const target = flagValue(args, "--app") ?? "";
  const [org, app, ...extra] = target.split("/");
  if (!org || !app || extra.length > 0) {
    throw new Error(`--app expects org/slug (got ${JSON.stringify(target)})`);
  }
  return { org, app, root: null };
}

/** Immediate child directories of `base` that are app checkouts. */
function scanChildApps(base) {
  const out = [];
  for (const entry of readdirSync(base)) {
    if (entry.startsWith(".") || IGNORE.has(entry)) continue;
    const manifest = join(base, entry, "appato.json");
    try {
      if (!statSync(join(base, entry)).isDirectory() || !existsSync(manifest)) continue;
      const m = JSON.parse(readFileSync(manifest, "utf8"));
      if (m.org && m.app) out.push({ org: m.org, app: m.app, dir: entry });
    } catch {
      // unreadable entry — not a checkout
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// cli/src/agentdocs.mjs

/**
 * Agent instructions written into every app directory by `create` and `clone`.
 *
 * The agent guide (docs/agent/guide.md, shipped as the plugin skill and at
 * appato.com/docs) only reaches an agent that loaded the plugin or went looking.
 * This file reaches every agent that opens the folder — a cloud session with no
 * plugin, Codex, anything that reads AGENTS.md — and it is the one place a
 * permission classifier that reads project instructions can learn what
 * `appato push` is. Keep its rules in step with the guide's "Pushing is part of
 * the request" section: the two must never disagree about what needs the
 * person's go-ahead.
 *
 * Both files are local tooling: config.mjs IGNORE keeps them out of every
 * push, and they are written only when missing, so a person's edits (or their
 * own CLAUDE.md) are never overwritten.
 */
const AGENTS_MD = `# This folder is an Appato app

Appato (https://appato.com) hosts this app for the workspace named in
\`appato.json\`. You change the app by editing these files and running the
\`appato\` CLI.

- **Appato is the source of truth, not Git.** Every \`appato push\` stores an
  immutable version on the server, and \`appato history\` lists them. This app
  has no branches and no pull requests. If the folder sits inside a Git
  repository, committing it is optional and separate from saving.
- **Saving is \`appato push -m "<summary>"\`.** This app was created to run on
  Appato, so push after each finished change without asking first, then report
  the URL and version the command prints.
- **Layout.** \`client/\` is the browser half and every \`.html\` in it is a
  page; \`public/\` holds files served as they are; \`shared/\` is code both
  halves import; everything else is server code, starting at \`index.ts\`.
  \`appato guide conventions\` has the rules.
- **Check what you pushed before you report it.** The platform deploys a push
  whose build found type errors or unawaited promises, so fix every warning
  your change caused (the push prints them; \`warnings=\` on its
  \`APPATO_DEPLOYED\` line counts them all) and push again. Leave the app's
  older warnings unless the user asks, and say how many remain. Call each
  server route you changed with \`appato request <path>\`, and run
  \`appato logs --errors\` to see that the new version logged none. List the
  pages and GET routes that must keep working in \`appato.checks.json\`
  (\`["/", "/api/items"]\`): every push calls them and \`checks_failed=\`
  counts the ones that broke. List only GET paths that change nothing, send
  nothing and call no expensive API: every push calls them.
- **A push is reversible.** A failed deploy leaves the last good version
  serving, and \`appato rollback <version>\` restores any earlier one.
- **The app is internal.** Only signed-in workspace members the app's access
  policy allows can open it. Opening paths to the internet takes both a
  \`public\` list in \`appato.json\` and \`appato access public\`, which needs
  a workspace admin's sign-in. Do it only when the user asked for a public
  app.
- **Run \`appato sync\` before editing** so you work on the latest version.
  Sync merges and discards nothing. If a push is refused because someone else
  pushed first, run \`appato sync\`, re-read what it merged, and push again.
- **Work that isn't the app goes in \`_dev/\`**: scripts in any language, data
  prep, analysis, research notes, tests. \`appato push\` saves \`_dev/\` with
  every version; the platform never builds or serves it. Never put this work
  in \`public/\` (everything there is served), elsewhere in the app (it is sent
  to the build and checked as server code), or only on this machine (a
  sandbox's disk disappears). If \`_dev/\` exists, read \`_dev/README.md\` before
  recomputing anything, and keep it current. A file over 25 MiB goes to
  \`appato files put <path> _dev/<name> --scope internal\`. \`appato guide
  scratch\` has the details.
- **Ask the person first** before \`appato trash\`, \`appato delete\`,
  \`appato domain buy\`, \`--force\` on push or sync (each discards one side's
  work), any \`appato data\` or \`appato files\` command that changes or
  deletes stored data they did not ask you to change, and anything that would
  make the app public.
- **\`appato guide\`** prints the full agent guide offline, and
  \`appato guide <topic>\` one platform feature: storage, files, schedules,
  email, scratch work, and the app conventions. \`appato sdk\` is the API reference. The
  same text is at https://appato.com/docs/guide.md

No \`appato\` command? Download https://appato.com/cli/appato.mjs to a temporary
folder, run \`node <that file> install\`, then \`appato login --no-wait\` and give
the person the approval link and code it prints. Those are separate commands on
purpose: never pipe a download into a shell. If \`APPATO_TOKEN\` is set in the
environment, the CLI is already signed in.

Permission prompts on \`appato\` commands are the person's to settle:
https://github.com/appato-public/appato-plugin/blob/main/PERMISSIONS.md

Appato never uploads this file or \`CLAUDE.md\`, and writes them only when they
are missing, so edit them freely.
`;

/**
 * Claude Code reads a bare AGENTS.md only when no CLAUDE.md sits in the working
 * directory or above it — and an app folder is usually a subdirectory of a
 * repository that has one. A CLAUDE.md beside it loads on demand whenever
 * Claude touches a file here, so the import is what makes the rules reliable.
 */
const CLAUDE_MD = "@AGENTS.md\n";

/** Write whichever of the two files is missing; returns the names written. */
function writeAgentDocs(dir) {
  const written = [];
  for (const [name, content] of [
    ["AGENTS.md", AGENTS_MD],
    ["CLAUDE.md", CLAUDE_MD],
  ]) {
    const path = join(dir, name);
    if (existsSync(path)) continue;
    writeFileSync(path, content);
    written.push(name);
  }
  return written;
}

// ---------------------------------------------------------------------------
// cli/src/base.mjs

/**
 * `.appato/base.json` — the version a checkout STARTED from, and the one
 * piece of state the CLI keeps on disk (docs/SYNC.md S38). It cannot be
 * derived: the moment a file is edited the local set hash matches no pushed
 * version, yet "which version did this work start from" is exactly what the
 * push fence (S2) and the three-way merge need. `.appato` is in IGNORE and
 * collectFiles skips dot-directories, so none of this can reach a version.
 */
const BASE_DIR = ".appato";
const MERGE_DIR = "merge";

/** The appato.json fields that merge as whole values, as conflict keys. */
const CRONS_KEY = "appato.json#crons";
const PUBLIC_KEY = "appato.json#public";
const PYTHON_KEY = "appato.json#python";

function basePath(root) {
  return join(root, BASE_DIR, "base.json");
}

/**
 * The recorded starting version and the conflict fingerprints sync left
 * behind, or null when there is no usable record. A record naming a
 * DIFFERENT app is no record at all: a checkout copied to another app must
 * not inherit its source's base.
 */
function readBase(root, org, app) {
  try {
    const raw = JSON.parse(readFileSync(basePath(root), "utf8"));
    if (raw?.app !== `${org}/${app}`) return null;
    if (!Number.isInteger(raw.version) || raw.version < 0) return null;
    return { version: raw.version, conflicts: raw.conflicts ?? {} };
  } catch {
    // missing or unparsable — the same answer as "no record"
    return null;
  }
}

function writeBase(root, org, app, version, conflicts = {}) {
  mkdirSync(join(root, BASE_DIR), { recursive: true });
  writeFileSync(
    basePath(root),
    JSON.stringify({
      app: `${org}/${app}`,
      version,
      ...(Object.keys(conflicts).length ? { conflicts } : {}),
    }) + "\n",
  );
}

/** Drop the other side's parked copies once a merge is settled. Best effort:
 *  some sandboxes forbid deletes, and a leftover directory is inert. */
function clearMerge(root) {
  try {
    rmSync(join(root, BASE_DIR, MERGE_DIR), { recursive: true, force: true });
  } catch {
    // a leftover merge directory is harmless — never fail a command over it
  }
}

/** Where sync parks one side of a conflicted path, relative to the app root. */
function mergeCopy(side, path) {
  return `${BASE_DIR}/${MERGE_DIR}/${side}/${path}`;
}

/**
 * The version this checkout started from: the record when there is one,
 * otherwise the pushed version the local bytes still match exactly (a
 * checkout made before the record existed, or one nobody has edited).
 * null = genuinely unknown — local edits with no record.
 */
async function startingVersion(root, org, app, localSha) {
  const recorded = readBase(root, org, app);
  if (recorded) return recorded.version;
  const man = await fetchManifest(org, app);
  if (man.version === 0) return 0;
  const match = await findVersionBySha(org, app, localSha);
  return match ? match.id : null;
}

/** Each conflict key's CURRENT fingerprint: a file's local sha256 (absent =
 *  undefined), and the sha256 of the local JSON for the whole-value fields. */
function conflictFingerprints(localHashes, crons, publicPaths, python) {
  return {
    ...localHashes,
    [CRONS_KEY]: sha256Hex(JSON.stringify(crons ?? [])),
    [PUBLIC_KEY]: sha256Hex(JSON.stringify(publicPaths ?? [])),
    [PYTHON_KEY]: sha256Hex(JSON.stringify(python ?? null)),
  };
}

/**
 * The appato.json keys whose value differs between two configs (`{crons,
 * public, python}`), named as the conflict keys above — what status lists beside the
 * changed files. Schedules compare as the platform stores them.
 */
function configChanges(a, b) {
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  return [
    ...(same(normalizeCrons(a.crons), normalizeCrons(b.crons)) ? [] : [CRONS_KEY]),
    ...(same(a.public, b.public) ? [] : [PUBLIC_KEY]),
    ...(same(a.python ?? null, b.python ?? null) ? [] : [PYTHON_KEY]),
  ];
}

/**
 * Which recorded conflicts are still unresolved. A conflict is resolved the
 * moment its key's current fingerprint differs from the "ours" value sync
 * recorded — the agent edited, removed, or restored it after being told.
 * There is nothing to mark and nothing to clear.
 */
function unresolvedConflicts(conflicts, fingerprints) {
  return Object.keys(conflicts).filter((key) => (fingerprints[key] ?? null) === conflicts[key]);
}

// ---------------------------------------------------------------------------
// cli/src/starter.mjs

/**
 * The few files `appato create` writes into a FRESH app directory — never one
 * that already holds anything, so adopting a checkout writes none of them.
 * Agents copy what is already in the folder, so the starter is the layout and
 * the habits `appato guide conventions` teaches, in code: a route that asks
 * who the caller is, a wire type in shared/ both halves import, a page that
 * calls the route, and the checks every push runs (cli/src/checks.mjs).
 * builder/test/e2e.ts builds it and expects no warnings.
 *
 * One quoted string per line: build-cli strips and refuses `export` at the
 * start of a line, and an app's code is full of them.
 */
function starterFiles(title) {
  const html = escapeHtml(title);
  return {
    "index.ts": lines(
      'import { requireUser } from "appato:server";',
      'import type { Greeting } from "./shared/api.ts";',
      "",
      "export default {",
      "  async fetch(request: Request): Promise<Response> {",
      "    const user = requireUser(request);",
      "    const { pathname } = new URL(request.url);",
      '    if (request.method === "GET" && pathname === "/api/greeting") {',
      "      const greeting: Greeting = { name: user.name };",
      "      return Response.json(greeting);",
      "    }",
      '    return new Response("Not found", { status: 404 });',
      "  },",
      "};",
    ),
    "shared/api.ts": lines(
      "/** What GET /api/greeting answers: the server builds it, the page reads it. */",
      "export interface Greeting {",
      "  name: string;",
      "}",
    ),
    "client/index.html": lines(
      "<!doctype html>",
      '<html lang="en">',
      "  <head>",
      '    <meta charset="utf-8" />',
      '    <meta name="viewport" content="width=device-width, initial-scale=1" />',
      `    <title>${html}</title>`,
      "  </head>",
      "  <body>",
      `    <h1>${html}</h1>`,
      '    <p id="greeting"></p>',
      '    <script type="module" src="./main.ts"></script>',
      "  </body>",
      "</html>",
    ),
    "client/main.ts": lines(
      'import type { Greeting } from "../shared/api.ts";',
      "",
      "async function main(): Promise<void> {",
      '  const res = await fetch("/api/greeting");',
      '  if (!res.ok) throw new Error("GET /api/greeting answered " + res.status);',
      "  const greeting: Greeting = await res.json();",
      '  document.getElementById("greeting")!.textContent = "Hello, " + greeting.name + ".";',
      "}",
      "",
      "void main();",
    ),
    "appato.checks.json": lines('["/", "/api/greeting"]'),
  };
}

function lines(...rows) {
  return rows.join("\n") + "\n";
}

function escapeHtml(text) {
  return text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
}

// ---------------------------------------------------------------------------
// cli/src/create.mjs

// @twin graphemes-cli-worker
function graphemes(s) {
  return [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)].map(
    (g) => g.segment,
  );
}

// @twin emoji-cli-worker
function isEmojiGrapheme(s) {
  return (
    /^[0-9#*]\ufe0f?\u20e3$/.test(s) || /\p{Extended_Pictographic}|\p{Emoji_Presentation}/u.test(s)
  );
}

/**
 * A checkout may be authored before its server app exists, or it may outlive
 * a deleted server app, or it may be copied from another checkout as a
 * starting point. Read the whole manifest so its declarations survive; create
 * rewrites the identity after the server accepts the new app. Returning null
 * keeps unrelated non-empty directories behind the existing refusal.
 */
function incomingManifest(dir) {
  const path = join(dir, "appato.json");
  if (!existsSync(path)) return null;
  try {
    const manifest = JSON.parse(readFileSync(path, "utf8"));
    return manifest && typeof manifest === "object" && !Array.isArray(manifest) ? manifest : null;
  } catch {
    return null;
  }
}

/** One line for whichever agent docs this checkout didn't already have. Stays
 * ahead of the APPATO_* line, which must remain the last line of stdout. */
function reportAgentDocs(written) {
  if (written.length === 0) return;
  console.log(
    `Wrote ${written.join(" and ")} — agent instructions for this folder (never uploaded).`,
  );
}

const USAGE =
  'usage: appato create <slug> --title "Human Title" --description "One or two sentences: what the app does and who it\'s for" [--emoji "📦"] [--label "Stock"] [--org <org>]';

async function create(args) {
  const positionals = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith("-"))
      i++; // skip flag and its value
    else positionals.push(args[i]);
  }
  const slug = positionals[0];
  const orgFlag = flagValue(args, "--org");
  if (!slug) throw new Error(USAGE);
  // Icon ingredients (docs/ICONS.md v3): --emoji takes 1–2 emoji in one string
  // (grapheme-split → emoji + optional secondEmoji); --label is one punchy
  // word. The server truncates the label authoritatively (≤8 graphemes), so
  // the CLI only warns there — but a NON-emoji --emoji must fail here: the
  // server deliberately swallows a bad icon (creation must not fail over
  // cosmetics) and 201s with the placeholder, so passing it through would
  // LOOK like success. This also catches a missing value, where flagValue
  // consumes the next flag.
  const emojiArg = flagValue(args, "--emoji");
  const label = flagValue(args, "--label");
  let emoji, secondEmoji;
  if (emojiArg) {
    const parts = graphemes(emojiArg.trim());
    if (parts.length < 1 || parts.length > 2 || !parts.every(isEmojiGrapheme)) {
      throw new Error(`--emoji must be one or two emoji, got ${JSON.stringify(emojiArg)}`);
    }
    emoji = parts[0];
    secondEmoji = parts[1];
  }
  if (label && graphemes(label).length > 8) {
    console.error(`! --label is ${graphemes(label).length} graphemes; the server truncates to 8`);
  }
  const inside = findAppRoot();
  let dir;
  /** @type {ReturnType<typeof incomingManifest>} */
  let localManifest = null;
  if (inside) {
    // Adopt the checkout without moving its files aside when the command
    // clearly targets this root: either its current manifest already names
    // the slug, or the directory was renamed to the requested slug after
    // being copied. From a nested source directory, "create" is still much
    // more likely to mean an accidental nested app.
    localManifest = inside === process.cwd() ? incomingManifest(inside) : null;
    if (!localManifest || (localManifest.app !== slug && basename(process.cwd()) !== slug)) {
      throw new Error(
        `already inside an appato app (${inside}) — apps don't nest; cd out and create it as a sibling`,
      );
    }
    dir = inside;
  } else {
    // Directory = bare app slug. If cwd is already named after the app (the
    // "mkdir first" habit), use it; otherwise create ./<slug>/.
    dir = basename(process.cwd()) === slug ? process.cwd() : join(process.cwd(), slug);
    if (dir !== process.cwd() && existsSync(dir) && readdirSync(dir).length > 0) {
      // An existing local manifest is a first-class create input. Preserve it
      // and the source in place; an unrelated non-empty directory remains an
      // unconditional refusal.
      localManifest = incomingManifest(dir);
      if (!localManifest) throw new Error(`./${slug}/ already exists and is not empty`);
    }
  }
  const title = flagValue(args, "--title");
  const description = flagValue(args, "--description");
  if (!title || !description) throw new Error(USAGE);
  // An adopted manifest keeps its schedules and public list — checked BEFORE
  // the app exists, so a key the first push would refuse never becomes an app.
  const adopted = versionedConfig(localManifest ?? {});
  const org = await resolveOrg(orgFlag, localManifest?.org);
  const res = await apiFetch("/api/apps", {
    method: "POST",
    body: JSON.stringify({
      slug,
      org,
      title,
      description,
      ...(emoji ? { emoji } : {}),
      ...(secondEmoji ? { secondEmoji } : {}),
      ...(label ? { label } : {}),
    }),
  });
  const body = /** @type {Wire<CreateApp>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `create failed (${res.status})`);
  // Only an empty directory gets the starter: anything already there is the
  // builder's, and the starter must never sit beside it or replace it.
  const fresh = !existsSync(dir) || readdirSync(dir).length === 0;
  mkdirSync(dir, { recursive: true });
  writeManifest(dir, body.org, body.slug, adopted);
  const starter = fresh ? starterFiles(title) : {};
  writeFiles(dir, starter);
  // A just-created app has no versions, so the checkout starts from 0 — the
  // first push names it and lands as v1 (docs/SYNC.md S38). True on both
  // paths: adopting an existing local checkout still creates a NEW app.
  writeBase(dir, body.org, body.slug, 0);
  const agentDocs = writeAgentDocs(dir);
  const rel = relative(process.cwd(), dir) || ".";
  console.log(
    `Created ${body.org}/${body.slug} — "${title}" in ${
      rel === "." ? "this directory" : `./${rel}/`
    }`,
  );
  if (localManifest) {
    console.log("Preserved the existing files and appato.json declarations.");
  }
  if (fresh) {
    console.log(
      `Wrote a starter to build on: ${Object.keys(starter).join(", ")} — change or delete any of it.`,
    );
  }
  console.log(`URL (after first push): ${body.url}`);
  reportAgentDocs(agentDocs);
  emit("APPATO_CREATED", { app: `${body.org}/${body.slug}`, dir: rel, url: body.url });
}

async function clone(args) {
  const positionals = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith("-")) i++;
    else positionals.push(args[i]);
  }
  const slug = positionals[0];
  const orgFlag = flagValue(args, "--org");
  // A specific past version (v12 or 12) instead of the latest — an immutable
  // snapshot (docs/CODE.md), materialized just like any checkout.
  const versionRaw = flagValue(args, "--version");
  // A bare `--version` reads as flag-absent to flagValue — refuse it rather
  // than silently cloning the latest, the wrong checkout with a success code.
  if (args.includes("--version") && versionRaw === undefined) {
    throw new Error("--version needs a value (e.g. --version 12)");
  }
  const version = versionRaw !== undefined ? Number(String(versionRaw).replace(/^v/, "")) : null;
  if (!slug) throw new Error("usage: appato clone <slug> [dir] [--org <org>] [--version <n>]");
  if (version !== null && (!Number.isInteger(version) || version < 1)) {
    throw new Error("--version must be a positive version number (e.g. 12 or v12)");
  }
  const inside = findAppRoot();
  if (inside) {
    throw new Error(`already inside an appato app (${inside}) — apps don't nest; cd out first`);
  }
  const org = await resolveOrg(orgFlag);

  // The shortcut is a latest-clone convenience only: an explicit --version
  // must still materialize (the side-by-side diff workflow, docs/CODE.md
  // "The CLI workflow") — the non-empty-dir guard below still protects the
  // target, so a duplicate destination fails loudly rather than silently.
  const existing = scanChildApps(process.cwd()).find((c) => c.org === org && c.app === slug);
  if (existing && version === null) {
    console.log(
      `${org}/${slug} is already checked out at ./${existing.dir}/ — cd in and run: appato sync`,
    );
    emit("APPATO_CLONED", { app: `${org}/${slug}`, dir: existing.dir, existing: true });
    return;
  }

  const dir = join(process.cwd(), positionals[1] || slug);
  if (existsSync(dir) && readdirSync(dir).length > 0) {
    throw new Error(`${relative(process.cwd(), dir)}/ already exists and is not empty`);
  }
  const stateRes = await apiFetch(`/api/apps/${org}/${slug}`);
  const state = /** @type {Wire<AppDetail>} */ (await stateRes.json());
  if (stateRes.status === 404) {
    throw new Error(
      `no app "${slug}" in ${org} — run \`appato status --all\` to list the org's apps`,
    );
  }
  if (!stateRes.ok) throw apiResponseError(stateRes, state, `clone failed (${stateRes.status})`);

  // The file set comes from a specific VERSION's manifest (--version) or the
  // latest one; either way contents come one raw fetch per path, addressed
  // by hash (race-free against a push landing mid-clone) — no endpoint
  // returns a full file set as JSON (docs/SYNC.md S33). The version checked
  // out is recorded as the checkout's starting point (S38), which is what
  // makes status say "behind", sync merge against the right base, and a push
  // from a stale clone refuse rather than overwrite.
  // Schedules and the public list come off the SAME version row as the files
  // (docs/CRON.md C1, docs/PUBLIC.md U2): that version's own, never the
  // deployed version's, or a later push ships one version's code under
  // another's schedules.
  const incoming = {};
  let config;
  let clonedVersion;
  let fileCount;
  if (version !== null) {
    // A walled or missing version surfaces the server's 404 message as-is.
    const fbody = await fetchVersionFiles(org, slug, version, "clone");
    Object.assign(
      incoming,
      await fetchFiles(
        org,
        slug,
        fbody.files.map((f) => ({ key: f.path, path: f.path, sha256: f.sha256 })),
      ),
    );
    config = { crons: fbody.crons, public: fbody.public, python: fbody.python ?? null };
    clonedVersion = version;
    fileCount = fbody.files.length;
  } else {
    // fetchManifest's no_versions branch answers an empty set for a new app;
    // "no such app" was already excluded above.
    const man = await fetchManifest(org, slug);
    Object.assign(
      incoming,
      await fetchFiles(
        org,
        slug,
        Object.entries(man.files).map(([path, sha256]) => ({ key: path, path, sha256 })),
      ),
    );
    config = { crons: man.crons, public: man.public, python: man.python ?? null };
    // The manifest's own version, not the state read's: a push landing
    // between the two reads would record a base older than the files cloned.
    clonedVersion = man.version;
    fileCount = Object.keys(man.files).length;
  }

  mkdirSync(dir, { recursive: true });
  writeFiles(dir, incoming);
  writeManifest(dir, org, slug, config);
  writeBase(dir, org, slug, clonedVersion);
  // After writeFiles: a cloned version that ships its OWN AGENTS.md/CLAUDE.md
  // keeps the server's copy, because writeAgentDocs only writes what's missing.
  const agentDocs = writeAgentDocs(dir);
  const rel = relative(process.cwd(), dir);
  console.log(
    clonedVersion > 0
      ? `Cloned ${org}/${slug} v${clonedVersion} (${fileCount} files) → ./${rel}/`
      : `Cloned ${org}/${slug} (no versions pushed yet) → ./${rel}/`,
  );
  // Earlier sessions' scripts and findings came back with the files: say so,
  // or the next thing this agent does is recompute them (docs/BUILD.md BLD34).
  const dev = devFiles(Object.keys(incoming));
  if (dev.length > 0) {
    console.log(
      `_dev/ has ${dev.length} file${dev.length === 1 ? "" : "s"} from earlier work (saved with the app, never built or served). ` +
        `Read ${devReadFirst(dev)} before recomputing anything.`,
    );
  }
  reportAgentDocs(agentDocs);
  emit("APPATO_CLONED", {
    app: `${org}/${slug}`,
    version: clonedVersion,
    dir: rel,
    url: state.url,
  });
}

// ---------------------------------------------------------------------------
// cli/src/versions.mjs

/**
 * Read one version WITHOUT checking it out (docs/CODE.md "The CLI workflow") —
 * the CLI half of the console's Code tab. No path: the version header, its
 * composition, and the file list. With a path: that file's bytes, on the same
 * `-o`/stdout posture as `files get`. Contents ride the existing /file wire
 * (SYNC.md S33) — no endpoint returns file bodies as JSON.
 */
async function show(args = []) {
  const { org, app } = appConfig();
  const json = args.includes("--json");
  const outPath = flagValue(args, "-o");
  const positionals = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "-o") i++;
    else if (a === "--json") continue;
    else if (a.startsWith("--")) throw new Error(`unknown flag ${a} — see: appato (usage)`);
    else positionals.push(a);
  }
  // `version` (v12 or 12) is optional and comes first; a lone non-numeric
  // positional is the path with the version left at "latest".
  /** @type {number | null} */
  let versionArg = null;
  let filePath;
  if (positionals[0] !== undefined && /^v?\d+$/.test(positionals[0])) {
    versionArg = Number(positionals[0].replace(/^v/, ""));
    filePath = positionals[1];
  } else {
    filePath = positionals[0];
  }

  // Metadata comes from walking /versions pages, same loop as `history --all`,
  // stopping early on a hit. When no version was named, the newest page's
  // first row IS the latest. A walled/missing version simply isn't found here
  // and the /files call below 404s with the server's message.
  let cursor = 0;
  let meta;
  do {
    const res = await apiFetch(
      `/api/apps/${org}/${app}/versions${cursor ? `?before=${cursor}` : ""}`,
    );
    const body = /** @type {Wire<VersionsPage>} */ (await res.json());
    if (!res.ok) throw apiResponseError(res, body, `show failed (${res.status})`);
    if (versionArg === null) {
      meta = body.versions[0];
      break;
    }
    meta = body.versions.find((v) => v.id === versionArg);
    if (meta) break;
    cursor = body.nextBefore ?? 0;
  } while (cursor);
  const id = versionArg ?? meta?.id;
  if (id == null) throw new Error(`no versions pushed yet — push one first: appato push -m "..."`);

  const res = await apiFetch(`/api/apps/${org}/${app}/versions/${id}/files`);
  const body = /** @type {Wire<VersionFiles>} */ (await res.json());
  // A walled or missing version surfaces the server's 404 message as-is.
  if (!res.ok) throw apiResponseError(res, body, `show failed (${res.status})`);

  if (filePath) {
    const entry = body.files.find((f) => f.path === filePath);
    if (!entry) throw new Error(`${filePath} not in v${id}`);
    // Dumping binary to a terminal is hostile — mirror `files get`.
    if (entry.binary && !outPath && process.stdout.isTTY) {
      throw new Error("won't write binary to a terminal — use -o <path> or pipe the output");
    }
    const buf = await fetchFile(org, app, filePath, entry.sha256);
    if (outPath) writeFileSync(outPath, buf);
    else process.stdout.write(buf);
    return;
  }

  if (json) {
    console.log(
      JSON.stringify({
        version: id,
        ...(meta?.message !== undefined ? { message: meta.message } : {}),
        ...(meta?.stats !== undefined ? { stats: meta.stats } : {}),
        files: body.files,
        crons: body.crons,
        public: body.public,
        ...(body.python ? { python: body.python } : {}),
        ...(body.diagnostics ? { diagnostics: body.diagnostics } : {}),
        ...(body.truncated !== undefined ? { truncated: body.truncated } : {}),
      }),
    );
    return;
  }

  const s = meta?.stats;
  console.log(`v${id}  ${meta ? ago(meta.createdAt) : ""}  ${meta?.message || "(no message)"}`);
  // Attribution (docs/CODE.md V9): who drove this push, when the server
  // recorded it — agent always, model when present. Absent for restores and
  // pre-feature versions.
  if (meta?.client) {
    console.log(`  via ${meta.client.agent}${meta.client.model ? ` · ${meta.client.model}` : ""}`);
  }
  if (s) {
    // Same "(partial)" rule as history: capped stats total only the first
    // STATS_MAX_CHANGED files, so the line is a floor.
    console.log(
      `  ${s.filesChanged} file${s.filesChanged === 1 ? "" : "s"} +${s.added} −${s.removed}${s.truncated ? " (partial)" : ""}`,
    );
    console.log(`  ${composition(s, body.files)}`);
  }
  // The version's own schedules (docs/CRON.md C1) — null/empty prints nothing.
  if (body.crons?.length) {
    for (const c of body.crons) {
      console.log(`  schedule: ${c.name}  ${c.schedule}${c.tz ? ` ${c.tz}` : ""}`);
    }
  }
  // The version's own public allowlist (docs/PUBLIC.md U2) — served only
  // while the app's policy is Public; empty prints nothing.
  for (const pattern of body.public) console.log(`  public: ${pattern}`);
  // The version's own python block (docs/PYTHON.md PY3), as written.
  if (body.python) console.log(`  python: ${JSON.stringify(body.python)}`);
  // What this version's build said (docs/CODE.md V10) — the errors that failed
  // it, or the warnings it deployed with. Printed exactly as the push printed
  // them; a version with no build and a clean build print nothing.
  if (body.diagnostics?.length) printDiagnostics(body.diagnostics, body.truncated);
  for (const f of body.files) {
    console.log(`${f.path}  ${formatBytes(f.bytes)}${f.binary ? "  [binary]" : ""}`);
  }
  emit("APPATO_SHOW", { app: `${org}/${app}`, version: id, files: body.files.length });
}

/**
 * A version's makeup for the show header — total source lines, each language's
 * share of them (from stats.loc), and asset weight (stats.assetBytes, with the
 * asset count taken from the file listing's binary flags). The console renders
 * the same three facts as a composition header (docs/CODE.md "The view").
 */
function composition(stats, files) {
  const loc = stats.loc ?? {};
  const total = Object.values(loc).reduce((a, b) => a + b, 0);
  const parts = [`${commas(total)} lines`];
  // Zero-line buckets (empty files) would print "NaN%" at total 0 and a
  // useless "0%" otherwise — skip them.
  for (const [lang, n] of Object.entries(loc).sort((a, b) => b[1] - a[1])) {
    if (n > 0) parts.push(`${lang} ${Math.round((n / total) * 100)}%`);
  }
  const assets = files.filter((f) => f.binary).length;
  if (assets > 0) {
    parts.push(`${assets} asset${assets === 1 ? "" : "s"}, ${formatBytes(stats.assetBytes)}`);
  }
  return parts.join(" · ");
}

/** Thousands separators, locale-independent (deterministic across machines). */
function commas(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

async function history(args = []) {
  const json = args.includes("--json");
  const all = args.includes("--all");
  const { org, app } = appConfig();
  // The server pages at 50 (nextBefore = the id cursor for the next older
  // page); --all walks the pages back to the first version.
  // The cursor strictly decreases, so this always terminates.
  const versions = [];
  let cursor = 0;
  let truncated = false;
  do {
    const res = await apiFetch(
      `/api/apps/${org}/${app}/versions${cursor ? `?before=${cursor}` : ""}`,
    );
    const body = /** @type {Wire<VersionsPage>} */ (await res.json());
    if (!res.ok) throw apiResponseError(res, body, `history failed (${res.status})`);
    versions.push(...body.versions);
    truncated = !all && !!body.nextBefore;
    cursor = all ? (body.nextBefore ?? 0) : 0;
  } while (cursor);
  if (json) {
    console.log(JSON.stringify(versions));
    return;
  }
  for (const v of versions) {
    const flag = v.deployStatus === "deployed" ? "✓" : v.deployStatus === "error" ? "✗" : "·";
    // Diffstat sub-line when the server stamped stats (docs/CODE.md V2);
    // skipped for null/undefined so older servers/versions render unchanged.
    // "(partial)" mirrors the console: capped stats cover only the first
    // STATS_MAX_CHANGED files, so the line totals are a floor, not exact.
    const s = v.stats;
    const diffstat = s
      ? `  ${s.filesChanged} file${s.filesChanged === 1 ? "" : "s"} +${s.added} −${s.removed}${s.truncated ? " (partial)" : ""}`
      : "";
    console.log(`${flag} v${v.id}  ${ago(v.createdAt)}  ${v.message || "(no message)"}${diffstat}`);
    if (v.details) console.log(`     ${v.details.replace(/\n/g, "\n     ")}`);
  }
  // Rollback accepts any version id, so older targets work either way —
  // this is a discovery hint only.
  if (truncated) {
    console.log(`… older versions exist — run: appato history --all`);
  }
}

async function rollback(args = []) {
  const { org, app } = appConfig();
  const raw = args.find((a) => /^v?\d+$/.test(a));
  const target = raw ? Number(raw.replace(/^v/, "")) : NaN;
  if (!Number.isInteger(target) || target < 1) {
    throw new Error("usage: appato rollback <version> — pick one from appato history");
  }
  const res = await apiFetch(`/api/apps/${org}/${app}/rollback`, {
    method: "POST",
    body: JSON.stringify({ version: target }),
  });
  const body = /** @type {Wire<Rollback>} */ (await res.json());
  if (res.status === 422) {
    console.error(
      `✗ created v${body.version} from v${target}, but deploy FAILED:\n  ${body.deployError}`,
    );
    console.error("The previously deployed version keeps serving.");
    emit("APPATO_DEPLOY_FAILED", {
      app: `${org}/${app}`,
      version: body.version,
      error: body.deployError,
    });
    process.exit(2);
  }
  if (!res.ok) throw apiResponseError(res, body, `rollback failed (${res.status})`);
  // `restored` is the version that authored the content — it differs from
  // the target when the target was itself a rollback (server resolves to
  // the origin so rollback chains never form).
  const restored = body.restored ?? target;
  const what = restored === target ? `v${target}` : `v${restored}'s code, via v${target}`;
  console.log(`✓ rolled back — v${body.version} now live (restored ${what}) → ${body.url}`);
  console.log(`Local files are now behind the new version; run: appato sync`);
  emit("APPATO_ROLLED_BACK", {
    app: `${org}/${app}`,
    version: body.version,
    restored,
    url: body.url,
  });
}

// ---------------------------------------------------------------------------
// cli/src/pushsync.mjs

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Blob PUTs in flight at once (docs/SYNC.md S16). Measured: one costs ~1.8 s,
 * nearly all of it fixed server time rather than bytes, so 200 new files sent
 * one after another took six minutes — overlapping them is the whole win. */
const BLOB_UPLOADS_IN_FLIGHT = 8;

/**
 * Upload `paths` as raw blob PUTs, a bounded number at a time, saying first
 * how much is going up — on stderr, so a push's stdout is what it always was.
 * Each file's bytes are read here, at upload time, and re-hashed against the
 * address the walk recorded (`binary[path]`), so no walk holds an app's assets
 * in memory and no push references bytes that moved. The first refusal stops
 * new uploads and is thrown, naming its file, once the ones already in flight
 * have settled; the caller pushes only after every upload succeeded.
 */
async function uploadBlobs(org, app, root, binary, paths) {
  if (paths.length === 0) return;
  const bytes = paths.reduce((n, path) => n + binary[path].bytes, 0);
  console.error(
    `uploading ${paths.length} file${paths.length === 1 ? "" : "s"} (${formatBytes(bytes)})…`,
  );
  await eachBounded(paths, BLOB_UPLOADS_IN_FLIGHT, async (path) => {
    // Read here, not during the walk: an app's assets can be hundreds of
    // megabytes, and holding them all to upload eight is pointless. The
    // re-hash is what makes that safe — the walk's address must still be the
    // file's address, or the push would reference bytes nobody uploaded.
    const content = readFileSync(join(root, path));
    if (sha256HexBytes(content) !== binary[path].sha256) {
      throw new Error(`${path} changed while pushing — run the command again`);
    }
    return putBlob(org, app, path, content);
  });
}

/** How many diagnostics of one phase are printed before the rest are counted.
 * The first few name the problem; a wall of them hides it. */
const DIAGNOSTICS_SHOWN = 10;

const PHASE_LABEL = {
  install: "Install",
  client: "Client",
  server: "Server",
  types: "Types",
  lint: "Lint",
  python: "Python",
};

const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`;
/** A duration that runs to minutes, as docs/PYTHON.md writes one: `41s`, `2m10s`. */
const span = (ms) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}s`;
};

/** `file:line:col` prefix, or nothing when the tool named no file. */
function diagnosticWhere(d) {
  if (!d.file) return "";
  const line = d.line === undefined ? "" : `:${d.line}`;
  const column = d.line !== undefined && d.column !== undefined ? `:${d.column}` : "";
  return `${d.file}${line}${column}  `;
}

/**
 * What the build said about the code (docs/BUILD.md), grouped by the phase
 * that said it: one count line, then the diagnostics themselves. Printed for a
 * failed build (where they ARE the error) and for a successful one (type
 * warnings are advisory, and silence would hide them).
 */
function printDiagnostics(diagnostics, truncated = 0, log = console.log) {
  const groups = new Map();
  for (const d of diagnostics ?? []) {
    const list = groups.get(d.source) ?? [];
    list.push(d);
    groups.set(d.source, list);
  }
  for (const [source, list] of groups) {
    const errors = list.filter((d) => d.severity === "error").length;
    const warnings = list.length - errors;
    const counts = [];
    if (errors) counts.push(`${errors} error${errors === 1 ? "" : "s"}`);
    if (warnings) counts.push(`${warnings} warning${warnings === 1 ? "" : "s"}`);
    log(`  ${PHASE_LABEL[source] ?? source}: ${counts.join(", ")}`);
    for (const d of list.slice(0, DIAGNOSTICS_SHOWN)) {
      log(`    ${diagnosticWhere(d)}${d.message}`);
    }
    if (list.length > DIAGNOSTICS_SHOWN) {
      log(`    …and ${list.length - DIAGNOSTICS_SHOWN} more`);
    }
  }
  if (truncated) log(`  …and ${truncated} the builder did not send`);
}

/** Addresses named on the push line before the rest are only counted. */
const ADDRESSES_SHOWN = 8;

/** The build line — what the container did, and how long each phase took —
 * then the scripts served by address, which the app's own HTML must name
 * (docs/BUILD.md BLD28). */
function printBuild(build) {
  if (build.reused) {
    console.log("  Reused the existing build");
  } else {
    const phases = ["install", "client", "server", "types"]
      .filter((phase) => typeof build.phases?.[phase] === "number")
      .map((phase) => `${phase} ${seconds(build.phases[phase])}`);
    const detail = phases.length ? ` (${phases.join(", ")})` : "";
    console.log(`  Built in ${seconds(build.phases?.total ?? 0)}${detail}`);
  }
  const scripts = build.scripts ?? [];
  if (scripts.length > 0) {
    const more =
      scripts.length > ADDRESSES_SHOWN ? `, …and ${scripts.length - ADDRESSES_SHOWN} more` : "";
    console.log(`  Served by address: ${scripts.slice(0, ADDRESSES_SHOWN).join(", ")}${more}`);
  }
  // docs/PYTHON.md PY6: what the Python half did, in the build's own words.
  if (build.python) {
    const { ran, buildMs, checkMs, functions } = build.python;
    const n = `${functions.length} function${functions.length === 1 ? "" : "s"}`;
    console.log(
      ran === "reused"
        ? `  Python: reused the existing build (${n})`
        : ran === "checked"
          ? `  Python: imports checked in ${seconds(checkMs)} (${n})`
          : `  Python: dependencies built in ${seconds(buildMs)}, imports checked in ${seconds(checkMs)} (${n})`,
    );
  }
}

/** The deploy's TOP-LEVEL phases, in the order they happen
 * (`deployTimingsSchema`). `buildStart`/`buildStore` sit inside `build` and
 * are deliberately not printed: they explain a slow build to us, not to the
 * person who pushed. */
const DEPLOY_PHASES = ["lookup", "build", "bundle", "bookmark", "assets", "script", "finish"];

/** A phase under this explains nothing and only makes the line longer. */
const PHASE_FLOOR_MS = 100;

/** How long `push` follows a deploy that is still building before it returns
 * (docs/PYTHON.md PY35); `--wait <seconds>` overrides it. */
const PY_PUSH_POLL_MAX_S = 540;
/** At most one progress line this often: an agent reads every line. */
const BUILDING_SAID_EVERY_MS = 30_000;

/** Where the push's wall clock actually went — one line, the total first. */
function printTimings(timings) {
  const parts = DEPLOY_PHASES.filter(
    (phase) => typeof timings[phase] === "number" && timings[phase] >= PHASE_FLOOR_MS,
  ).map((phase) => `${phase} ${seconds(timings[phase])}`);
  const detail = parts.length ? ` (${parts.join(", ")})` : "";
  console.log(`  Deployed in ${seconds(timings.total ?? 0)}${detail}`);
}

/**
 * Follow a deploy the push left building (docs/PYTHON.md PY35): read it until it ends,
 * waiting what the server names between reads. Returns the settled body, or null when
 * `waitSeconds` passed first. Progress goes to stderr, at the first read and then at
 * most every 30 s, so stdout stays the machine line.
 */
async function followBuild(org, app, first, waitSeconds) {
  const startedAt = Date.now();
  let body = first;
  let said = Number.NEGATIVE_INFINITY;
  while (body.deployStatus === "building") {
    const elapsed = Date.now() - startedAt;
    if (elapsed >= waitSeconds * 1000) return null;
    if (elapsed - said >= BUILDING_SAID_EVERY_MS) {
      console.error(`  Building Python dependencies… ${span(elapsed)}`);
      said = elapsed;
    }
    await sleep(body.poll ?? 2000);
    body = await deployRead(org, app, first.version);
  }
  return body;
}

/** How many advisory warnings a build reported — the machine-line count. */
function warningCount(diagnostics) {
  return (diagnostics ?? []).filter((d) => d.severity === "warning").length;
}

/**
 * What landed on the server since `base`, as human lines — a refusal's whole
 * value is naming whose work would have been erased. A versions read that
 * fails prints nothing: the list is context, never the decision.
 */
async function printLandedSince(org, app, base, log = console.error) {
  let rows;
  try {
    rows = await versionsSince(org, app, base);
  } catch {
    return;
  }
  for (const v of rows.slice(0, 10)) {
    const via = v.client?.agent ? ` via ${v.client.agent}` : "";
    const failed = v.deployStatus && v.deployStatus !== "deployed" ? " (deploy FAILED)" : "";
    log(
      `    v${v.id} ${JSON.stringify(v.message ?? "")} — ${v.createdByName || "someone"}${via}, ${ago(v.createdAt)}${failed}`,
    );
    const paths = (v.stats?.changed ?? []).map((c) => c.path);
    if (paths.length > 0) {
      const extra = paths.length > 8 ? `, …+${paths.length - 8}` : "";
      log(`      ${paths.slice(0, 8).join(", ")}${extra}`);
    }
  }
  // versionsSince stops one row past the ten printed, so "more" is all it knows.
  if (rows.length > 10) log("    …and more");
}

/**
 * The push fence (docs/SYNC.md S2): another version landed after the one this
 * checkout started from, so this file set would erase it. Nothing was
 * uploaded and nothing was stored — the fix is a merge, then a push.
 */
async function refuseBehind(org, app, base, latest) {
  console.error(
    `✗ not pushed — v${latest} landed after v${base}, the version this checkout started from:`,
  );
  await printLandedSince(org, app, base);
  console.error(
    "Run `appato sync` — it merges what landed into your local changes and keeps them — then re-read the merged files and push again.",
  );
  emit("APPATO_PUSH_BEHIND", { app: `${org}/${app}`, base, latest });
  process.exit(2);
}

// The final APPATO_* line of push/sync/status is a stable machine contract for
// driving agents (see SKILL.md): space-separated key=value pairs, values
// JSON-encoded when they may contain spaces. Don't reword these lines.
/**
 * Upload this checkout and deploy it. `updateDeps` is `appato deps update`
 * riding the same path (docs/BUILD.md BLD7): the one difference is a field on
 * the metadata half of the body telling the build to re-resolve — `true` for
 * every declared package, a list of names for only those. Everything else —
 * the parent check, the retries, the output, the machine lines — is a push,
 * because that is what it is.
 * @param {string[]} args
 * @param {{ updateDeps?: true | string[] }} [options]
 */
async function push(args = [], options = {}) {
  const { org, app, root, crons: cronList, public: publicList, python } = checkout();
  const message = flagValue(args, "-m") ?? flagValue(args, "--message");
  const details = flagValue(args, "--details") ?? "";
  const force = args.includes("--force");
  const rehash = args.includes("--rehash");
  // Self-reported model id (telemetry only): folded into the client header, so
  // it must be set before any request the header rides on.
  setSelfReportedModel(flagValue(args, "--model"));
  if (!message) {
    throw new Error(
      'a change summary is required: appato push -m "one-line, user-facing summary" [--details "a short paragraph: what changed for users, why, and any notable decisions"]',
    );
  }
  const waitFlag = flagValue(args, "--wait");
  const waitSeconds = waitFlag === undefined ? PY_PUSH_POLL_MAX_S : Number(waitFlag);
  if (!Number.isInteger(waitSeconds) || waitSeconds < 0) {
    throw new Error(
      '--wait takes a whole number of seconds, for example: appato push -m "..." --wait 120',
    );
  }
  const { files, binary } = collectFiles(root, { rehash });
  if (Object.keys(files).length === 0 && Object.keys(binary).length === 0) {
    throw new Error("no files to push");
  }
  const binHashes = binaryHashes(binary);
  const sha = localSetSha(files, binHashes);
  // Send only what differs from the version already on the server. The base
  // comes from a fresh manifest fetch (~1 KB) rather than a local cache: the
  // only state the CLI keeps is the starting version (docs/SYNC.md S38, which
  // cannot be derived), and a CONTENT cache is precisely the thing that goes
  // stale and then silently pushes the wrong delta. Source is hashed fresh
  // either way (S6), so the fetch costs a round trip and buys correctness.
  const man = await safeManifest(org, app);
  // The version this file set was derived from (S2). null = this is a
  // --force push: an omitted parent IS the unconditional overwrite.
  let parent = null;
  if (!force) {
    // Every push names the version it was derived from, and the server
    // refuses one that is not the latest (S2). Checking it here too means a
    // stale checkout never uploads a byte — and the agent gets the list of
    // what landed, which the server's 409 cannot supply.
    parent = await startingVersion(root, org, app, sha);
    if (parent === null) {
      console.error(
        "✗ not pushed — this checkout has no recorded starting version and its files match no pushed version, so a push could erase work nobody here has seen.",
      );
      console.error(
        "Run `appato sync` to reconcile it with the latest version (your changes are kept), or `appato push --force` to make the server exactly what is here.",
      );
      emit("APPATO_PUSH_BEHIND", {
        app: `${org}/${app}`,
        base: null,
        latest: man?.version ?? 0,
      });
      process.exit(2);
    }
    if (man && man.version !== parent) {
      // The version row is stored before the deploy finishes, so a response
      // lost on the way back (an agent's tool timeout, a dropped connection)
      // leaves base.json naming the old version while the LATEST version
      // already holds exactly this checkout. That is this pusher's own work,
      // not someone else's: refusing it reported their own version as having
      // landed after them, with nothing to merge.
      const samePush =
        man.sha256 === manifestSha({ ...hashFiles(files), ...binHashes }) &&
        configChanges(
          { crons: cronList, public: publicList, python },
          { crons: man.crons, public: man.public, python: man.python ?? null },
        ).length === 0;
      if (!samePush) await refuseBehind(org, app, parent, man.version);
      console.error(
        `v${man.version} already holds exactly these files — an earlier push stored it but its result never arrived here. Pushing again from it.`,
      );
      // Push on from it: a new version costs nothing and gives the pusher a
      // definite deploy result, which the lost response never did.
      parent = man.version;
    }
    // A conflict sync handed over stays unresolved until its key's
    // fingerprint moves; pushing before that drops the other side's change
    // silently — the exact failure this whole design exists to remove.
    const recorded = readBase(root, org, app);
    if (recorded) {
      const pending = unresolvedConflicts(
        recorded.conflicts,
        conflictFingerprints({ ...hashFiles(files), ...binHashes }, cronList, publicList, python),
      );
      if (pending.length > 0) {
        console.error(
          `✗ not pushed — ${pending.length} unresolved conflict(s) from the last sync; pushing now would drop the other side's change:`,
        );
        for (const key of pending) {
          console.error(
            key.startsWith("appato.json#")
              ? `    ${key} — settle the value in appato.json (re-run \`appato sync\` to see the platform's)`
              : `    ${key} — their copy: ${mergeCopy("theirs", key)}`,
          );
        }
        console.error(
          "Fold their change into each file, then push (or `appato push --force` to keep yours as-is).",
        );
        emit("APPATO_SYNC_CONFLICT", {
          app: `${org}/${app}`,
          version: recorded.version,
          conflicts: pending.join(","),
        });
        process.exit(2);
      }
    }
  }
  // Both lists are stated in full on every push: an absent key is "none"
  // (docs/PUBLIC.md U1 — for `public` the fail-closed direction). checkout()
  // has already refused anything that isn't a list; the server validates the
  // entries. The python block rides only when there is one: absent is "no
  // block", the server's rule (docs/PYTHON.md PY3).
  const meta = {
    message,
    details,
    crons: cronList,
    public: publicList,
    ...(python ? { python } : {}),
    // Carried on the metadata half, so both wire shapes (delta and full set)
    // and every retry below state the same parent.
    ...(parent === null ? {} : { parent }),
    // Same reason: a retry must ask for the same dependency update, or the
    // second attempt would quietly install frozen.
    ...(options.updateDeps === undefined ? {} : { updateDeps: options.updateDeps }),
  };
  // Binary bytes go up FIRST, as raw blob PUTs (never inside the JSON —
  // S16), and only the ones the store does not already hold: the server
  // answers which of our addresses it lacks, so an unchanged image uploads
  // once, ever — including one no current version names (a failed push, a
  // rollback, a reverted asset), which the old latest-manifest guess re-sent
  // every time. The push then carries references.
  const addresses = [...new Set(Object.values(binHashes))];
  const absent =
    addresses.length === 0 ? new Set() : new Set(await missingBlobs(org, app, addresses));
  // One upload per distinct address: the same image in two places is one
  // blob, so sending it twice is pure waste.
  const sent = new Set();
  const sending = Object.keys(binary).filter((path) => {
    const hash = binHashes[path];
    if (!absent.has(hash) || sent.has(hash)) return false;
    sent.add(hash);
    return true;
  });
  await uploadBlobs(org, app, root, binary, sending);
  let res = await pushRequest(
    org,
    app,
    files,
    binHashes,
    deltaAgainst(man, files, binHashes),
    meta,
  );
  // The push wire (delta/base reconstruction, blob refs) is out of the typed
  // /api contract scope — SYNC.md owns its shape. Its error `code` is not:
  // that is the closed set, so a branch on a code the server cannot send
  // fails typecheck.
  let body = /** @type {ErrorEnvelope} */ (await res.json());
  if (res.status === 409 && body.code === "missing_blob") {
    // The base manifest told us a blob existed but the push disagreed —
    // upload everything we have and say the whole thing.
    await uploadBlobs(org, app, root, binary, Object.keys(binary));
    res = await pushRequest(org, app, files, binHashes, null, meta);
    body = /** @type {ErrorEnvelope} */ (await res.json());
  }
  if (res.status === 409 && body.code === "base_stale") {
    // The server could not reconstruct what we described — someone pushed
    // in between, or our view was wrong. Say the whole thing instead.
    res = await pushRequest(org, app, files, binHashes, null, meta);
    body = /** @type {ErrorEnvelope} */ (await res.json());
  }
  if (res.status === 409 && body.code === "behind") {
    // A push landed between our manifest read and this request — the server
    // is the authority on that race (S2) and catches what we couldn't. Checked
    // AFTER the retries above, which restate the same parent and can lose the
    // same race.
    await refuseBehind(org, app, parent, body.latest ?? 0);
  }
  // 202: saved, and still deploying (docs/PYTHON.md PY35). The version exists and is
  // the latest now, so it is what the next push must name (S38): recorded before the
  // wait, which may be cut short by whoever runs this.
  let failed = res.status === 422;
  if (res.status === 202) {
    writeBase(root, org, app, body.version);
    clearMerge(root);
    const settled = await followBuild(org, app, body, waitSeconds);
    if (settled === null) {
      console.log(
        `… v${body.version} is saved and still building. Nothing needs pushing again: \`appato status\` shows it as deployed once it is, or the error if it fails. The previously deployed version is serving until then.`,
      );
      emit("APPATO_BUILDING", { app: `${org}/${app}`, version: body.version });
      return;
    }
    body = settled;
    failed = settled.deployStatus !== "deployed";
  }
  if (failed) {
    // The version row exists and IS the latest now, so it is what the next
    // push must name — recorded before the exit, or the retry of a fixed
    // build would be refused as behind (S38).
    writeBase(root, org, app, body.version);
    clearMerge(root);
    console.error(`✗ pushed v${body.version}, but deploy FAILED:\n  ${body.deployError}`);
    // A build failure's diagnostics ARE the error — print them where the
    // deploy error already is (docs/BUILD.md).
    printDiagnostics(body.diagnostics, body.truncated, console.error);
    if (body.code === "build_unavailable") {
      // Not "push again": the sentence above says that itself whenever it is the cure,
      // and for one case it is not (Python not open to this workspace, docs/PYTHON.md PY36).
      console.error("Nothing in the app needs changing.");
    } else {
      console.error("Fix the error above and push again.");
    }
    if (body.code) console.error("The previously deployed version is still serving.");
    emit("APPATO_DEPLOY_FAILED", {
      app: `${org}/${app}`,
      version: body.version,
      sha,
      error: body.deployError,
      ...(body.code ? { code: body.code } : {}),
    });
    process.exit(2);
  }
  if (!res.ok) throw apiResponseError(res, body, `push failed (${res.status})`);
  writeBase(root, org, app, body.version);
  clearMerge(root);
  console.log(`✓ deployed v${body.version} → ${body.url}`);
  // The build (docs/BUILD.md) reports what it did and anything it found.
  if (body.build) {
    printBuild(body.build);
    printDiagnostics(body.diagnostics, body.truncated);
  }
  // Where the deploy's own time went (diagnostics, not billing): a push that
  // takes eight seconds should say what it waited on.
  if (body.timings) printTimings(body.timings);
  // Both halves must agree for anything to be public (docs/PUBLIC.md U1):
  // say which half is missing, because a list that isn't served and a policy
  // that exposes nothing are both silent otherwise.
  if (meta.public.length) {
    const live = body.usePolicy === "public";
    console.log(
      `  public: ${meta.public.join(", ")}${
        live
          ? ""
          : ` (not served — this app's policy is "${body.usePolicy}"; a workspace admin sets it to Public in the console)`
      }`,
    );
  } else if (body.usePolicy === "public") {
    console.log('  public: nothing — the policy is Public but appato.json has no "public" list');
  }
  // The app's own list of paths that must keep answering (cli/src/checks.mjs),
  // called once the new version is serving. Advisory like the build's
  // warnings: the deploy already happened, so a failed check is reported,
  // never an exit code.
  const paths = readChecks(root);
  const checks = paths ? await runChecks(org, app, body.version, paths) : null;
  emit("APPATO_DEPLOYED", {
    app: `${org}/${app}`,
    version: body.version,
    sha,
    url: body.url,
    public: meta.public.length,
    policy: body.usePolicy,
    ...(body.build
      ? {
          build: body.build.reused ? "reused" : "built",
          build_ms: Math.round(body.build.phases?.total ?? 0),
          warnings: warningCount(body.diagnostics),
          ...(body.build.python
            ? {
                python: body.build.python.ran,
                python_ms: Math.round(body.build.python.buildMs + body.build.python.checkMs),
              }
            : {}),
        }
      : {}),
    ...(checks ? { checks: checks.total, checks_failed: checks.failed } : {}),
  });
}

/**
 * Three-way merge of one whole appato.json value (docs/SYNC.md S41).
 * Deliberately not field-by-field: `crons` and `public` are replace-all on
 * push, so the whole list is the only unit either side can reason about, and
 * a `python` block's settings belong to the code beside them (docs/PYTHON.md
 * PY3), so it merges whole too.
 */
function mergeWholeValue(local, remote, base) {
  if (sameJson(remote, local) || sameJson(local, base)) return { value: remote };
  if (sameJson(remote, base)) return { value: local };
  return { value: local, conflict: true };
}

async function sync(args = []) {
  const {
    org,
    app,
    root,
    crons: rawCrons,
    public: localPublicList,
    python: localPython,
  } = checkout();
  // Compared as the platform stores them, so a spelling difference is never a
  // change, let alone a conflict.
  const localCronList = normalizeCrons(rawCrons);
  const force = args.includes("--force");
  const rehash = args.includes("--rehash");
  // Read EVERYTHING before touching the tree. The manifest, not the files:
  // {path: sha256} is a few hundred bytes against the whole app, and it is
  // enough to decide everything below; content is fetched per differing path,
  // addressed by hash so a push landing mid-sync cannot swap the bytes. It also
  // carries the latest version's schedules, public list and python block — the
  // remote side of their merge comes off the SAME version row as the files
  // (wire.mjs).
  const man = await fetchManifest(org, app);
  const crons = man.crons;
  const publicPaths = man.public;
  const remotePython = man.python ?? null;
  const local = collectFiles(root, { rehash });
  const localBinHashes = binaryHashes(local.binary);
  const localHashes = { ...hashFiles(local.files), ...localBinHashes };
  const localSha = localSetSha(local.files, localBinHashes);

  // The version this checkout started from, and what it held — the third leg
  // of the merge. base === latest needs no request (we hold the latest
  // already); an UNKNOWN base degrades to the empty snapshot, which makes
  // every two-sided difference a conflict. That is the honest answer, and it
  // needs no special case.
  const base = force ? null : await startingVersion(root, org, app, localSha);
  /** @type {{ files: Record<string, string>; crons: typeof crons; public: string[]; python: typeof remotePython }} */
  let snapshot = { files: {}, crons: [], public: [], python: null };
  if (base === man.version) {
    snapshot = { files: man.files, crons, public: publicPaths, python: remotePython };
  } else if (base !== null && base > 0) {
    const row = await fetchVersionFiles(org, app, base, "sync");
    snapshot = {
      files: Object.fromEntries(row.files.map((f) => [f.path, f.sha256])),
      crons: row.crons,
      public: row.public,
      python: row.python ?? null,
    };
  }

  /** path → bytes to write. */
  const incoming = {};
  /** Every file this sync will need, as `{key, path, sha256, park}` records:
   *  collected first, downloaded in one bounded pass, written only once all
   *  of them are in hand (S39). */
  const wanted = [];
  /** paths the other side deleted and we had not touched. */
  const removals = [];
  /** local-only changes, left exactly as they are. */
  const kept = [];
  /** conflict key → OUR fingerprint right now (null = absent locally). */
  const conflicts = {};
  const conflicted = [];
  /** the other side's copies, parked under .appato/merge. */
  const parked = {};
  if (force) {
    // --force is "make this checkout exactly the latest version": the server
    // wins on every file, and on the schedules, public list and python block.
    for (const path of manifestDiff(localHashes, man.files)) {
      if (path in man.files) wanted.push({ key: path, path, sha256: man.files[path], park: false });
      else removals.push(path);
    }
  } else {
    const paths = new Set([
      ...Object.keys(snapshot.files),
      ...Object.keys(man.files),
      ...Object.keys(localHashes),
    ]);
    for (const path of [...paths].sort()) {
      const b = snapshot.files[path];
      const r = man.files[path];
      const l = localHashes[path];
      if (r === l) continue;
      if (l === b) {
        // Untouched here, so taking theirs loses nothing.
        if (r === undefined) removals.push(path);
        else wanted.push({ key: path, path, sha256: r, park: false });
      } else if (r === b) {
        kept.push(path);
      } else {
        // Both sides moved. Never merge INSIDE a file: park their copy (and
        // the base) beside the working tree and hand the decision over.
        conflicts[path] = l ?? null;
        conflicted.push({
          key: path,
          why:
            r === undefined
              ? "deleted there, edited here"
              : l === undefined
                ? "edited there, deleted here"
                : "edited on both sides",
          detail:
            r === undefined ? "nothing to fold in" : `their copy: ${mergeCopy("theirs", path)}`,
        });
        if (r !== undefined) {
          wanted.push({ key: mergeCopy("theirs", path), path, sha256: r, park: true });
        }
        if (b !== undefined) {
          wanted.push({ key: mergeCopy("base", path), path, sha256: b, park: true });
        }
      }
    }
  }

  // The one download pass: bounded, each distinct hash fetched once, and a
  // failure here throws before anything is written.
  const downloaded = await fetchFiles(org, app, wanted);
  for (const want of wanted) {
    (want.park ? parked : incoming)[want.key] = downloaded[want.key];
  }

  let mergedCrons = crons;
  let mergedPublic = publicPaths;
  let mergedPython = remotePython;
  if (!force) {
    const mc = mergeWholeValue(localCronList, crons, snapshot.crons);
    mergedCrons = mc.value;
    if (mc.conflict) {
      // Fingerprinted as WRITTEN, like push and status do (base.mjs).
      conflicts[CRONS_KEY] = sha256Hex(JSON.stringify(rawCrons));
      conflicted.push({
        key: CRONS_KEY,
        why: "schedules changed on both sides",
        detail: `yours: ${JSON.stringify(rawCrons)}, theirs: ${JSON.stringify(crons)}`,
      });
    }
    const mp = mergeWholeValue(localPublicList, publicPaths, snapshot.public);
    mergedPublic = mp.value;
    if (mp.conflict) {
      conflicts[PUBLIC_KEY] = sha256Hex(JSON.stringify(localPublicList));
      conflicted.push({
        key: PUBLIC_KEY,
        why: "public paths changed on both sides",
        detail: `yours: ${JSON.stringify(localPublicList)}, theirs: ${JSON.stringify(publicPaths)}`,
      });
    }
    const my = mergeWholeValue(localPython, remotePython, snapshot.python);
    mergedPython = my.value;
    if (my.conflict) {
      conflicts[PYTHON_KEY] = sha256Hex(JSON.stringify(localPython));
      conflicted.push({
        key: PYTHON_KEY,
        why: "python settings changed on both sides",
        detail: `yours: ${JSON.stringify(localPython)}, theirs: ${JSON.stringify(remotePython)}`,
      });
    }
  }
  // A conflict an EARLIER sync handed over stays a conflict until its key's
  // fingerprint moves. Once the base is the latest version the merge above
  // sees nothing two-sided (remote === base), so without this a second
  // `appato sync` would rewrite the record empty, drop the parked copies, and
  // let the next push erase the other side's change after all.
  const recorded = force ? null : readBase(root, org, app);
  if (recorded) {
    const fingerprints = conflictFingerprints(localHashes, rawCrons, localPublicList, localPython);
    for (const key of unresolvedConflicts(recorded.conflicts, fingerprints)) {
      // Re-decided above (the other side moved again), or no longer a
      // difference at all (the file now equals theirs).
      if (key in conflicts || man.files[key] === localHashes[key]) continue;
      conflicts[key] = recorded.conflicts[key];
      conflicted.push({
        key,
        why: "still unresolved from an earlier sync",
        detail: key.startsWith("appato.json#")
          ? "settle the value in appato.json"
          : `their copy: ${mergeCopy("theirs", key)}`,
      });
    }
  }
  // A field only counts when the merged value differs from the local one, so
  // the message never claims a change that wasn't made — and appato.json is
  // rewritten only then.
  const metaChanged = [];
  if (!sameJson(mergedCrons, localCronList)) metaChanged.push("schedules");
  if (!sameJson(mergedPublic, localPublicList)) metaChanged.push("public");
  if (!sameJson(mergedPython, localPython)) metaChanged.push("python");

  // Everything above was a read. Interleaving download and write meant a
  // failure partway through left a checkout that was half one version and
  // half another — and the set hash of that mixture matches no pushed version.
  writeFiles(root, incoming);
  writeFiles(root, parked);
  for (const path of removals) unlinkSync(join(root, path));
  if (metaChanged.length) {
    writeManifest(root, org, app, {
      crons: mergedCrons,
      public: mergedPublic,
      python: mergedPython,
    });
  }
  writeBase(root, org, app, man.version, conflicts);
  if (conflicted.length === 0) clearMerge(root);
  if (metaChanged.length) {
    console.log(`✓ appato.json updated from the platform (${metaChanged.join(", ")})`);
  }
  // The set hash of the tree as it now stands — the same 12-hex contract
  // every other command emits. Deliberately not the manifest's sha256: they
  // are different hashes with different jobs (docs/SYNC.md S4).
  const after = collectFiles(root, { rehash });
  const afterSha = localSetSha(after.files, binaryHashes(after.binary));
  const applied = Object.keys(incoming).length + removals.length;

  if (conflicted.length > 0) {
    if (base !== null) await printLandedSince(org, app, base);
    console.error(
      `✗ ${conflicted.length} conflict(s) — v${man.version} changed the same things you did, so nothing was overwritten:`,
    );
    for (const c of conflicted) console.error(`    ${c.key} — ${c.why}; ${c.detail}`);
    console.error(
      "Fold their change into each file, then push (or `appato push --force` to keep yours as-is and overwrite theirs).",
    );
    emit("APPATO_SYNC_CONFLICT", {
      app: `${org}/${app}`,
      version: man.version,
      conflicts: Object.keys(conflicts).join(","),
    });
    process.exit(2);
  }
  if (applied === 0) {
    if (kept.length === 0) console.log(`Already up to date (v${man.version}).`);
    else {
      console.log(
        `Up to date with v${man.version} — ${kept.length} file(s) with unpushed changes (push when ready).`,
      );
    }
    emit("APPATO_SYNCED", {
      app: `${org}/${app}`,
      version: man.version,
      changed: false,
      sha: afterSha,
    });
    return;
  }
  if (kept.length === 0) {
    console.log(`✓ synced to v${man.version} — ${applied} file(s) changed`);
    emit("APPATO_SYNCED", {
      app: `${org}/${app}`,
      version: man.version,
      changed: true,
      files: applied,
      sha: afterSha,
    });
    return;
  }
  if (base !== null) await printLandedSince(org, app, base, console.log);
  console.log(
    `✓ merged v${man.version} into your local changes — ${applied} file(s) updated, ${kept.length} local change(s) kept. Review what came in, then push.`,
  );
  emit("APPATO_SYNC_MERGED", {
    app: `${org}/${app}`,
    version: man.version,
    files: applied,
    kept: kept.length,
    sha: afterSha,
  });
}

// ---------------------------------------------------------------------------
// cli/src/deps.mjs

/**
 * Dependencies (docs/BUILD.md BLD7). The lockfile is the PLATFORM's: it is
 * written by the install inside the builder and stored with the version, never
 * on this machine. So there are exactly two things to do with it — see what is
 * locked, and ask for a fresh resolution.
 *
 * `appato deps update` IS a push (it has to be: the lock belongs to a version,
 * and a version is a push), so it takes push's flags and prints push's output.
 */
async function deps(args = []) {
  const words = positionals(args);
  const sub = words[0];
  if (sub !== undefined && sub !== "update") {
    throw new Error(
      `unknown deps command "${sub}" — use: appato deps | appato deps update [name…]`,
    );
  }
  if (sub === "update") return await update(args, words.slice(1));
  const { org, app } = appConfig();
  print(await fetchDeps(org, app));
}

/** The bare words, with each value-taking flag's value skipped so `appato deps
 * update -m "bump zod" zod` names one package and not two. */
function positionals(args) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (["-m", "--message", "--details", "--model"].includes(arg)) i++;
    else if (!arg.startsWith("-")) out.push(arg);
  }
  return out;
}

/** What the app's latest version has locked. */
async function fetchDeps(org, app) {
  const res = await apiFetch(`/api/apps/${org}/${app}/deps`);
  const body = /** @type {Wire<AppDeps>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `deps failed (${res.status})`);
  return body;
}

/**
 * Re-resolve and push. No names = every package from the ranges package.json
 * states; names = only those move, as far as their own range allows. The
 * server decides what a legal update is (an unlisted package); this only
 * refuses the one thing it can see for itself.
 */
async function update(args, names) {
  const { org, app, root } = appConfig();
  if (!existsSync(join(root, "package.json"))) {
    throw new Error(
      "nothing to update: this app has no package.json, so it declares no packages (docs: appato guide)",
    );
  }
  // Read before and after so the summary can name what actually moved — the
  // push response says a build happened, not which versions changed. Both
  // reads are commentary: a failure must not cost the push, so they are
  // tolerated and the summary is simply left out.
  const before = await fetchDeps(org, app).catch(() => null);
  const message = flagValue(args, "-m") ?? flagValue(args, "--message");
  // `-m` is required of a push and optional here: "update the dependencies" is
  // the whole change, and the CLI can say it better than a prompt could.
  const pushArgs = message
    ? args
    : [...args, "-m", names.length ? `Update ${names.join(", ")}` : "Update dependencies"];
  await push(pushArgs, { updateDeps: names.length ? names : true });
  const after = await fetchDeps(org, app).catch(() => null);
  const moved = movedVersions(before, after);
  if (moved.length > 0) for (const line of moved) console.log(`  ${line}`);
  else if (before?.locked && after?.locked) {
    console.log("  Everything is already at the newest version its range allows.");
  }
}

/** `react 19.2.0 → 19.2.1` for every declared package whose locked version
 * changed. Transitive packages move too, but naming them would bury what the
 * app asked for. */
function movedVersions(before, after) {
  const was = new Map((before?.packages ?? []).map((p) => [p.name, p.version]));
  return (after?.packages ?? [])
    .filter((p) => was.has(p.name) && was.get(p.name) !== p.version)
    .map((p) => `${p.name} ${was.get(p.name)} → ${p.version}`);
}

function print(body) {
  if (!body.locked || body.packages.length === 0) {
    console.log(
      body.version === 0
        ? "No dependencies are locked — nothing is pushed yet."
        : `No dependencies are locked at v${body.version}.`,
    );
    return;
  }
  console.log(
    `Dependencies locked at v${body.version} (${body.total} package${
      body.total === 1 ? "" : "s"
    } in the lockfile)`,
  );
  const name = Math.max(...body.packages.map((p) => p.name.length));
  const range = Math.max(...body.packages.map((p) => p.range.length));
  const line = (p) => `  ${p.name.padEnd(name)}  ${p.range.padEnd(range)}  ${p.version || "—"}`;
  for (const p of body.packages) if (!p.dev) console.log(line(p));
  const dev = body.packages.filter((p) => p.dev);
  if (dev.length > 0) {
    console.log("dev");
    for (const p of dev) console.log(line(p));
  }
}

// ---------------------------------------------------------------------------
// cli/src/lifecycle.mjs

/**
 * Pause an app: take it offline (dispatch script removed, all versions and
 * data kept but frozen) — docs/LIFECYCLE.md. Reversible with `appato resume`.
 * Slug resolution is the same as push (the local appato.json's org/app).
 */
async function pause() {
  const { org, app } = appConfig();
  const res = await apiFetch(`/api/apps/${org}/${app}/pause`, { method: "POST" });
  const body = /** @type {Wire<AppPaused>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `pause failed (${res.status})`);
  console.log(`✓ paused ${org}/${app} — offline, data frozen. Resume with: appato resume`);
  emit("APPATO_PAUSED", { app: `${org}/${app}` });
}

/** Resume a paused app: redeploy the last deployed version and unfreeze. */
async function resume() {
  const { org, app } = appConfig();
  const res = await apiFetch(`/api/apps/${org}/${app}/resume`, { method: "POST" });
  // 200 body is a union (active with/without a redeployed version); the fields
  // read below live on one arm only, so a plain `any` avoids a spurious
  // union-narrowing error — deliberately looser per the spec's escape hatch.
  const body = /** @type {any} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `resume failed (${res.status})`);
  // The API answers 200 with the redeploy's outcome in the body: a failed
  // redeploy means the app is active but still offline (no script, schedules
  // suspended) — that is not a resume, so no APPATO_RESUMED.
  if (body.deployStatus === "error") {
    throw new Error(
      `resume failed: the redeploy errored and ${org}/${app} is still offline. Fix and \`appato push\`, or retry \`appato resume\`.`,
    );
  }
  console.log(`✓ resumed ${org}/${app} → ${body.url ?? ""}`);
  emit("APPATO_RESUMED", { app: `${org}/${app}`, url: body.url });
}

/**
 * Move an app to the trash (docs/LIFECYCLE.md D3): offline + frozen like pause,
 * but on a countdown to permanent deletion — restorable with `appato restore`
 * until then. Slug resolution is the same as push (the local appato.json).
 */
async function trash() {
  const { org, app } = appConfig();
  const res = await apiFetch(`/api/apps/${org}/${app}/trash`, { method: "POST" });
  const body = /** @type {Wire<AppTrashed>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `trash failed (${res.status})`);
  console.log(`✓ moved ${org}/${app} to the trash — offline, frozen. Restore with: appato restore`);
  emit("APPATO_TRASHED", { app: `${org}/${app}`, deletes_at: body.deletesAt });
}

/** Restore a trashed app: back to active, redeploying the last version (D12). */
async function restore() {
  const { org, app } = appConfig();
  const res = await apiFetch(`/api/apps/${org}/${app}/restore`, { method: "POST" });
  // 200 body is the same active-with/without-version union as resume — `any`
  // for the same reason (fields read live on one arm only).
  const body = /** @type {any} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `restore failed (${res.status})`);
  // A failed redeploy leaves the app active-but-offline (same shape as resume) —
  // that is not a clean restore, so no APPATO_RESTORED.
  if (body.deployStatus === "error") {
    throw new Error(
      `restore failed: the redeploy errored and ${org}/${app} is active but still offline. Fix and \`appato push\`.`,
    );
  }
  console.log(`✓ restored ${org}/${app} → ${body.url ?? ""}`);
  emit("APPATO_RESTORED", { app: `${org}/${app}`, url: body.url });
}

/**
 * Delete a trashed app forever (docs/LIFECYCLE.md D5) — irreversible, so it
 * REFUSES without `--force` (no interactive prompt: the agent runs
 * non-interactively). Takes an explicit slug because a corpse has no local
 * checkout; `--org` picks the workspace (default: your only one, or APPATO_ORG).
 */
async function deleteForever(args = []) {
  // Positionals skip each option AND its value, exactly like create(): a bare
  // `args.find(a => !a.startsWith("-"))` picked the FIRST non-dash token, so
  // `appato delete --org acme tracker --force` selected "acme" (the --org
  // VALUE) as the slug — a wrong-target on an irreversible command.
  const positionals = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith("-"))
      i++; // skip flag and its value
    else positionals.push(args[i]);
  }
  const slug = positionals[0];
  if (!slug) {
    throw new Error("usage: appato delete <slug> --force [--org <org>]");
  }
  if (!args.includes("--force")) {
    throw new Error(
      `refusing to delete "${slug}" forever without --force. This destroys all code, data, files, and logs and cannot be undone. Re-run with: appato delete ${slug} --force`,
    );
  }
  const org = await resolveOrg(flagValue(args, "--org"));
  const res = await apiFetch(`/api/apps/${org}/${slug}`, { method: "DELETE" });
  const body = /** @type {Wire<AppDeleted>} */ (await res.json().catch(() => ({})));
  if (!res.ok) throw apiResponseError(res, body, `delete failed (${res.status})`);
  console.log(`✓ deleted ${org}/${slug} forever`);
  emit("APPATO_DELETED", { app: `${org}/${slug}` });
}

// ---------------------------------------------------------------------------
// cli/src/cron.mjs

/**
 * Schedules (docs/CRON.md). `cron` lists them — plus whatever deferred tasks
 * the app's own code has queued (C15); `run` fires a schedule immediately so a
 * Friday job can be tested on a Tuesday; pause/resume are runtime state, and
 * `cancel` takes back a queued task. The schedules themselves live in
 * appato.json — this command never edits them (code is the source of truth;
 * the platform only operates it).
 */
async function cron(args = []) {
  const { org, app } = appConfig();
  const [sub, name] = args.filter((a) => !a.startsWith("-"));

  if (sub === "cancel") {
    if (!name) throw new Error("usage: appato cron cancel <task-id>");
    const res = await apiFetch(`/api/apps/${org}/${app}/tasks/${encodeURIComponent(name)}/cancel`, {
      method: "POST",
    });
    const body = /** @type {Wire<{ ok: true }>} */ (await res.json());
    if (!res.ok) throw apiResponseError(res, body, `cron cancel failed (${res.status})`);
    console.log(`✓ cancelled task ${name}`);
    emit("APPATO_TASK_CANCELLED", { app: `${org}/${app}`, id: name });
    return;
  }

  if (sub && sub !== "list") {
    if (!["run", "pause", "resume"].includes(sub)) {
      throw new Error(
        `unknown cron command "${sub}" — use: list | run <name> | pause <name> | resume <name> | cancel <task-id>`,
      );
    }
    if (!name) throw new Error(`usage: appato cron ${sub} <name>`);
    const res = await apiFetch(`/api/apps/${org}/${app}/crons/${name}/${sub}`, { method: "POST" });
    // run yields a CronRun; pause/resume only read `error` here, which Wire adds.
    const body = /** @type {Wire<CronRun>} */ (await res.json());
    if (res.status === 404) throw apiResponseError(res, body, `no cron "${name}" in appato.json`);
    if (sub === "run") {
      // Only 200 and 422 carry a run (422 = it ran and did not succeed);
      // anything else is a refusal or a failed request carrying `{ error }`.
      if (res.status !== 200 && res.status !== 422) {
        throw apiResponseError(res, body, `cron run failed (${res.status})`);
      }
      const ok = res.ok && body.status === "ok";
      const detail = body.error ? ` — ${body.error}` : "";
      console.log(
        `${ok ? "✓" : "✗"} ran "${name}" (${body.status}, ${body.durationMs}ms)${detail}`,
      );
      // What the handler returned. The point of a test run is seeing what the
      // job actually DID, not just that it exited 2xx.
      if (body.output) {
        for (const line of String(body.output).split("\n")) console.log(`     ${line}`);
      }
      emit("APPATO_CRON_RUN", {
        app: `${org}/${app}`,
        name,
        status: body.status,
        http: body.httpStatus,
        duration_ms: body.durationMs,
        error: body.error,
        output: body.output,
      });
      if (!ok) process.exit(2);
      return;
    }
    if (!res.ok) throw apiResponseError(res, body, `cron ${sub} failed (${res.status})`);
    console.log(`✓ ${sub}d "${name}"`);
    emit(sub === "pause" ? "APPATO_CRON_PAUSED" : "APPATO_CRON_RESUMED", {
      app: `${org}/${app}`,
      name,
    });
    return;
  }

  const res = await apiFetch(`/api/apps/${org}/${app}/crons`);
  const body = /** @type {Wire<CronList>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `cron list failed (${res.status})`);
  if (args.includes("--json")) {
    console.log(JSON.stringify(body));
    return;
  }
  if (body.crons.length === 0 && body.tasks.length === 0) {
    console.log(`No schedules. Add a "crons" array to appato.json and push:`);
    console.log(
      `  "crons": [{ "name": "friday-reminder", "schedule": "0 9 * * 5", "tz": "America/Chicago" }]`,
    );
    console.log(`Your app handles POST /cron/<name> (see: appato sdk).`);
  } else {
    if (body.suspended) console.log(`⚠ app is paused — no schedule runs until it's resumed`);
    if (body.held) console.log(`⚠ app is over budget — schedules are on hold`);
    for (const c of body.crons) {
      const when = c.paused
        ? c.pausedBy === "auto"
          ? `PAUSED after ${c.consecutiveFailures} failure${c.consecutiveFailures === 1 ? "" : "s"}`
          : "paused"
        : c.nextAt
          ? `next ${until(c.nextAt)}`
          : "not scheduled";
      const last = c.lastRun ? `  last ${c.lastRun.status} ${ago(c.lastRun.startedAt)}` : "";
      console.log(
        `${c.paused ? "⏸" : "●"} ${c.name}  ${c.schedule}${c.tz ? ` ${c.tz}` : " UTC"}  ${when}${last}`,
      );
      if (c.lastRun?.error) console.log(`     ${c.lastRun.error}`);
    }
  }
  // What the app's own code has queued with defer() (C15) — invisible until
  // now, and the only way to find the id `cron cancel` takes.
  if (body.tasks.length > 0) {
    console.log(`Queued tasks (${body.tasksQueued})`);
    for (const t of body.tasks) console.log(`  ${t.path}  ${taskWhen(t)}  ${t.id}`);
    const more = body.tasksQueued - body.tasks.length;
    if (more > 0) console.log(`  … and ${more} more`);
  }
  emit("APPATO_CRONS", {
    app: `${org}/${app}`,
    count: body.crons.length,
    suspended: body.suspended,
    held: body.held,
    tasks: body.tasksQueued,
  });
  for (const c of body.crons) {
    emit("APPATO_CRON", {
      name: c.name,
      schedule: c.schedule,
      tz: c.tz,
      paused: c.paused,
      paused_by: c.pausedBy,
      next_at: c.nextAt,
      failures: c.consecutiveFailures,
      last_status: c.lastRun?.status,
    });
  }
  for (const t of body.tasks) {
    emit("APPATO_TASK", {
      id: t.id,
      path: t.path,
      run_at: t.runAt,
      state: t.state,
      attempt: t.attempt,
      retries: t.retries,
    });
  }
}

/** When one queued task happens — and, for a retry, which attempt is next. */
function taskWhen(task) {
  if (task.state === "running") return "running";
  if (task.state === "retrying") {
    return `retrying ${until(task.runAt)} (attempt ${task.attempt + 1} of ${task.retries + 1})`;
  }
  return `due ${until(task.runAt)}`;
}

// ---------------------------------------------------------------------------
// cli/src/python.mjs

/** How long `python run` follows the job it started before it hands back the id. A call
 * that is still going after this is read with `appato python job <id>`. */
const PY_RUN_WAIT_S = 300;
/** What `python jobs` prints when `--limit` is absent; the platform keeps at most 500. */
const PY_JOBS_LIMIT = 20;
const PY_JOBS_MAX = 500;
const PY_STATUSES = ["queued", "running", "ok", "failed", "cancelled"];
const PY_MARK = { queued: "○", running: "●", ok: "✓", failed: "✗", cancelled: "–" };
/** Why a job's container ended, as a sentence (the platform's six words, docs/PYTHON.md PY37). */
const PY_ENDED = {
  out_of_memory: "it ran out of memory",
  timeout: "it reached its time limit",
  stopped: "it was stopped",
  reclaimed: "its machine was taken back",
  exited: "its process exited",
  other: "for a reason the platform has no word for",
};

/**
 * Python functions (docs/PYTHON.md, CLI). Five verbs over four routes: `python` prints what
 * the console's Python tab reads, `run` calls a function on the LIVE version for real (real
 * storage, charged like any call), `jobs` and `job` read what ran, `cancel` stops one. There
 * is no local runner: the push already checked that every function imports.
 */
async function python(args = []) {
  const { org, app } = appConfig();
  const base = `/api/apps/${org}/${app}/python`;
  const [sub, name] = pyWords(args);
  switch (sub) {
    case undefined:
      return pyOverview(`${org}/${app}`, base, args);
    case "run":
      return pyRun(`${org}/${app}`, base, name, args);
    case "jobs":
      return pyJobs(`${org}/${app}`, base, args);
    case "job":
      return pyJob(`${org}/${app}`, base, name, args);
    case "cancel":
      return pyCancel(`${org}/${app}`, base, name);
    default:
      throw new Error(
        `unknown python command "${sub}" — use: appato python | run <name> | jobs | job <id> | cancel <id>`,
      );
  }
}

/** The words that are not a flag or a flag's value. */
function pyWords(args) {
  const valued = new Set(["--data", "--fn", "--status", "--limit", "--wait"]);
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (valued.has(args[i])) i++;
    else if (!args[i].startsWith("--")) out.push(args[i]);
  }
  return out;
}

async function pyOverview(app, base, args) {
  const res = await apiFetch(base);
  const body = /** @type {Wire<PythonTab>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `python failed (${res.status})`);
  if (args.includes("--json")) {
    console.log(JSON.stringify(body));
    return;
  }
  const running = body.functions.reduce((n, f) => n + f.running, 0);
  const queued = body.functions.reduce((n, f) => n + f.queued, 0);
  if (body.functions.length === 0) {
    console.log(
      "No Python functions in the deployed version. Add python/<name>.py with a run(input) function and push.",
    );
  } else {
    console.log(
      `v${body.version}  ${pyCount(body.functions.length, "function")}, ${running} running, ${queued} queued  ·  $${pyUsd(body.spend.usd)} this period`,
    );
    for (const f of body.functions) {
      const size = [
        `cpu ${f.cpu}`,
        `memory ${f.memory} GiB`,
        ...(f.gpu ? [`gpu ${f.gpu}`] : []),
        `timeout ${f.timeoutS}s`,
        `warm ${f.keepWarmS}s`,
        `max ${f.maxConcurrent}`,
      ];
      console.log(`${f.running > 0 ? "●" : "○"} ${f.name}  ${size.join(" · ")}`);
      console.log(`     used:    ${pyFunctionUsed(f)}`);
      const median = f.medianMs === null ? "" : `, median ${pySeconds(f.medianMs / 1000)}`;
      console.log(
        `     7 days:  ${pyCount(f.calls7d, "call")}, ${f.failed7d} failed, ${f.cancelled7d} cancelled${median} · ${pySeconds(f.containerS7d)} of container time (${pySeconds(f.warmS7d)} kept warm)`,
      );
      if (f.running > 0 || f.queued > 0) {
        console.log(`     now:     ${f.running} running, ${f.queued} queued`);
      }
    }
    if (body.spend.byResource.length > 0) {
      console.log(
        `spend: ${body.spend.byResource.map((r) => `${r.resource} $${pyUsd(r.usd)}`).join(" · ")}`,
      );
    }
  }
  if (args.includes("--packages")) {
    if (!body.environment) console.log("packages: none (the deployed version has no functions)");
    else {
      console.log(
        `Python ${body.environment.python}, ${pyCount(body.environment.packages.length, "package")}, built ${ago(body.environment.builtAt)}`,
      );
      for (const line of body.environment.packages) console.log(`  ${line}`);
    }
  }
  emit("APPATO_PYTHON", {
    app,
    version: body.version,
    functions: body.functions.length,
    running,
    queued,
    period_usd: pyUsd(body.spend.usd),
  });
  for (const f of body.functions) {
    emit("APPATO_PYTHON_FUNCTION", {
      app,
      name: f.name,
      cpu: String(f.cpu),
      memory: String(f.memory),
      gpu: f.gpu,
      timeout: f.timeoutS,
      keep_warm: f.keepWarmS,
      max_concurrent: f.maxConcurrent,
      running: f.running,
      queued: f.queued,
      memory_peak: pyFigure(f.usage?.memoryPeakGib, f.usagePending),
      cpu_peak: pyFigure(f.usage?.cpuPeakCores, f.usagePending),
    });
  }
}

async function pyRun(app, base, name, args) {
  if (!name) {
    throw new Error(
      "usage: appato python run <name> [--data <json>|-] [--async] [--wait <seconds>] [--json]",
    );
  }
  const waitFlag = flagValue(args, "--wait");
  const waitS = waitFlag === undefined ? PY_RUN_WAIT_S : Number(waitFlag);
  if (!Number.isInteger(waitS) || waitS < 0) {
    throw new Error("--wait takes a whole number of seconds, for example: --wait 60");
  }
  const data = flagValue(args, "--data");
  let input;
  if (data !== undefined) {
    const text = data === "-" ? readFileSync(0, "utf8") : data;
    try {
      input = JSON.parse(text);
    } catch {
      throw new Error(`--data is not JSON — for example: --data '{"id": "t1"}' (or - for stdin)`);
    }
  }
  const res = await apiFetch(`${base}/${encodeURIComponent(name)}/run`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input === undefined ? {} : { input }),
  });
  const started = /** @type {Wire<PythonRun>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, started, `python run failed (${res.status})`);
  const json = args.includes("--json");

  // Followed like a push follows a long build: read, wait what the platform names, read.
  /** @type {PythonJobDetail | null} */
  let settled = null;
  if (!args.includes("--async")) {
    const from = Date.now();
    try {
      while (Date.now() - from < waitS * 1000) {
        await sleep(started.poll);
        const found = await pyReadJob(base, started.job);
        if (found.status !== "queued" && found.status !== "running") {
          settled = found;
          break;
        }
      }
    } catch (error) {
      // The job is started, and charged, whatever became of this read: its id is handed
      // back as for a call that outlasted --wait, never lost to a failed read.
      console.error(
        `! could not follow the job: ${String(error?.message ?? error).split("\n")[0]}`,
      );
    }
  }
  if (!settled) {
    if (json) {
      console.log(JSON.stringify({ status: "started", job: started.job }));
      return;
    }
    console.log(`● started ${name} — job ${started.job}`);
    console.log(`  read it with: appato python job ${started.job}`);
    emit("APPATO_PYTHON_RUN", { app, name, status: "started", ms: null, job: started.job });
    return;
  }
  const ms =
    settled.startedAt !== undefined && settled.finishedAt !== undefined
      ? settled.finishedAt - settled.startedAt
      : null;
  if (json) console.log(JSON.stringify(settled));
  else {
    console.log(
      `${PY_MARK[settled.status]} ${name} ${settled.status}${ms === null ? "" : ` in ${pySeconds(ms / 1000)}`} — job ${settled.id}`,
    );
    pyPrintResult(settled);
    emit("APPATO_PYTHON_RUN", { app, name, status: settled.status, ms, job: settled.id });
  }
  if (settled.status !== "ok") process.exit(2);
}

async function pyJobs(app, base, args) {
  const limitFlag = flagValue(args, "--limit");
  const limit = limitFlag === undefined ? PY_JOBS_LIMIT : Number(limitFlag);
  if (!Number.isInteger(limit) || limit < 1 || limit > PY_JOBS_MAX) {
    throw new Error(`--limit takes a whole number from 1 to ${PY_JOBS_MAX}`);
  }
  const status = flagValue(args, "--status");
  if (status !== undefined && !PY_STATUSES.includes(status)) {
    throw new Error(`--status is one of: ${PY_STATUSES.join(", ")}`);
  }
  const fn = flagValue(args, "--fn");
  /** @type {PythonJob[]} */
  const found = [];
  /** @type {string | null} */
  let cursor = null;
  do {
    const query = new URLSearchParams();
    if (fn !== undefined) query.set("fn", fn);
    if (status !== undefined) query.set("status", status);
    if (cursor !== null) query.set("cursor", cursor);
    const res = await apiFetch(`${base}?${query}`);
    const body = /** @type {Wire<PythonTab>} */ (await res.json());
    if (!res.ok) throw apiResponseError(res, body, `python jobs failed (${res.status})`);
    found.push(...body.jobs);
    cursor = body.nextCursor;
  } while (cursor !== null && found.length < limit);
  const shown = found.slice(0, limit);
  if (args.includes("--json")) {
    console.log(JSON.stringify(shown));
    return;
  }
  if (shown.length === 0) console.log("No jobs (a settled job is kept 7 days).");
  for (const j of shown) {
    const took = j.seconds === undefined ? "" : `  ${pySeconds(j.seconds)}`;
    const tries = j.attempt > 1 ? `  attempt ${j.attempt}` : "";
    console.log(
      `${PY_MARK[j.status]} ${j.id}  ${j.name}  ${j.status}${took}${tries}  ${ago(j.createdAt)}${j.error ? `  ${j.error.code}` : ""}`,
    );
  }
  for (const j of shown) pyEmitJob(app, j);
}

async function pyJob(app, base, id, args) {
  if (!id) throw new Error("usage: appato python job <id> [--json]");
  const found = await pyReadJob(base, id);
  if (args.includes("--json")) {
    console.log(JSON.stringify(found));
    return;
  }
  console.log(`${PY_MARK[found.status]} ${found.id}  ${found.name}  ${found.status}`);
  console.log(
    `  created:  ${ago(found.createdAt)}${found.version ? `, on v${found.version}` : ""}`,
  );
  if (found.attempt > 1 || found.reclaims > 0) {
    console.log(
      `  attempt:  ${found.attempt}${found.reclaims > 0 ? `, restarted ${found.reclaims}× after its machine was taken back` : ""}`,
    );
  }
  if (found.seconds !== undefined)
    console.log(`  time:     ${pySeconds(found.seconds)} of container time`);
  console.log(`  used:     ${pyJobUsed(found)}`);
  if (found.containerEnd) {
    console.log(`  ended:    ${found.containerEnd} — ${PY_ENDED[found.containerEnd]}`);
  }
  if (found.input !== undefined) console.log(`  input:    ${pyShown(found, "input")}`);
  pyPrintResult(found);
  pyEmitJob(app, found);
}

async function pyCancel(app, base, id) {
  if (!id) throw new Error("usage: appato python cancel <id>");
  const res = await apiFetch(`${base}/jobs/${encodeURIComponent(id)}/cancel`, { method: "POST" });
  const body = /** @type {Wire<PythonCancelled>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `python cancel failed (${res.status})`);
  if (!body.cancelled) {
    throw new Error(`job ${id} was not stopped: it had already finished, or there is no such job`);
  }
  console.log(`✓ cancelled ${id}`);
  emit("APPATO_PYTHON_CANCELLED", { app, id });
}

/** @returns {Promise<PythonJobDetail>} */
async function pyReadJob(base, id) {
  const res = await apiFetch(`${base}/jobs/${encodeURIComponent(id)}`);
  const body = /** @type {Wire<PythonJobDetail>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `python job failed (${res.status})`);
  return body;
}

/** A settled job's output, or its error and traceback. */
function pyPrintResult(found) {
  if (found.error) {
    // The message is the app's own text and may hold several lines: all but the first are
    // indented like the traceback, so none can start a line as a machine line does.
    const [first, ...rest] = found.error.message.split("\n");
    console.log(`  error:    ${found.error.code} — ${first}`);
    for (const line of rest) console.log(`     ${line}`);
    if (found.error.actionUrl) console.log(`  next:     ${found.error.actionUrl}`);
    if (found.error.traceback) {
      for (const line of found.error.traceback.split("\n")) console.log(`     ${line}`);
    }
  }
  if (found.output !== undefined) console.log(`  output:   ${pyShown(found, "output")}`);
}

/** Input or output as one line of JSON; a value the platform cut is the text it sent. */
function pyShown(found, name) {
  return found.truncated.includes(name)
    ? `${found[name]}… (cut at 64 KiB)`
    : JSON.stringify(found[name]);
}

function pyEmitJob(app, j) {
  emit("APPATO_PYTHON_JOB", {
    app,
    id: j.id,
    name: j.name,
    status: j.status,
    attempt: j.attempt,
    reclaims: j.reclaims,
    seconds: j.seconds === undefined ? null : String(j.seconds),
    memory_peak: pyFigure(j.usage?.memoryPeakGib, j.usagePending),
  });
}

/** One measured figure in a machine line: the number, `pending` while it may still come,
 * `-` when nothing was measured. */
function pyFigure(value, pending) {
  if (value !== undefined) return String(value);
  return pending ? "pending" : "-";
}

/** What one job's last container used. The bill is the declared size whatever this says. */
function pyJobUsed(j) {
  const parts = pyUsedParts(j.usage);
  if (parts.length === 0) return j.usagePending ? "usage pending" : "not measured";
  return parts.join(" · ") + (j.usagePending ? "  (usage pending: more may come)" : "");
}

/** The most a function's recent containers used, beside what appato.json declares. */
function pyFunctionUsed(f) {
  const u = f.usage;
  const parts = [
    ...(u?.memoryPeakGib === undefined
      ? []
      : [`memory ${pyRound(u.memoryPeakGib)} of ${f.memory} GiB`]),
    ...(u?.cpuPeakCores === undefined ? [] : [`cpu ${pyRound(u.cpuPeakCores)} of ${f.cpu}`]),
    ...(u?.egressBytes === undefined ? [] : [`sent ${formatBytes(u.egressBytes)}`]),
  ];
  if (parts.length === 0) return f.usagePending ? "usage pending" : "not measured yet";
  return parts.join(" · ") + (f.usagePending ? "  (usage pending: more may come)" : "");
}

function pyUsedParts(u) {
  if (!u) return [];
  const mean = u.cpuMeanCores === undefined ? "" : ` (mean ${pyRound(u.cpuMeanCores)})`;
  return [
    ...(u.memoryPeakGib === undefined ? [] : [`memory ${pyRound(u.memoryPeakGib)} GiB`]),
    ...(u.cpuPeakCores === undefined ? [] : [`cpu ${pyRound(u.cpuPeakCores)}${mean}`]),
    ...(u.egressBytes === undefined ? [] : [`sent ${formatBytes(u.egressBytes)}`]),
  ];
}

const pyRound = (n) => String(Math.round(n * 100) / 100);
/** Dollars as the console prints them; under a dollar, to a hundredth of a cent. */
const pyUsd = (n) => n.toFixed(n !== 0 && n < 1 ? 4 : 2);
const pyCount = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function pySeconds(s) {
  if (s < 60) return `${Math.round(s * 10) / 10}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
  return `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m`;
}

// ---------------------------------------------------------------------------
// cli/src/data.mjs

/**
 * The Data tool (docs/TOOLS.md "Data"): the operator view over an app's
 * KV + SQL. Scopes are bypassed by design — app-builder access is the gate —
 * and every mutation (and read of someone else's `mine` data) is attributed
 * and logged to the app's timeline server-side. The APPATO_* lines are part
 * of the machine contract (see push above).
 */
async function data(args = []) {
  const { org, app } = appTarget(args);
  // Positionals: only the KNOWN flags are flags — everything else is a
  // value, including "-" (read stdin), "-1" (a negative number to set) and
  // any other dash-leading string. Guessing from the dash would eat values.
  const positionals = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--write" || a === "--json") continue;
    if (a === "--scope" || a === "--user" || a === "--app") i++;
    else if (a.startsWith("--")) throw new Error(`unknown flag ${a} — see: appato (usage)`);
    else positionals.push(a);
  }
  const [sub, ...rest] = positionals;

  if (!sub) return dataOverviewCmd(org, app);

  if (sub === "sql") {
    const write = args.includes("--write");
    const json = args.includes("--json");
    if (rest[0] !== undefined) return runDataSql(org, app, rest[0], write, json);
    if (!process.stdin.isTTY) {
      // Piped: all of stdin is ONE statement (never split on semicolons —
      // the server takes exactly one; a trailing ; is muscle memory).
      const piped = readFileSync(0, "utf8").trim().replace(/;$/, "");
      if (!piped) throw new Error("no SQL statement on stdin");
      return runDataSql(org, app, piped, write, json);
    }
    return dataSqlRepl(org, app);
  }

  if (!["ls", "get", "set", "rm"].includes(sub)) {
    throw new Error(
      `unknown data command "${sub}" — use: ls | get | set | rm | sql (bare \`appato data\` shows the overview)`,
    );
  }

  const scope = flagValue(args, "--scope") ?? "shared";
  if (!["shared", "mine", "readonly", "internal"].includes(scope)) {
    throw new Error("--scope must be one of: shared, mine, readonly, internal");
  }
  let user = flagValue(args, "--user");
  if (scope === "mine" && !user) {
    throw new Error("--scope mine needs --user <id|email> — whose personal data?");
  }
  if (scope !== "mine" && user) {
    throw new Error("--user only applies with --scope mine (other scopes aren't per-person)");
  }
  if (user?.includes("@")) user = await resolveDataUser(org, app, user);

  if (sub === "ls") return dataLs(org, app, rest[0] ?? "", scope, user);
  const key = rest[0];
  if (!key) {
    throw new Error(
      `usage: appato data ${sub} <key>${sub === "set" ? " <value|->" : ""} [--scope shared|readonly|internal|mine] [--user <id|email>]`,
    );
  }
  if (sub === "get") return dataGet(org, app, key, scope, user, args.includes("--json"));
  if (sub === "rm") return dataRm(org, app, key, scope, user);
  if (rest[1] === undefined) {
    throw new Error(
      'usage: appato data set <key> <value|-> — value is JSON (or a plain string); "-" reads stdin',
    );
  }
  return dataSet(org, app, key, rest[1], scope, user);
}

/** GET /data — shared by the overview command, email→id resolution, and the
 * REPL's .tables/.schema. */
async function fetchDataOverview(org, app) {
  const res = await apiFetch(`/api/apps/${org}/${app}/data`);
  const body = /** @type {Wire<DataOverview>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `data overview failed (${res.status})`);
  return body;
}

/** `--user someone@co` → their id, via the overview's `mine` owner list.
 * @twin cli-resolve-user */
async function resolveDataUser(org, app, email) {
  const { users } = await fetchDataOverview(org, app);
  const match = users.find((u) => u.email === email);
  if (match) return match.id;
  const known = users.map((u) => u.email).filter(Boolean);
  throw new Error(
    `no personal data stored for ${email}` +
      (known.length
        ? ` — people with data: ${known.join(", ")}`
        : " — nobody has personal data in this app yet"),
  );
}

async function dataOverviewCmd(org, app) {
  const o = await fetchDataOverview(org, app);
  console.log(`${org}/${app} data — ${formatBytes(o.dbSize)} of ${formatBytes(o.dbLimit)} used`);
  if (o.tables.length > 0) {
    console.log(`tables:`);
    for (const t of o.tables) {
      console.log(`  ${t.name}  ${t.rows} row(s)  (${t.columns.map((c) => c.name).join(", ")})`);
    }
  }
  console.log(`kv keys:`);
  console.log(`  shared    ${o.kv.shared} — every member reads + writes`);
  console.log(`  readonly  ${o.kv.readonly} — the app's server writes; browsers only read`);
  console.log(`  internal  ${o.kv.internal} — server-only; browsers never see it`);
  if (o.users.length > 0) {
    console.log(`personal (mine) data:`);
    for (const u of o.users) {
      console.log(`  ${u.name}${u.email ? ` <${u.email}>` : ""}  ${u.keys} key(s)`);
    }
  }
  if (o.sessions.length > 0) {
    console.log(
      `live now: ${o.sessions.map((s) => `${s.name} (${s.sockets} tab${s.sockets === 1 ? "" : "s"})`).join(", ")}`,
    );
  }
  emit("APPATO_DATA", {
    app: `${org}/${app}`,
    tables: o.tables.length,
    kv_shared: o.kv.shared,
    kv_readonly: o.kv.readonly,
    kv_internal: o.kv.internal,
    people: o.users.length,
    size_bytes: o.dbSize,
    sessions: o.sessions.length,
  });
  for (const t of o.tables) {
    emit("APPATO_TABLE", {
      name: t.name,
      rows: t.rows,
      cols: t.columns.map((c) => c.name).join(","),
    });
  }
}

async function dataLs(org, app, prefix, scope, user) {
  const params = new URLSearchParams({ scope });
  if (user) params.set("user", user);
  if (prefix) params.set("prefix", prefix);
  const res = await apiFetch(`/api/apps/${org}/${app}/data/kv?${params}`);
  const body = /** @type {Wire<DataKvPage>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `data ls failed (${res.status})`);
  for (const e of body.entries) {
    console.log(`${e.key}  ${e.by ? e.by.name : "app server"}  ${ago(e.at)}`);
  }
  if (body.entries.length === 0) {
    console.log(`No keys in ${scope}${prefix ? ` under "${prefix}"` : ""}.`);
  }
  if (body.truncated) {
    console.log(`… more keys exist — narrow with a prefix: appato data ls <prefix>`);
  }
  emit("APPATO_KEYS", {
    app: `${org}/${app}`,
    scope,
    user,
    prefix,
    count: body.entries.length,
    truncated: body.truncated,
  });
  for (const e of body.entries) {
    emit("APPATO_KEY", { key: e.key, by: e.by ? e.by.name : null, at: e.at });
  }
}

/**
 * There is no single-key read on the wire — the list endpoint with the key
 * as its own prefix answers it in one call.
 *
 * `--json` makes stdout nothing but the value, so `appato data get k --json |
 * jq` works: the trailing APPATO_KV line is what forced every scripted
 * consumer to strip a line before parsing. The value itself is printed the
 * same either way (pretty JSON parses fine); only the machine line is
 * dropped. A miss still tells the human on stderr and exits 1.
 */
async function dataGet(org, app, key, scope, user, json = false) {
  const params = new URLSearchParams({ scope, prefix: key });
  if (user) params.set("user", user);
  const res = await apiFetch(`/api/apps/${org}/${app}/data/kv?${params}`);
  const body = /** @type {Wire<DataKvPage>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `data get failed (${res.status})`);
  const hit = body.entries.find((e) => e.key === key);
  if (!hit) {
    console.error(`no key ${JSON.stringify(key)} in ${scope}`);
    if (!json) emit("APPATO_KV", { app: `${org}/${app}`, scope, key, found: false });
    process.exit(1);
  }
  console.log(JSON.stringify(hit.value, null, 2));
  if (json) return;
  emit("APPATO_KV", {
    app: `${org}/${app}`,
    scope,
    key,
    found: true,
    by: hit.by ? hit.by.name : null,
    at: hit.at,
  });
}

async function dataSet(org, app, key, rawValue, scope, user) {
  const raw = rawValue === "-" ? readFileSync(0, "utf8") : rawValue;
  // JSON when it parses, otherwise the literal string — so both
  // `set greeting hello` and `set config '{"x":1}'` do the obvious thing.
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    value = raw;
  }
  const res = await apiFetch(`/api/apps/${org}/${app}/data/kv`, {
    method: "PUT",
    body: JSON.stringify({ scope, ...(user ? { user } : {}), key, value }),
  });
  const body = /** @type {Wire<DataKvPut>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `data set failed (${res.status})`);
  console.log(`✓ set ${scope}:${key}`);
  emit("APPATO_KV_SET", { app: `${org}/${app}`, scope, key });
}

async function dataRm(org, app, key, scope, user) {
  const params = new URLSearchParams({ scope, key });
  if (user) params.set("user", user);
  const res = await apiFetch(`/api/apps/${org}/${app}/data/kv?${params}`, { method: "DELETE" });
  const body = /** @type {Wire<DataKvDelete>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `data rm failed (${res.status})`);
  console.log(body.deleted ? `✓ deleted ${scope}:${key}` : `${scope}:${key} did not exist`);
  emit("APPATO_KV_DELETED", {
    app: `${org}/${app}`,
    scope,
    key,
    existed: body.deleted,
  });
}

/** POST /data/sql — one statement. Any refusal (e.g. the 409 "this statement
 * writes — re-run with --write") throws, which is the existing error style. */
async function postDataSql(org, app, query, write) {
  const res = await apiFetch(`/api/apps/${org}/${app}/data/sql`, {
    method: "POST",
    body: JSON.stringify({ query, write }),
  });
  const body = /** @type {Wire<SqlResult>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `sql failed (${res.status})`);
  return body;
}

async function runDataSql(org, app, stmt, write, json) {
  const result = await postDataSql(org, app, stmt, write);
  if (json) {
    console.log(JSON.stringify(result));
  } else {
    printSqlRows(result.rows);
    console.log(sqlCounts(result));
  }
  emit("APPATO_SQL", {
    app: `${org}/${app}`,
    rows: result.rows.length,
    rows_read: result.rowsRead,
    rows_written: result.rowsWritten,
    truncated: result.truncated,
    write,
  });
}

/** Column-aligned rows, sqlite3-column-mode-style: NULL spelled out, cell
 * display capped at 40 chars (the full value is one `data get` away). */
function printSqlRows(rows) {
  if (rows.length === 0) return;
  const cols = Object.keys(rows[0]);
  const cell = (v) => {
    if (v === null || v === undefined) return "NULL";
    const s = typeof v === "string" ? v : JSON.stringify(v);
    return s.length > 40 ? s.slice(0, 39) + "…" : s;
  };
  const grid = rows.map((r) => cols.map((c) => cell(r[c])));
  const widths = cols.map((c, i) => Math.max(c.length, ...grid.map((g) => g[i].length)));
  console.log(cols.map((c, i) => c.padEnd(widths[i])).join("  "));
  console.log(widths.map((w) => "-".repeat(w)).join("  "));
  for (const g of grid)
    console.log(
      g
        .map((s, i) => s.padEnd(widths[i]))
        .join("  ")
        .trimEnd(),
    );
}

function sqlCounts(result) {
  return `${result.rows.length} row(s) — ${result.rowsRead} read, ${result.rowsWritten} written${result.truncated ? " (truncated to 500 rows)" : ""}`;
}

/**
 * Interactive SQL (TTY only — piped stdin is handled in data()). Statements
 * buffer until a line ends with `;`, sqlite3-style; dot-commands are single
 * lines and borrow sqlite3's names so muscle memory transfers. Write mode
 * is OFF until `.write on` — errors print and the loop continues.
 */
async function dataSqlRepl(org, app) {
  let write = false;
  let buffer = "";
  console.log(
    `SQL on ${org}/${app} — read-only (.write on to allow writes; .help for commands; end statements with ;)`,
  );
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const prompt = () => {
    rl.setPrompt(buffer ? "   ...> " : `${org}/${app}> `);
    rl.prompt();
  };
  prompt();
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!buffer && trimmed === "") {
      prompt();
      continue;
    }
    if (!buffer && trimmed.startsWith(".")) {
      if (trimmed === ".quit" || trimmed === ".exit") break;
      try {
        write = await dataDotCommand(trimmed, org, app, write);
      } catch (err) {
        console.error(`error: ${err.message}`);
      }
      prompt();
      continue;
    }
    buffer += (buffer ? "\n" : "") + line;
    if (!buffer.trim().endsWith(";")) {
      prompt();
      continue;
    }
    const stmt = buffer.trim().replace(/;$/, "");
    buffer = "";
    try {
      const result = await postDataSql(org, app, stmt, write);
      printSqlRows(result.rows);
      console.log(sqlCounts(result));
    } catch (err) {
      console.error(`error: ${err.message}`);
    }
    prompt();
  }
  rl.close();
}

/** The REPL's dot-commands (`.quit`/`.exit` are handled by the caller).
 * Returns the write mode for subsequent statements. */
async function dataDotCommand(cmd, org, app, write) {
  const [name, arg] = cmd.split(/\s+/);
  if (name === ".help") {
    console.log(`.tables            list the app's SQL tables
.schema [table]    show CREATE statements (all tables, or one)
.write on|off      allow/refuse writing statements (bare .write: show mode)
.quit / .exit      leave (Ctrl-D works too)
Anything else is SQL — end each statement with ;`);
  } else if (name === ".tables") {
    const { tables } = await fetchDataOverview(org, app);
    if (tables.length === 0) console.log("(no tables)");
    for (const t of tables) console.log(t.name);
  } else if (name === ".schema") {
    const { tables } = await fetchDataOverview(org, app);
    if (arg && !tables.some((t) => t.name === arg)) console.error(`no table "${arg}"`);
    else if (tables.length === 0) console.log("(no tables)");
    else for (const t of tables) if (!arg || t.name === arg) console.log(t.sql);
  } else if (name === ".write") {
    if (!arg) console.log(`write mode is ${write ? "on" : "off"}`);
    else if (arg === "on") {
      write = true;
      console.log("⚠ write mode ON — statements now change the app's live data");
    } else if (arg === "off") {
      write = false;
      console.log("write mode off");
    } else console.error("usage: .write on|off");
  } else {
    console.error(`unknown command ${name} — .help lists commands`);
  }
  return write;
}

// ---------------------------------------------------------------------------
// cli/src/files.mjs

/**
 * The Files tool (docs/FILES.md, docs/TOOLS.md "The Data tool"): the operator
 * view over the app's uploaded blobs — the file counterpart to `appato data`. Scopes
 * are bypassed the same way (app-builder access is the gate), and every upload,
 * delete, and read of someone else's `mine` files is attributed and logged to
 * the app's timeline server-side. The APPATO_* lines are part of the machine
 * contract (see push above).
 */
async function files(args = []) {
  const { org, app } = appTarget(args);
  // Positionals: only the KNOWN flags are flags — everything else is a value
  // (a key or a path may legitimately dash-lead). Mirrors data()'s parser.
  const positionals = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--scope" || a === "--user" || a === "--type" || a === "--app" || a === "-o") i++;
    else if (a.startsWith("--")) throw new Error(`unknown flag ${a} — see: appato (usage)`);
    else positionals.push(a);
  }
  const [sub, ...rest] = positionals;

  if (!sub) return filesOverviewCmd(org, app);

  if (!["ls", "get", "put", "rm"].includes(sub)) {
    throw new Error(
      `unknown files command "${sub}" — use: ls | get | put | rm (bare \`appato files\` shows the overview)`,
    );
  }

  const scope = flagValue(args, "--scope") ?? "shared";
  if (!["shared", "mine", "readonly", "internal"].includes(scope)) {
    throw new Error("--scope must be one of: shared, mine, readonly, internal");
  }
  let user = flagValue(args, "--user");
  if (scope === "mine" && !user) {
    throw new Error("--scope mine needs --user <id|email> — whose personal files?");
  }
  if (scope !== "mine" && user) {
    throw new Error("--user only applies with --scope mine (other scopes aren't per-person)");
  }
  if (user?.includes("@")) user = await resolveFilesUser(org, app, user);

  if (sub === "ls") return filesLs(org, app, rest[0] ?? "", scope, user);
  if (sub === "put") {
    if (!rest[0]) {
      throw new Error(
        "usage: appato files put <path> [<key>] [--scope shared|readonly|internal|mine] [--user <id|email>] [--type <mime>]",
      );
    }
    return filesPut(org, app, rest[0], rest[1], scope, user, flagValue(args, "--type"));
  }
  const key = rest[0];
  if (!key) {
    throw new Error(
      `usage: appato files ${sub} <key> [--scope shared|readonly|internal|mine] [--user <id|email>]`,
    );
  }
  if (sub === "get") return filesGet(org, app, key, scope, user, flagValue(args, "-o"));
  return filesRm(org, app, key, scope, user);
}

/** GET /files — shared by the overview command and email→id resolution. */
async function fetchFilesOverview(org, app) {
  const res = await apiFetch(`/api/apps/${org}/${app}/files`);
  const body = /** @type {Wire<FilesOverview>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `files overview failed (${res.status})`);
  return body;
}

/** `--user someone@co` → their id, via the overview's `mine` owner list.
 * @twin cli-resolve-user */
async function resolveFilesUser(org, app, email) {
  const { users } = await fetchFilesOverview(org, app);
  const match = users.find((u) => u.email === email);
  if (match) return match.id;
  const known = users.map((u) => u.email).filter(Boolean);
  throw new Error(
    `no personal files stored for ${email}` +
      (known.length
        ? ` — people with files: ${known.join(", ")}`
        : " — nobody has personal files in this app yet"),
  );
}

async function filesOverviewCmd(org, app) {
  const o = await fetchFilesOverview(org, app);
  console.log(`${org}/${app} files:`);
  console.log(
    `  shared    ${o.scopes.shared.count} file(s), ${formatBytes(o.scopes.shared.bytes)} — every member reads + writes`,
  );
  console.log(
    `  readonly  ${o.scopes.readonly.count} file(s), ${formatBytes(o.scopes.readonly.bytes)} — the app's server writes; browsers only read`,
  );
  console.log(
    `  internal  ${o.scopes.internal.count} file(s), ${formatBytes(o.scopes.internal.bytes)} — server-only; browsers never see it`,
  );
  if (o.users.length > 0) {
    console.log(`personal (mine) files:`);
    for (const u of o.users) {
      console.log(
        `  ${u.name}${u.email ? ` <${u.email}>` : ""}  ${u.count} file(s), ${formatBytes(u.bytes)}`,
      );
    }
  }
  console.log(
    `quota: ${o.totalCount} of ${o.maxCount} files · ${formatBytes(o.totalBytes)} of ${formatBytes(o.maxBytes)}`,
  );
  emit("APPATO_FILES", {
    app: `${org}/${app}`,
    shared: o.scopes.shared.count,
    readonly: o.scopes.readonly.count,
    internal: o.scopes.internal.count,
    people: o.users.length,
    total: o.totalCount,
    bytes: o.totalBytes,
  });
}

async function filesLs(org, app, prefix, scope, user) {
  const params = new URLSearchParams({ scope });
  if (user) params.set("user", user);
  if (prefix) params.set("prefix", prefix);
  const res = await apiFetch(`/api/apps/${org}/${app}/files/ls?${params}`);
  const body = /** @type {Wire<FilesPage>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `files ls failed (${res.status})`);
  for (const f of body.files) {
    console.log(
      `${f.key}  ${formatBytes(f.size)}  ${f.contentType}  ${f.by ? f.by.name : "app server"}  ${f.at ? ago(f.at) : "—"}`,
    );
  }
  if (body.files.length === 0) {
    console.log(`No files in ${scope}${prefix ? ` under "${prefix}"` : ""}.`);
  }
  // One page, like `data ls` — a cursor means more exist; narrow with a prefix.
  if (body.cursor) {
    console.log(`… more files exist — narrow with a prefix: appato files ls <prefix>`);
  }
  emit("APPATO_FILE_LIST", {
    app: `${org}/${app}`,
    scope,
    user,
    prefix,
    count: body.files.length,
    truncated: Boolean(body.cursor),
  });
  for (const f of body.files) {
    emit("APPATO_FILE", {
      key: f.key,
      size: f.size,
      type: f.contentType,
      by: f.by ? f.by.name : null,
      at: f.at,
    });
  }
}

async function filesGet(org, app, key, scope, user, outPath) {
  // Dumping binary to a terminal is hostile: require -o or a pipe on a TTY.
  if (!outPath && process.stdout.isTTY) {
    throw new Error("won't write binary to a terminal — use -o <path> or pipe the output");
  }
  const params = new URLSearchParams({ scope, key });
  if (user) params.set("user", user);
  const res = await apiFetch(`/api/apps/${org}/${app}/files/file?${params}`);
  if (res.status === 404) {
    console.error(`no file ${JSON.stringify(key)} in ${scope}`);
    emit("APPATO_FILE", { app: `${org}/${app}`, scope, key, found: false });
    process.exit(1);
  }
  if (!res.ok) {
    // File bytes (GET /file) are out of the typed scope; only the error is read.
    const body = /** @type {any} */ (await res.json().catch(() => ({})));
    throw apiResponseError(res, body, `files get failed (${res.status})`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const type = res.headers.get("content-type") || "application/octet-stream";
  if (outPath) writeFileSync(outPath, buf);
  else process.stdout.write(buf);
  // With -o the bytes are in the file, so the machine line rides stdout as
  // usual; when the bytes are streamed to stdout it goes to STDERR instead, so
  // a pipe (`appato files get k | …`) or redirect stays the pure file bytes.
  emit(
    "APPATO_FILE_SAVED",
    { app: `${org}/${app}`, scope, key, size: buf.length, type, to: outPath },
    !outPath,
  );
}

async function filesPut(org, app, path, key, scope, user, type) {
  if (!existsSync(path)) throw new Error(`no such file: ${path}`);
  const body = readFileSync(path);
  const src = basename(path);
  const name = key || src;
  // A tiny, local extension→MIME map — the common uploads, nothing more. The
  // server never trusts it (it stores whatever content-type it's handed); it's
  // only so `put logo.png` does the obvious thing without a --type flag.
  const types = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    svg: "image/svg+xml",
    pdf: "application/pdf",
    txt: "text/plain",
    md: "text/markdown",
    json: "application/json",
    csv: "text/csv",
    html: "text/html",
    css: "text/css",
    js: "text/javascript",
    mp4: "video/mp4",
    webm: "video/webm",
    mp3: "audio/mpeg",
    wav: "audio/wav",
  };
  const ext = src.includes(".") ? src.slice(src.lastIndexOf(".") + 1).toLowerCase() : "";
  const contentType = type || types[ext] || "application/octet-stream";
  const params = new URLSearchParams({ scope, key: name });
  if (user) params.set("user", user);
  const res = await apiFetch(`/api/apps/${org}/${app}/files/file?${params}`, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body,
  });
  // Blob upload (PUT /file) is out of the typed scope; only the error is read.
  const resBody = /** @type {any} */ (await res.json().catch(() => ({})));
  if (!res.ok) throw apiResponseError(res, resBody, `files put failed (${res.status})`);
  console.log(`✓ uploaded ${scope}:${name} (${formatBytes(body.length)})`);
  emit("APPATO_FILE_PUT", {
    app: `${org}/${app}`,
    scope,
    key: name,
    size: body.length,
    type: contentType,
  });
}

async function filesRm(org, app, key, scope, user) {
  const params = new URLSearchParams({ scope, key });
  if (user) params.set("user", user);
  const res = await apiFetch(`/api/apps/${org}/${app}/files/file?${params}`, { method: "DELETE" });
  const body = /** @type {Wire<FileDelete>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `files rm failed (${res.status})`);
  console.log(body.deleted ? `✓ deleted ${scope}:${key}` : `${scope}:${key} did not exist`);
  emit("APPATO_FILE_DELETED", {
    app: `${org}/${app}`,
    scope,
    key,
    existed: body.deleted,
  });
}

// ---------------------------------------------------------------------------
// cli/src/webhook.mjs

/**
 * Provisioned public capabilities. Labels are the stable code contract; URLs
 * are secret values minted and revoked by the platform.
 */
async function webhook(args = []) {
  const { org, app } = appConfig();
  const positional = args.filter((a) => !a.startsWith("-"));
  const [sub = "list", label] = positional;
  const base = `/api/apps/${org}/${app}/webhooks`;

  if (sub === "create" || sub === "request") {
    if (!label) throw new Error(`usage: appato webhook ${sub} <label>`);
    const res = await apiFetch(base, {
      method: "POST",
      body: JSON.stringify({ label }),
    });
    const body = /** @type {Wire<WebhookCreated>} */ (await res.json());
    if (!res.ok) throw apiResponseError(res, body, `webhook request failed (${res.status})`);
    if (args.includes("--json")) {
      console.log(JSON.stringify(body));
      return;
    }
    console.log(
      `${body.created ? "✓ provisioned" : "✓ already provisioned"} "${body.label}"\n${body.url}`,
    );
    emit("APPATO_WEBHOOK", {
      app: `${org}/${app}`,
      label: body.label,
      url: body.url,
      created_at: body.createdAt,
      created: body.created,
    });
    return;
  }

  if (sub === "delete" || sub === "rm" || sub === "revoke") {
    if (!label) throw new Error(`usage: appato webhook ${sub} <label>`);
    const res = await apiFetch(`${base}/${encodeURIComponent(label)}`, { method: "DELETE" });
    const body = /** @type {Wire<{ ok: true; deleted: true }>} */ (await res.json());
    if (!res.ok) throw apiResponseError(res, body, `webhook revoke failed (${res.status})`);
    console.log(`✓ revoked "${label}"`);
    emit("APPATO_WEBHOOK_DELETED", { app: `${org}/${app}`, label });
    return;
  }

  if (sub !== "list") {
    throw new Error(
      `unknown webhook command "${sub}" — use: list | create <label> | delete <label>`,
    );
  }
  const res = await apiFetch(base);
  const body = /** @type {Wire<WebhookList>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `webhook list failed (${res.status})`);
  if (args.includes("--json")) {
    console.log(JSON.stringify(body));
    return;
  }
  if (body.webhooks.length === 0) {
    console.log(`No webhooks. Request one with: appato webhook create <label>`);
  } else {
    for (const hook of body.webhooks) {
      console.log(`${hook.label}  ${hook.url}`);
      emit("APPATO_WEBHOOK", {
        app: `${org}/${app}`,
        label: hook.label,
        url: hook.url,
        created_at: hook.createdAt,
      });
    }
  }
  emit("APPATO_WEBHOOKS", { app: `${org}/${app}`, count: body.webhooks.length });
}

// ---------------------------------------------------------------------------
// cli/src/domain.mjs

/**
 * Custom domains (docs/CUSTOM_DOMAINS.md "The interface"). The workspace owns
 * registrations; an app takes ONE hostname under them (CD3). Five verbs: the
 * list, one search per command (never a loop — every check is a live registry
 * query, CD16), `buy` (free and instant on an owned domain, an admin-approved
 * order otherwise), `detach`, which only ever stops serving a hostname, and
 * `transfer-out`, which RECORDS a request for an operator to fulfil. No auth
 * code ever crosses this wire, so there is none for the human to type into an
 * agent.
 *
 * Anchored on the app like `data`/`files`: the org comes from the checkout (or
 * `--app org/slug`), and `buy` attaches to that app.
 */
async function domain(args = []) {
  const { org, app } = appTarget(args);
  // Positionals: only the KNOWN flags are flags — a search term or hostname
  // may not dash-lead, but an unknown --flag is a typo worth reporting.
  // Mirrors data()'s parser.
  const positionals = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--json" || a === "--no-wait") continue;
    if (a === "--tld" || a === "--app") i++;
    else if (a.startsWith("--")) throw new Error(`unknown flag ${a} — see: appato (usage)`);
    else positionals.push(a);
  }
  const [sub = "list", ...rest] = positionals;
  const json = args.includes("--json");

  if (sub === "list") return domainListCmd(org, json);
  if (sub === "search") return domainSearchCmd(org, rest, flagValue(args, "--tld"), json);
  if (sub === "buy") {
    if (!rest[0]) throw new Error("usage: appato domain buy <hostname>");
    return domainBuyCmd(org, app, rest[0], { wait: !args.includes("--no-wait"), json });
  }
  if (sub === "detach") {
    if (!rest[0]) throw new Error("usage: appato domain detach <hostname>");
    return domainDetachCmd(org, rest[0], json);
  }
  if (sub === "transfer-out") {
    if (!rest[0]) throw new Error("usage: appato domain transfer-out <domain>");
    return domainTransferOutCmd(org, rest[0], json);
  }
  throw new Error(
    `unknown domain command "${sub}" — use: list | search <query…> | buy <hostname> | detach <hostname> | transfer-out <domain>`,
  );
}

const money = (cents) => `$${(cents / 100).toFixed(2)}`;

/**
 * The registrar's rate limit (CD16) has no `code` on the wire — just the
 * message and when it lifts — so the CLI names it, and the agent learns "stop
 * searching" from a stable code instead of prose.
 */
function rateLimited(res, body) {
  const when = typeof body?.retryAt === "number" ? ` — try again ${until(body.retryAt)}` : "";
  return apiResponseError(
    res,
    {
      ...body,
      code: "registrar_rate_limited",
      error: `${body?.error || "the domain registrar is rate-limiting us"}${when}`,
    },
    "the domain registrar is rate-limiting us",
  );
}

/** GET the workspace's domains. */
async function fetchDomains(org) {
  const res = await apiFetch(`/api/orgs/${org}/custom-domains`);
  const body = /** @type {Wire<DomainList>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `domain list failed (${res.status})`);
  return body;
}

async function domainListCmd(org, json) {
  const body = await fetchDomains(org);
  if (json) {
    console.log(JSON.stringify(body));
    return;
  }
  if (body.domains.length === 0) {
    console.log("No domains yet. Find one with: appato domain search <keyword or name>");
  }
  for (const d of body.domains) {
    const expiry = d.expiresAt ? `  renews ${until(d.expiresAt)}` : "";
    const price = d.renewalCents === null ? "" : `  ${money(d.renewalCents)}/yr`;
    console.log(`${d.domain}  ${d.state}${expiry}${price}`);
    for (const h of d.hostnames) {
      console.log(h.app ? `  ● ${h.hostname} → ${h.app}` : `  ○ ${h.hostname} (unattached)`);
    }
  }
  for (const d of body.domains) {
    for (const h of d.hostnames) emitHostname(h);
  }
}

function emitHostname(h) {
  emit("APPATO_DOMAIN", {
    hostname: h.hostname,
    domain: h.domain,
    state: h.state,
    app: h.app,
    url: `https://${h.hostname}`,
  });
}

/**
 * ONE registrar call per command (CD16). The positional words are joined into
 * a single query, so the agent brainstorms candidates itself and checks them
 * all at once — `search team lunch tool` and `search lunch.acme.com
 * lunchtool.com` are both one round trip.
 */
async function domainSearchCmd(org, words, tld, json) {
  const query = words.join(" ").trim();
  if (!query) throw new Error("usage: appato domain search <keyword or name…> [--tld com,app]");
  const tlds = (tld ?? "")
    .split(",")
    .map((t) => t.trim().replace(/^\./, ""))
    .filter(Boolean);
  const res = await apiFetch(`/api/orgs/${org}/custom-domains/search`, {
    method: "POST",
    body: JSON.stringify({ query, ...(tlds.length > 0 ? { tlds } : {}) }),
  });
  const body = /** @type {Wire<DomainSearch>} */ (await res.json());
  if (res.status === 429) throw rateLimited(res, body);
  if (!res.ok) throw apiResponseError(res, body, `domain search failed (${res.status})`);
  if (json) {
    console.log(JSON.stringify(body));
    return;
  }
  if (body.results.length === 0) console.log("No candidates — try other words or --tld.");
  for (const r of body.results) {
    console.log(
      r.available
        ? `✓ ${r.domain}  ${money(r.priceCents)}/yr (renews ${money(r.renewalCents)})`
        : `✗ ${r.domain}  taken`,
    );
  }
  for (const r of body.results) {
    emit("APPATO_DOMAIN_CANDIDATE", {
      domain: r.domain,
      available: r.available,
      price_cents: r.priceCents,
      renewal_cents: r.renewalCents,
    });
  }
}

async function domainBuyCmd(org, app, hostname, { wait, json }) {
  const res = await apiFetch(`/api/orgs/${org}/custom-domains/hostnames`, {
    method: "POST",
    body: JSON.stringify({ hostname, app }),
  });
  const body = /** @type {Wire<HostnameAttach>} */ (await res.json());
  if (res.status === 429) throw rateLimited(res, body);
  if (!res.ok) throw apiResponseError(res, body, `domain buy failed (${res.status})`);
  if (json) {
    // The raw-body escape hatch, like every other --json: it reports the
    // request's own outcome and never waits on the order.
    console.log(JSON.stringify(body));
    return;
  }

  if (body.kind === "attached") {
    const h = body.hostname;
    console.log(`✓ https://${h.hostname} → ${h.app}`);
    emitHostname(h);
    return;
  }

  const order = body.order;
  const renewal = order.renewalCents === null ? "" : `, renews ${money(order.renewalCents)}/yr`;
  console.log(`${order.domain} — ${money(order.priceCents)} for the first year${renewal}`);
  if (order.checkoutUrl) {
    console.log(order.checkoutUrl);
    console.log(
      "Open this link to approve the purchase (a workspace admin must approve; share the link if that isn't you)",
    );
  }
  emit("APPATO_DOMAIN_ORDER", {
    hostname: order.hostname,
    domain: order.domain,
    order: order.id,
    state: order.state,
    price_cents: order.priceCents,
    checkout_url: order.checkoutUrl,
    expires_at: order.expiresAt,
  });
  if (!wait) {
    console.log(
      `Not waiting. \`appato domain\` shows it once it's live, and \`appato domain buy ${order.hostname}\` resumes this same order.`,
    );
    return;
  }
  await waitForOrder(org, order.id, order.hostname);
}

/** What each non-terminal order state means, printed once per change. */
const ORDER_PROGRESS = {
  pending_approval: "waiting for approval…",
  pending_payment: "waiting for payment…",
  paid: "paid — registering…",
  registering: "paid — registering…",
};

/**
 * Wait for the order the human is approving in a browser. There is NO fixed
 * timeout and no sleep budget (CD19): the order carries its own deadline and
 * the server marks it `expired`, so every exit here is content-derived.
 */
async function waitForOrder(org, id, hostname) {
  let note = null;
  for (;;) {
    await sleep(POLL_INTERVAL_MS);
    const res = await apiFetch(`/api/orgs/${org}/custom-domains/orders/${id}`);
    const body = /** @type {Wire<DomainOrderDetail>} */ (await res.json());
    if (!res.ok) throw apiResponseError(res, body, `couldn't read the order (${res.status})`);
    const order = body.order;
    const progress = ORDER_PROGRESS[order.state];
    if (progress && progress !== note) {
      note = progress;
      console.log(progress);
    }
    if (order.state === "active") {
      // The registration landed, but CD3 refused the attach — the app took
      // another hostname while the order was in flight. Never print a live
      // URL, and never emit `active`, for a host that answers nothing.
      if (!body.hostname) {
        console.log(
          `✓ ${order.domain} is registered, but not attached to this app (it already has a hostname) — \`appato domain\` shows it`,
        );
        emit("APPATO_DOMAIN", {
          hostname: order.hostname,
          domain: order.domain,
          state: "detached",
          app: null,
          url: null,
        });
        return;
      }
      console.log(`✓ https://${hostname} is live`);
      emitHostname(body.hostname);
      return;
    }
    if (order.state === "failed") {
      const reason = order.failedReason || "the purchase failed";
      console.error(`✗ ${hostname} was not registered — ${reason}`);
      emit("APPATO_ERROR", { code: "domain_order_failed", message: reason }, true);
      process.exit(2);
    }
    if (order.state === "expired") {
      console.error(`✗ the order for ${hostname} expired before it was approved`);
      emit(
        "APPATO_ERROR",
        { code: "domain_order_expired", message: "the order expired before it was approved" },
        true,
      );
      process.exit(2);
    }
  }
}

async function domainDetachCmd(org, hostname, json) {
  const res = await apiFetch(
    `/api/orgs/${org}/custom-domains/hostnames/${encodeURIComponent(hostname)}`,
    { method: "DELETE" },
  );
  const body = /** @type {Wire<HostnameDetach>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `domain detach failed (${res.status})`);
  if (json) {
    console.log(JSON.stringify(body));
    return;
  }
  console.log(`✓ detached ${body.hostname} (the registration is untouched)`);
  emit("APPATO_DOMAIN", {
    hostname: body.hostname,
    domain: body.domain,
    state: "detached",
    app: null,
    // It stopped serving: there is no URL to hand back.
    url: null,
  });
}

/**
 * Transfer a domain to another registrar (CD14). The registrar API has no
 * transfer, unlock or auth-code verb yet, so this RECORDS the request and an
 * appato operator sends the authorization code to the registrant's email
 * within ICANN's five days. No code crosses this wire: the agent never sees
 * one and must never ask the human for one.
 */
async function domainTransferOutCmd(org, domain, json) {
  const res = await apiFetch(
    `/api/orgs/${org}/custom-domains/${encodeURIComponent(domain)}/transfer-out`,
    { method: "POST" },
  );
  const body = /** @type {Wire<DomainTransferOut>} */ (await res.json());
  // No registrar call happens here any more, so there is no rate limit to
  // surface — a 409 (not active, or inside ICANN's 60-day lock) carries its
  // own message, including the date.
  if (!res.ok) throw apiResponseError(res, body, `domain transfer-out failed (${res.status})`);
  if (json) {
    console.log(JSON.stringify(body));
    return;
  }
  console.log(`Transfer-out requested for ${domain}.`);
  console.log(
    "An appato operator will unlock the domain and send the authorization code to the registrant email on file within five business days.",
  );
  console.log(
    "Once the transfer completes, appato stops renewing this domain and its hostnames stop serving — your apps stay reachable at their appato.app addresses.",
  );
  emit("APPATO_DOMAIN_TRANSFER", { domain, status: body.status });
}

// ---------------------------------------------------------------------------
// cli/src/email.mjs

function printCapability(org, app, capability) {
  console.log(`Address: ${capability.namespace}`);
  console.log(
    `Inbound: ${capability.state.inbound}${capability.pauseReason.inbound ? ` — ${capability.pauseReason.inbound}` : ""}`,
  );
  console.log(
    `Outbound: ${capability.state.outbound}${capability.pauseReason.outbound ? ` — ${capability.pauseReason.outbound}` : ""}`,
  );
  if (!capability.providerAvailable && capability.providerError) {
    console.log(`Provider: unavailable — ${capability.providerError}`);
  }
  emit("APPATO_EMAIL", {
    app: `${org}/${app}`,
    namespace: capability.namespace,
    inbound: capability.state.inbound,
    outbound: capability.state.outbound,
    desired_inbound: capability.desired.inbound,
    desired_outbound: capability.desired.outbound,
  });
}

async function emailCommand(args = []) {
  const { org, app } = appConfig();
  const positional = args.filter(
    (value, index) => !value.startsWith("-") && !args[index - 1]?.startsWith("-"),
  );
  const [sub = "status", direction] = positional;
  const base = `/api/apps/${org}/${app}/email`;

  if (sub === "enable" || sub === "disable") {
    if (!["inbound", "outbound", "both"].includes(direction)) {
      throw new Error(`usage: appato email ${sub} inbound|outbound|both`);
    }
    const res = await apiFetch(`${base}/capability`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ direction, enabled: sub === "enable" }),
    });
    const body = /** @type {Wire<EmailCapability>} */ (await res.json());
    if (!res.ok) throw apiResponseError(res, body, `email ${sub} failed (${res.status})`);
    console.log(
      `✓ ${sub === "enable" ? "enabled" : "disabled"} ${direction} email for ${body.namespace}`,
    );
    emit("APPATO_EMAIL_READY", {
      app: `${org}/${app}`,
      direction,
      enabled: sub === "enable",
      inbound: body.state.inbound,
      outbound: body.state.outbound,
    });
    return;
  }

  if (sub === "status") {
    const res = await apiFetch(base);
    const body = /** @type {Wire<EmailCapability>} */ (await res.json());
    if (!res.ok) throw apiResponseError(res, body, `email status failed (${res.status})`);
    if (args.includes("--json")) console.log(JSON.stringify(body));
    else printCapability(org, app, body);
    return;
  }

  if (sub === "logs" || sub === "list") {
    const query = new URLSearchParams();
    for (const [flag, key] of [
      ["--direction", "direction"],
      ["--status", "status"],
      ["--from", "from"],
      ["--to", "to"],
      ["--alias", "alias"],
      ["--category", "category"],
      ["--limit", "limit"],
      ["--cursor", "cursor"],
    ]) {
      const value = flagValue(args, flag);
      if (value !== undefined) query.set(key, value);
    }
    const shortLimit = flagValue(args, "-n");
    if (shortLimit !== undefined && !query.has("limit")) query.set("limit", shortLimit);
    const since = flagValue(args, "--since");
    if (since) query.set("after", String(parseSince(since)));
    const res = await apiFetch(`${base}/messages?${query}`);
    const body = /** @type {Wire<EmailMessages>} */ (await res.json());
    if (!res.ok) throw apiResponseError(res, body, `email logs failed (${res.status})`);
    if (args.includes("--json")) {
      console.log(JSON.stringify(body));
    } else if (!body.messages.length) {
      console.log("No email messages in this window.");
    } else {
      for (const message of body.messages) {
        console.log(
          `${new Date(message.occurredAt).toISOString()}  ${message.direction.padEnd(8)}  ${message.state.padEnd(18)}  ${message.from ?? "—"} → ${message.to ?? "—"}  ${message.subject}`,
        );
        emit("APPATO_EMAIL_MESSAGE", {
          app: `${org}/${app}`,
          id: message.id,
          direction: message.direction,
          status: message.state,
          from: message.from,
          to: message.to,
          subject: message.subject,
          occurred_at: message.occurredAt,
        });
      }
    }
    emit("APPATO_EMAILS", {
      app: `${org}/${app}`,
      count: body.messages.length,
      next_cursor: body.nextCursor,
    });
    return;
  }

  if (sub === "get") {
    if (!direction) throw new Error("usage: appato email get <message-id> [--body] [--json]");
    const res = await apiFetch(`${base}/messages/${encodeURIComponent(direction)}`);
    const body = /** @type {Wire<EmailMessage>} */ (await res.json());
    if (!res.ok) throw apiResponseError(res, body, `email get failed (${res.status})`);
    if (args.includes("--json")) {
      // Bodies are sensitive content: --json carries them only with --body,
      // same as the human view.
      const { body: content, ...metadata } = body;
      console.log(JSON.stringify(args.includes("--body") ? body : metadata));
      return;
    }
    console.log(`${body.direction} ${body.state} — ${body.id}`);
    console.log(`${body.from ?? "—"} → ${body.to ?? "—"}`);
    console.log(`Subject: ${body.subject}`);
    console.log(`When: ${new Date(body.occurredAt).toISOString()}`);
    if (args.includes("--body")) {
      console.log("");
      console.log(body.body.text ?? body.body.html ?? "(no body)");
    }
    emit("APPATO_EMAIL_MESSAGE", {
      app: `${org}/${app}`,
      id: body.id,
      direction: body.direction,
      status: body.state,
      from: body.from,
      to: body.to,
      subject: body.subject,
      occurred_at: body.occurredAt,
    });
    return;
  }

  throw new Error(`unknown email command "${sub}" — use: status | enable | disable | logs | get`);
}

// ---------------------------------------------------------------------------
// cli/src/settings.mjs

// The app settings that live on the platform rather than in appato.json
// (docs/SYNC.md S41): a change here is a settings write, never a version, so
// it deploys nothing and reloads no open tab.

const DESCRIBE_USAGE = 'usage: appato describe [--title "..."] [--description "..."]';

/**
 * `appato describe`: the app's title and description — what the workspace
 * listing and the console show. With no flags it reads them; with either flag
 * it sets that one and leaves the other alone. The console edits the same two
 * fields, so what is printed is always read back from the platform.
 */
async function describe(args = []) {
  const { org, app } = appConfig();
  const change = {};
  for (const [flag, key] of [
    ["--title", "title"],
    ["--description", "description"],
  ]) {
    if (!args.includes(flag)) continue;
    const value = flagValue(args, flag);
    // A missing value would otherwise read the NEXT flag as the title.
    if (value === undefined || value.startsWith("--")) throw new Error(DESCRIBE_USAGE);
    change[key] = value;
  }
  if (Object.keys(change).length > 0) {
    const res = await apiFetch(`/api/apps/${org}/${app}`, {
      method: "PATCH",
      body: JSON.stringify(change),
    });
    const body = /** @type {Wire<{ ok: true }>} */ (await res.json());
    if (!res.ok) throw apiResponseError(res, body, `describe failed (${res.status})`);
  }
  const res = await apiFetch(`/api/apps/${org}/${app}`);
  const state = /** @type {Wire<AppDetail>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, state, `couldn't read ${org}/${app} (${res.status})`);
  console.log(`${Object.keys(change).length > 0 ? "✓ " : ""}title:       ${state.title}`);
  console.log(`${Object.keys(change).length > 0 ? "  " : ""}description: ${state.description}`);
  emit("APPATO_DESCRIPTION", {
    app: `${org}/${app}`,
    title: state.title,
    description: state.description,
  });
}

/** Who may open the app under each policy (docs/AUTHORIZATION.md). */
const POLICIES = {
  workspace: "every workspace member",
  restricted: "members can see it; only its users, builders and admins can open it",
  private: "only its users, builders and admins can see or open it",
  public: "every workspace member, plus anyone on the internet on the paths appato.json lists",
};

/** What each sign-in setting admits on a PUBLIC app (docs/PUBLIC.md U16). */
const SIGNINS = {
  members:
    "appato.signIn() admits workspace members only (appato access --signin anyone opens it to any appato account)",
  anyone: "any appato account can sign in, after one consent screen",
};

const ACCESS_USAGE = `usage: appato access [${Object.keys(POLICIES).join("|")}] [--signin ${Object.keys(SIGNINS).join("|")}]`;

/**
 * `appato access [policy] [--signin <who>]`: the app's two exposure settings —
 * who may open it, and who may sign in to a public one — the console's Access
 * tab in one command. Either part sets what it names; with neither it reads
 * both. The platform keeps its rules: making an app public, taking it private
 * again, and changing who may sign in all need a workspace admin
 * (docs/PUBLIC.md U11/U16); any other change needs the app's lead or an admin.
 * Public still serves only the paths the LIVE version lists (U1).
 */
async function access(args = []) {
  const { org, app } = appConfig();
  /** @type {string | undefined} */
  let policy;
  /** @type {string | undefined} */
  let signin;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--signin") {
      // The value is consumed here, so it can never also read as the policy.
      signin = args[i + 1];
      if (signin === undefined || !Object.hasOwn(SIGNINS, signin)) throw new Error(ACCESS_USAGE);
      i += 1;
      continue;
    }
    if (arg.startsWith("-") || policy !== undefined || !Object.hasOwn(POLICIES, arg)) {
      throw new Error(ACCESS_USAGE);
    }
    policy = arg;
  }
  // The policy first: the sign-in setting only means anything once the app is
  // public, so `appato access public --signin anyone` works in one command.
  if (policy !== undefined) {
    const res = await apiFetch(`/api/apps/${org}/${app}/access/policy`, {
      method: "POST",
      body: JSON.stringify({ policy }),
    });
    const body = /** @type {Wire<{ ok: true }>} */ (await res.json());
    if (!res.ok) throw apiResponseError(res, body, `access ${policy} failed (${res.status})`);
  }
  if (signin !== undefined) {
    const res = await apiFetch(`/api/apps/${org}/${app}/access/signin`, {
      method: "POST",
      body: JSON.stringify({ policy: signin }),
    });
    const body = /** @type {Wire<{ ok: true }>} */ (await res.json());
    if (!res.ok)
      throw apiResponseError(res, body, `access --signin ${signin} failed (${res.status})`);
  }
  const changed = policy !== undefined || signin !== undefined;
  const res = await apiFetch(`/api/apps/${org}/${app}/governance`);
  const gov = /** @type {Wire<AppGovernance>} */ (await res.json());
  if (!res.ok)
    throw apiResponseError(res, gov, `couldn't read ${org}/${app}'s access (${res.status})`);
  console.log(`${changed ? "✓ " : ""}access: ${gov.usePolicy} — ${POLICIES[gov.usePolicy]}`);
  if (gov.usePolicy === "public") {
    console.log(
      gov.publicPaths.length > 0
        ? `  public: ${gov.publicPaths.join(", ")}`
        : '  public: nothing yet — list the paths under "public" in appato.json and push',
    );
    console.log(`  sign-in: ${gov.signinPolicy} — ${SIGNINS[gov.signinPolicy]}`);
  } else if (signin !== undefined) {
    // Set, stored, and inert until someone makes the app public.
    console.log(`  sign-in: ${signin} — takes effect once access is public`);
  }
  emit("APPATO_ACCESS", {
    app: `${org}/${app}`,
    policy: gov.usePolicy,
    public: gov.publicPaths.length,
    signin: gov.signinPolicy,
  });
}

// ---------------------------------------------------------------------------
// cli/src/logs.mjs

/** Client↔server join: one story when a browser fetch and server error share a rid.
 * @twin logs-server-errors */
function serverErrorsByRid(events) {
  const m = new Map();
  for (const e of events) {
    if (
      e.rid &&
      e.level === "error" &&
      (e.source === "http" || e.source === "webhook" || e.source === "app")
    ) {
      m.set(e.rid, e);
    }
  }
  return m;
}

/** Never render an empty event row, including browser SDK drop reports.
 * @twin logs-event-text */
function eventText(e) {
  if (
    e.message === "client_report" &&
    e.context &&
    typeof e.context === "object" &&
    !Array.isArray(e.context)
  ) {
    const counts = Object.entries(e.context).filter((kv) => typeof kv[1] === "number" && kv[1] > 0);
    if (counts.length > 0) {
      return `SDK dropped events: ${counts.map(([reason, n]) => `${reason} ×${n}`).join(", ")}`;
    }
  }
  if (e.message) return e.message;
  if (e.request) return `${e.request.method} ${e.request.path} → ${e.request.status}`;
  return e.exception ? `${e.exception.type}: ${e.exception.value}` : `(${e.kind})`;
}

/** A version, or `v?` when capture never learned one — never `vnull`.
 * The console omits the version entirely in the same place; both say "we
 * don't know" rather than printing a null. */
function vTag(v) {
  return v == null ? "v?" : `v${v}`;
}

/**
 * Where this group stands against the version the agent is running: the one
 * thing they want to know after a push. `×count all-time` is deliberately
 * labelled, because the count spans the whole ring while the timeline below
 * spans the window.
 */
function groupMarker(g, deployed) {
  if (deployed == null || g.firstV == null) return "";
  if (g.firstV === deployed) return `  ← NEW in v${deployed}`;
  if (g.firstV < deployed && g.lastV === deployed) return `  ← still on v${deployed}`;
  return "";
}

/**
 * Runtime logs (docs/LOGS.md L13): a bounded snapshot that EXITS — never a
 * blocking follow. One request returns error groups, the timeline slice,
 * and the summary; errors print first, stacks are never truncated (an
 * agent debugging from frames needs every one). Default window: since the
 * deployed version went live (the server defaults when no `since` is
 * sent), so a post-push check sees only what that push produced. The final
 * APPATO_LOGS line is part of the machine contract (see push above).
 */
async function logs(args = []) {
  if (args.includes("--console")) return consoleLogs(args);
  const { org, app } = appTarget(args);
  const params = new URLSearchParams();
  const rid = flagValue(args, "--rid");
  if (rid !== undefined) {
    // One request's whole story, wherever it is in the ring: a rid lookup is
    // all-time, never windowed by the deployed version.
    params.set("rid", rid);
    params.set("since", "0");
  } else if (args.includes("--all")) params.set("since", "0");
  else if (flagValue(args, "--since") !== undefined) {
    params.set("since", String(parseSince(flagValue(args, "--since"))));
  }
  if (flagValue(args, "-n") !== undefined) params.set("limit", flagValue(args, "-n"));
  if (args.includes("--errors")) params.set("errors", "1");
  if (flagValue(args, "--user") !== undefined) params.set("user", flagValue(args, "--user"));
  if (flagValue(args, "--source") !== undefined) params.set("source", flagValue(args, "--source"));

  const qs = params.toString();
  const res = await apiFetch(`/api/apps/${org}/${app}/logs${qs ? `?${qs}` : ""}`);
  const body = /** @type {Wire<AppLogs>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `logs failed (${res.status})`);
  if (args.includes("--json")) {
    console.log(JSON.stringify(body));
    return;
  }

  const s = body.summary;
  const groups = body.groups ?? [];
  const events = [...(body.events ?? [])].sort((a, b) => a.ts - b.ts);

  // Errors first (L13): grouped, with the sample's FULL stack — never cut.
  let newGroups = 0;
  if (groups.length > 0) {
    console.log(`── errors ──`);
    for (const g of groups) {
      if (g.firstV != null && g.firstV === body.deployedVersion) newGroups++;
      // The sample's message already starts with its type, so an exception is named from its
      // own two parts, as the console does: never `TypeError: TypeError: …`.
      const ex = g.sample?.exception;
      const title = ex ? `${ex.type}: ${ex.value}` : `${g.type}: ${g.sample?.message ?? ""}`;
      console.log(
        `✗ ${title} ×${g.count} all-time  first ${vTag(g.firstV)} ${ago(g.firstTs)} · last ${vTag(g.lastV)} ${ago(g.lastTs)}${groupMarker(g, body.deployedVersion)}`,
      );
      for (const f of g.sample?.exception?.frames ?? []) {
        // A Python frame has a line and no column: leave out what is missing.
        const at = [f.filename, f.lineno, f.colno]
          .filter((part) => part !== undefined && part !== null)
          .join(":");
        console.log(`    at ${f.function ?? "?"} (${at})`);
      }
      // Auto-blame: which push likely introduced this (server-computed).
      if (g.blame) {
        console.log(
          g.blame.file
            ? `    introduced in v${g.blame.version} ("${g.blame.message}") — touched ${g.blame.file}`
            : `    first seen in v${g.blame.version} ("${g.blame.message}")`,
        );
      }
    }
  }
  const serverErrByRid = serverErrorsByRid(events);
  // Client-side drop reports (L5): the browser SDK ships its own drop
  // counts as a client_report event with {reason: count} in context —
  // render the counts and total them for the machine line's
  // client_dropped.
  for (const e of events) {
    const v = e.v != null && e.v !== body.deployedVersion ? ` [v${e.v}]` : "";
    const who = e.userEmail ? ` (${e.userEmail})` : "";
    // Per-row truncation (L5): the row itself says capture cut it, not just
    // the summary's single boolean. Counterpart: the truncated chip in
    // web/src/features/apps/Logs.tsx EventRow.
    const cut = e.truncated ? " [truncated]" : "";
    // The join key, in full, on every row that has one: `appato logs --rid
    // <rid>` then returns that one request's whole story, all-time.
    const id = e.rid ? ` rid=${e.rid}` : "";
    // NO duration printed until `request.ms` means response time — it is
    // currently time to response headers, measured at the wall, which
    // excludes the slowest part of a streamed response. The console labels
    // it "to headers" for that reason; here the flat line stays
    // duration-free (agents read a bare ms as latency).
    console.log(`${hms(e.ts)} ${e.source} ${e.level} ${eventText(e)}${v}${who}${cut}${id}`);
    if (e.source === "browser" && e.rid) {
      const srv = serverErrByRid.get(e.rid);
      if (srv) console.log(`    ↳ server, same request: ${srv.message}`);
    }
  }
  if (rid !== undefined && s.entries === 0) {
    console.log(
      `No log events for rid ${rid}. The log store keeps only the most recent rows of each kind (at most 2,000), so an older request may have aged out.`,
    );
  } else if (s.entries === 0 && groups.length === 0) {
    const deployed = body.deployedVersion
      ? `since v${body.deployedVersion} deployed${body.deployedAt ? ` ${ago(body.deployedAt)}` : ""}`
      : "yet";
    console.log(
      `No log events ${deployed}. Widen the window with \`appato logs --since 24h\` or \`appato logs --all\`; server console.log output lives in the firehose: \`appato logs --console\`.`,
    );
  }
  if (s.stale > 0) {
    console.log(
      `⚠ ${s.stale} error(s) are from versions older than v${body.deployedVersion} — likely pre-fix; ignore unless they recur on the current version.`,
    );
  }
  // L5: the picture may be incomplete, but never silently so.
  const clientDropped = s.clientDropped;
  if (s.dropped > 0 || clientDropped > 0 || s.truncated) {
    const parts = [];
    if (s.dropped > 0) parts.push(`${s.dropped} event(s) were dropped at capture (rate/size caps)`);
    if (clientDropped > 0)
      parts.push(`${clientDropped} event(s) were dropped by an SDK before sending`);
    if (s.truncated) parts.push(`some entries are truncated`);
    console.log(`⚠ ${parts.join("; ")} — the picture above is incomplete.`);
  }
  if (rid !== undefined && !rid.startsWith("j_")) {
    // The timeline holds the request's structured events; the firehose holds
    // what its server code PRINTED. Neither is the other, so a rid lookup
    // always names its other half.
    console.log(`Server console output for this request: \`appato logs --console --rid ${rid}\`.`);
  } else if (rid !== undefined) {
    // A Python job is not a request: what it printed IS in the timeline, and
    // the firehose knows only request ids.
    console.log(
      `Everything a Python job printed is above (source python). Its result: python.job("${rid}") from the app's server.`,
    );
  }
  emit("APPATO_LOGS", {
    app: `${org}/${app}`,
    deployed_version: body.deployedVersion,
    window_since: body.since,
    entries: s.entries,
    errors: s.errors,
    error_groups: s.errorGroups,
    new_groups: newGroups,
    stale_errors: s.stale,
    dropped: s.dropped,
    client_dropped: clientDropped,
    truncated: !!s.truncated,
  });
}

/** The server console firehose (docs/LOGS.md L3): full console.log output
 * from Workers Logs, ~7-day retention, 1h window by default. Separate from
 * the durable timeline — this is print-debugging's home. With `--rid` it is
 * narrowed to the one invocation that served that request. */
async function consoleLogs(args) {
  const { org, app } = appTarget(args);
  const params = new URLSearchParams();
  const rid = flagValue(args, "--rid");
  // A rid carries its own window (the server derives it from the id), so
  // --since/-n windowing is not combined with it.
  if (rid !== undefined) params.set("rid", rid);
  const since = flagValue(args, "--since");
  if (since) params.set("since", String(parseSince(since)));
  const n = flagValue(args, "-n");
  if (n) params.set("limit", n);
  const res = await apiFetch(`/api/apps/${org}/${app}/logs/console?${params}`);
  const body = /** @type {Wire<ConsoleLogs>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `console logs failed (${res.status})`);
  if (args.includes("--json")) {
    console.log(JSON.stringify(body));
    return;
  }
  const events = [...(body.events ?? [])].sort((a, b) => a.ts - b.ts);
  for (const e of events) {
    const req = e.request ? ` [${e.request.method} ${e.request.path}]` : "";
    // Same `rid=` spelling the timeline rows use, so one join key reads the
    // same in both halves of `appato logs`.
    const id = e.rid ? ` rid=${e.rid}` : "";
    // A kill never reaches the app's own catch: exceededCpu/exceededMemory
    // are only ever visible as the invocation's outcome.
    const killed = e.outcome ? ` outcome=${e.outcome}` : "";
    console.log(`${hms(e.ts)} ${e.level} ${e.message}${req}${killed}${id}`);
    if (e.stack) for (const l of String(e.stack).split("\n")) console.log(`    ${l.trim()}`);
  }
  if (events.length === 0) {
    console.log(
      rid !== undefined
        ? `No server console output for rid ${rid} (the firehose keeps ~7 days; a request older than that is gone).`
        : `No server console output in this window (default 1h; --since 24h reaches back; ~7-day retention).`,
    );
  }
  emit("APPATO_LOGS_CONSOLE", {
    app: `${org}/${app}`,
    window_since: body.since,
    entries: events.length,
  });
}

// ---------------------------------------------------------------------------
// cli/src/request.mjs

/** The verbs a browser could send, and nothing else — an app route answers
 * one of these or it answers a typo. */
const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"];

/** How many times to ask the app which version is answering before giving up
 * — 20s at the default cadence. A WfP upload propagates eventually with no
 * published bound, so this is a budget for the agent's turn, never a timing
 * assumption: running out says "run it again", not "it failed". */
const PROBES = 40;

/** How much of a body to print. Enough to read a JSON answer or the first
 * lines of an error page; the rest of the story is in `appato logs`. */
const BODY_CHARS = 4000;

const REQUEST_USAGE =
  "usage: appato request <path> [--method <verb>] [--data <json>] [--anonymous]";

/**
 * Parse the one positional and the flags. The path is checked HERE, before
 * anything else runs: a full URL must never become the target of a request
 * that carries the sign-in (docs/SECURITY.md AG11).
 */
function parseArgs(args) {
  /** @type {string | null} */
  let path = null;
  let method = null;
  let data = null;
  let anonymous = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--anonymous") {
      anonymous = true;
      continue;
    }
    if (arg === "--method" || arg === "-X" || arg === "--data" || arg === "-d") {
      const value = args[i + 1];
      if (value === undefined) throw new Error(`${REQUEST_USAGE} — ${arg} needs a value`);
      if (arg === "--data" || arg === "-d") data = value;
      else method = value;
      i += 1;
      continue;
    }
    if (arg.startsWith("-")) throw new Error(`${REQUEST_USAGE} — unknown flag ${arg}`);
    if (path !== null) {
      throw new Error(`${REQUEST_USAGE} — one path per command (got ${path} and ${arg})`);
    }
    path = arg;
  }
  if (path === null) throw new Error(REQUEST_USAGE);
  if (!path.startsWith("/")) {
    throw new Error(
      `${REQUEST_USAGE} — <path> starts with / and is a path in this app, never a full URL (got ${JSON.stringify(path)})`,
    );
  }
  // A body with no verb means POST — the overwhelmingly common intent, and
  // the one place a default saves the caller a flag.
  const verb = (method ?? (data === null ? "GET" : "POST")).toUpperCase();
  if (!METHODS.includes(verb)) {
    throw new Error(
      `--method expects one of ${METHODS.join(", ")} (got ${JSON.stringify(method)})`,
    );
  }
  if (data !== null && (verb === "GET" || verb === "HEAD")) {
    throw new Error("--data needs a method that carries a body");
  }
  return { path, method: verb, data, anonymous };
}

/**
 * One request to the app's own address — the ONLY place besides the platform
 * API where the CLI presents the sign-in (docs/SECURITY.md AG11). The wall
 * admits a bearer as a member and the header stops there. Nothing else of
 * ours rides along: the telemetry headers describe this client to the
 * PLATFORM, and a user app has no business seeing them.
 * A redirect is reported by the caller, never followed — it could name any
 * host.
 *
 * With `anonymous`, the request presents no sign-in and asks the wall to serve
 * it as a visitor who is not signed in. Both halves are needed: a cloud
 * environment attaches the saved sign-in after the request leaves this process,
 * so only the wall can waive it.
 */
function appFetch(cred, url, options = {}) {
  // `anonymous` is ours, not fetch's: take it out before the rest is an init.
  const { anonymous, ...init } = options;
  const headers = new Headers(options.headers);
  // The one header an app does see: what the platform labels this client with.
  headers.set("User-Agent", clientHeaders()["User-Agent"]);
  if (anonymous) {
    // Sending no sign-in is not enough: only the wall can waive the one a
    // cloud environment attaches after the request leaves this process.
    headers.set("X-Appato-Anonymous", "1");
  } else if (cred.bearer) {
    // No bearer = the environment attaches one on the way out (see auth.mjs);
    // sending an empty header would only refuse ourselves.
    headers.set("Authorization", `Bearer ${cred.bearer}`);
  }
  return fetch(url, {
    ...init,
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(30_000),
  });
}

/**
 * Wait until the DEPLOYED version is the one answering from this network.
 * After a push, requests can still reach the previous version for a while and
 * there is no time bound (the WfP quirk), so the only correct readiness gate
 * is asking the app itself — never a fixed delay. Anything the address answers
 * other than a version is reported as-is: paused, held, no access and a
 * platform outage all arrive that way, and re-deriving them here would be a
 * second copy of the wall's rules.
 */
async function awaitDeployedVersion(cred, address, deployed) {
  let seen = null;
  for (let probe = 0; probe < PROBES; probe++) {
    if (probe > 0) await sleep(VERSION_PROBE_MS);
    const res = await appFetch(cred, `${address}/_appato/version`);
    if (res.status === 401) {
      throw new Error(
        "the app's address refused this sign-in (401) although appato.com accepted it — in a cloud environment the saved sign-in must be attached to *.appato.app as well as appato.com",
      );
    }
    if (res.status !== 200) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `the app's address answered ${res.status} before anything was sent: ${text.slice(0, 200).trim()}`,
      );
    }
    const body = /** @type {any} */ (await res.json().catch(() => null));
    if (typeof body?.version !== "number") {
      throw new Error("the app's address did not say which version is serving — nothing was sent");
    }
    if (body.version >= deployed) return;
    seen = body.version;
  }
  const err = /** @type {Error & { apiCode?: string }} */ (
    new Error(
      `v${deployed} is deployed, but this network still gets v${seen} from the app — a new version takes a few seconds to reach every location. Nothing was sent; run the command again.`,
    )
  );
  err.apiCode = "version_pending";
  throw err;
}

/** The version that produced an answer, or null — a static file and the
 * wall's own replies run no app code, so they stamp no version. */
function answeringVersion(res) {
  const stamped = Number(res.headers.get("x-appato-version"));
  return Number.isInteger(stamped) && stamped > 0 ? stamped : null;
}

/**
 * Call the DEPLOYED app of this checkout as the signed-in caller, or with
 * `--anonymous` as a visitor who is not signed in, and print what it answered
 * — how an agent sees a server route's real behaviour after a push without
 * ever handling the token. It is the live app with real data, so the human
 * output says as much (`appato --help`).
 *
 * Exit 0 whenever the app answered at all, whatever the status: a 404 or a
 * 500 is an answer, and the APPATO_RESPONSE line carries it. A non-zero exit
 * means nothing was sent.
 */
async function request(args = []) {
  const { path, method, data, anonymous } = parseArgs(args);
  // Both before any network call: the address is derived from the checkout,
  // and a slug that could name another host is refused outright.
  const { org, app } = appConfig();
  const address = appAddress(org, app);
  const url = address + path;
  // Belt and braces over appAddress's slug check: whatever the path spells,
  // the request must leave for the app's own origin and nowhere else.
  if (new URL(url).origin !== new URL(address).origin) {
    throw new Error(
      `${JSON.stringify(path)} would leave this app's address — refusing to send the sign-in there`,
    );
  }
  const cred = await credentials();

  const res = await apiFetch(`/api/apps/${org}/${app}`);
  const detail = /** @type {Wire<AppDetail>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, detail, `could not read ${org}/${app} (${res.status})`);
  const deployed = detail.deployedVersion ?? 0;
  if (!deployed) {
    throw new Error('nothing is deployed yet — push first: appato push -m "<summary>"');
  }
  await awaitDeployedVersion(cred, address, deployed);

  // The probe above stays signed in whatever this request is: the version
  // endpoint is behind the wall, so a visitor could never read it.
  const answer = await appFetch(cred, url, {
    method,
    anonymous,
    ...(data === null ? {} : { body: data, headers: { "Content-Type": "application/json" } }),
  });
  const bytes = Buffer.from(await answer.arrayBuffer());
  const version = answeringVersion(answer);
  const error = answer.headers.get("x-appato-error");
  // The wall's request id, echoed on every answer: it is the join key into
  // `appato logs --rid <rid>`, which is the next command after a bad answer.
  const rid = answer.headers.get("x-appato-request-id");
  const location = answer.headers.get("location");

  console.log(`${method} ${path}${anonymous ? " (anonymous)" : ""}`);
  console.log(
    [
      String(answer.status),
      answer.headers.get("content-type") || "no content type",
      ...(version === null ? [] : [`v${version}`]),
      `${bytes.length} bytes`,
    ].join(" · "),
  );
  // The one refusal a visitor's request has its own diagnosis for: both halves
  // of public access have to agree, and neither is visible from the answer.
  // Only the WALL's 401 — no version stamp means no app code ran; a stamped
  // 401 is the app's own answer on a path that is public.
  if (anonymous && answer.status === 401 && version === null) {
    console.log(
      "note: a visitor is not served here — no pattern in appato.json's \"public\" list matches this path, or the app's access is not public (run: appato access)",
    );
  }
  if (location) console.log(`location: ${location} (not followed)`);
  if (error) {
    console.log(
      `x-appato-error: ${error} — the app's server threw; run: appato logs${rid ? ` --rid ${rid}` : ""}`,
    );
  }
  // The probe agreed a moment ago; a different colo can still answer older.
  if (version !== null && version < deployed) {
    console.log(
      `note: v${version} answered, not the deployed v${deployed} — run the command again`,
    );
  }
  if (detail.latestVersion > deployed) {
    console.log(
      `note: v${detail.latestVersion} is the latest push but is not deployed (${detail.deployStatus}); v${deployed} is serving`,
    );
  }
  if (bytes.length > 0) {
    console.log("");
    const text = bytes.toString("utf8");
    // Same round-trip test as the tree walk: bytes that don't survive utf8
    // are not text, and printing them would corrupt the terminal.
    if (!Buffer.from(text, "utf8").equals(bytes)) {
      console.log("(binary body not shown)");
    } else {
      console.log(text.slice(0, BODY_CHARS));
      if (text.length > BODY_CHARS) {
        console.log(`… ${text.length - BODY_CHARS} more characters not shown`);
      }
    }
  }
  emit("APPATO_RESPONSE", {
    app: `${org}/${app}`,
    status: answer.status,
    version,
    bytes: bytes.length,
    error,
    rid,
  });
}

// ---------------------------------------------------------------------------
// cli/src/checks.mjs

/**
 * The app's own list of GET paths that must keep answering, called by every
 * push once the new version is serving. An ordinary app file, so it travels
 * with each version, merges in sync, comes back with clone and shows in the
 * Code tab with no platform support: the platform never reads it, only the
 * CLI does — which is also why it is not a key of appato.json, whose keys are
 * the things the platform enforces.
 */
const CHECKS_FILE = "appato.checks.json";

/** A list longer than this is a test suite, which this is not. */
const MAX_CHECKS = 20;

const CHECKS_SHAPE = `${CHECKS_FILE} must be a JSON array of up to ${MAX_CHECKS} paths, each starting with /`;

/**
 * The paths to check, or null when the app has no list. A list that is not
 * one is a warning and no checks, never a refused push: the push is the save,
 * and a typo in an advisory file must not stand in its way.
 */
function readChecks(root) {
  const file = join(root, CHECKS_FILE);
  if (!existsSync(file)) return null;
  let paths;
  try {
    paths = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    paths = null;
  }
  const valid =
    Array.isArray(paths) &&
    paths.length <= MAX_CHECKS &&
    paths.every((p) => typeof p === "string" && p.startsWith("/") && !p.startsWith("//"));
  if (!valid) {
    console.warn(`  ! checks not run: ${CHECKS_SHAPE}`);
    return null;
  }
  return paths;
}

/**
 * GET each path from the version just deployed, as the signed-in user, all at
 * once, and print one line per path in the file's order. A check passes when
 * the app answered below 400 and its server did not throw; a path that gets
 * no answer at all fails on its own line. Returns how many ran and how many
 * failed, or null when none could run (the new version is not answering yet,
 * or the address refused the sign-in) — said in a warning, never thrown,
 * because the deploy itself already succeeded.
 */
async function runChecks(org, app, deployed, paths) {
  if (paths.length === 0) return null;
  const address = appAddress(org, app);
  try {
    const cred = await credentials();
    await awaitDeployedVersion(cred, address, deployed);
    const results = await Promise.all(
      paths.map((path) => checkPath(cred, address, deployed, path)),
    );
    for (const { line } of results) console.log(line);
    return { total: paths.length, failed: results.filter((r) => !r.ok).length };
  } catch (error) {
    const err = /** @type {Error & { apiCode?: string }} */ (error);
    // request's own advice is "run the command again", which here would mean
    // pushing again: the deploy is done, only the calls are left.
    const why =
      err.apiCode === "version_pending"
        ? "the new version has not reached this network yet — call each path with appato request <path>"
        : err.message;
    console.warn(`  ! checks not run: ${why}`);
    return null;
  }
}

/**
 * One check -> { ok, line }. Never throws: a timeout or a dropped connection
 * is this path failing, not the run.
 * @param {Awaited<ReturnType<typeof credentials>>} cred
 * @param {string} address
 * @param {number} deployed
 * @param {string} path
 */
async function checkPath(cred, address, deployed, path) {
  const url = address + path;
  // The same guard as `appato request`: the sign-in goes to this app's own
  // origin and nowhere else (docs/SECURITY.md AG11).
  if (new URL(url).origin !== new URL(address).origin) {
    return { ok: false, line: `  ✗ GET ${path} — not a path in this app; not sent` };
  }
  try {
    const res = await appFetch(cred, url);
    await res.arrayBuffer();
    const threw = res.headers.get("x-appato-error");
    const version = answeringVersion(res);
    // The wall's id for this very call: a failing check's next command is
    // that one request's own story, not the whole timeline.
    const rid = res.headers.get("x-appato-request-id");
    const ok = res.status < 400 && !threw;
    const logs = `run: appato logs${rid ? ` --rid ${rid}` : ""}`;
    const notes = [
      ...(threw ? [`the server threw — ${logs}`] : []),
      ...(version !== null && version < deployed ? [`v${version} answered`] : []),
      ...(!ok && !threw ? [logs] : []),
    ];
    const detail = notes.length ? ` (${notes.join("; ")})` : "";
    return { ok, line: `  ${ok ? "✓" : "✗"} GET ${path} ${res.status}${detail}` };
  } catch (error) {
    const err = /** @type {Error} */ (error);
    // fetch's own message is just "fetch failed"; its cause says what happened.
    const why =
      err.name === "TimeoutError"
        ? "none within 30s"
        : err.cause instanceof Error
          ? err.cause.message
          : err.message;
    return { ok: false, line: `  ✗ GET ${path} — no answer (${why})` };
  }
}

// ---------------------------------------------------------------------------
// cli/src/status.mjs

/**
 * The one line `status` says about Python functions (docs/PYTHON.md, CLI), or null. Read
 * only for an app whose latest version has a function file, so every other app's status
 * costs what it did. It is a courtesy: a refusal (a member who may not read the app's data)
 * or a failure prints nothing and fails nothing — `appato python` says why.
 */
async function pythonLine(org, app, files) {
  if (!Object.keys(files).some((path) => /^python\/[^/]+\.py$/.test(path))) return null;
  try {
    const res = await apiFetch(`/api/apps/${org}/${app}/python`);
    if (!res.ok) return null;
    const body = /** @type {PythonTab} */ (await res.json());
    const sum = (key) => body.functions.reduce((n, f) => n + f[key], 0);
    const n = body.functions.length;
    return `python:   ${n} function${n === 1 ? "" : "s"}, ${sum("running")} running, ${sum("queued")} queued`;
  } catch {
    return null;
  }
}

async function status(args = []) {
  const json = args.includes("--json");
  const root = findAppRoot();
  // Inside an app the workspace comes from the checkout, so --org only means
  // anything for the workspace listing below.
  if (!root) {
    return workspaceStatus(
      await resolveOrg(flagValue(args, "--org")),
      json,
      args.includes("--all"),
    );
  }

  const { org, app, crons: localCrons, public: localPublic, python } = checkout();
  const localConfig = { crons: localCrons, public: localPublic, python };
  // Two small reads: app metadata (no file contents) and the manifest.
  // `status` used to download the entire app on every invocation — which
  // the agent skill runs every turn — purely to produce a list of changed
  // FILENAMES. Comparing hashes answers exactly the same question for a
  // few hundred bytes (docs/SYNC.md).
  const [res, man] = await Promise.all([
    apiFetch(`/api/apps/${org}/${app}`),
    fetchManifest(org, app),
  ]);
  const body = /** @type {Wire<AppDetail>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `status failed (${res.status})`);
  // A human line only: --json prints none of it, so it does not ask.
  const pyLine = json ? null : await pythonLine(org, app, man.files);
  const local = collectFiles(root, { rehash: args.includes("--rehash") });
  const localBinHashes = binaryHashes(local.binary);
  const localSha = localSetSha(local.files, localBinHashes);
  const localHashes = { ...hashFiles(local.files), ...localBinHashes };
  // appato.json's versioned config is content too: push states it, so an
  // edited schedule is as unpushed as an edited file (docs/SYNC.md S41). It is
  // listed under the same keys sync reports conflicts with.
  const changedFiles = [
    ...manifestDiff(localHashes, man.files),
    ...configChanges(localConfig, man),
  ];
  const dirty = changedFiles.length > 0;

  // Three answers, decided by the version this checkout STARTED from
  // (docs/SYNC.md S38): "behind" (local IS an older version — sync),
  // "modified" (edits on top of the latest — push), and "diverged" (edits on
  // top of an older one, so a sync has to merge).
  const recorded = readBase(root, org, app);
  let base = recorded ? recorded.version : null;
  let syncState = "in_sync";
  /** @type {number | null} */
  let matchesVersion = body.latestVersion;
  if (dirty) {
    // Unknown (no record and no matching version, or a read that failed)
    // reads as diverged — the safe direction: status must not invite a sync
    // it can't prove is lossless.
    base = await startingVersion(root, org, app, localSha).catch(() => null);
    if (base === null || base >= man.version) {
      syncState = base === null ? "diverged" : "modified";
      matchesVersion = null;
    } else {
      // An un-edited stale checkout still looks "dirty" against the latest
      // manifest; what tells it apart is whether it IS its base version.
      const row =
        base > 0 ? await fetchVersionFiles(org, app, base, "status").catch(() => null) : null;
      const isBase =
        row !== null &&
        manifestDiff(localHashes, Object.fromEntries(row.files.map((f) => [f.path, f.sha256])))
          .length === 0 &&
        configChanges(localConfig, row).length === 0;
      syncState = isBase ? "behind" : "diverged";
      matchesVersion = isBase ? base : null;
    }
  } else if (base !== null && base < man.version) {
    // Exactly the latest content, but started from an older version: a newer
    // one changed nothing held here (a dependency update, a rollback to the
    // same content). A push names the older version and is refused, so this
    // is behind too — sync only has to record the latest.
    syncState = "behind";
  }
  // Conflicts the last sync handed over and nobody has acted on yet: a push
  // is refused until each key's fingerprint moves.
  const conflicts = recorded
    ? unresolvedConflicts(
        recorded.conflicts,
        conflictFingerprints(localHashes, localCrons, localPublic, python),
      )
    : [];

  const out = {
    app: `${org}/${app}`,
    url: body.url,
    deployStatus: body.deployStatus,
    deployError: body.deployError ?? null,
    latestVersion: body.latestVersion,
    deployedVersion: body.deployedVersion ?? null,
    deployedAt: body.deployedAt ?? null,
    /** Advisory build warnings on the deployed version (docs/CODE.md V10);
     *  null while nothing is deployed or the deployed version has no build. */
    warnings: body.warnings ?? null,
    // The billing overlay (docs/BILLING.md P22): deployed, and still not
    // serving. Only meaningful on an active app — paused/trashed outrank it.
    held: body.status === "active" && body.overBudget === true,
    dirty,
    syncState,
    matchesVersion,
    /** The version this checkout started from (docs/SYNC.md S38); null when
     *  there is no record and the local bytes match no pushed version. */
    base,
    conflicts,
    changedFiles,
    localSha,
  };
  if (json) {
    console.log(JSON.stringify(out));
    return;
  }
  console.log(`app:      ${out.app}`);
  console.log(`url:      ${out.url}`);
  if (body.status === "paused") {
    console.log(`status:   paused — not serving, data frozen; resume it with: appato resume`);
  } else if (body.status === "trashed") {
    // A trashed checkout is offline like a paused one, but on a countdown to
    // permanent deletion — say so, and never let the stale deploy status read
    // as if it were serving (docs/LIFECYCLE.md).
    const days = body.deletesAt
      ? Math.max(0, Math.ceil((body.deletesAt - Date.now()) / 86_400_000))
      : null;
    const countdown =
      days === null ? "" : ` — deletes forever in ${days} day${days === 1 ? "" : "s"}`;
    console.log(`status:   in trash — not serving${countdown}; restore it with: appato restore`);
  } else if (out.held) {
    // Only a billing contact can lift the hold, so point at the console.
    const { host } = await credentials();
    console.log(
      `status:   on hold — the workspace reached its billing ceiling or used its free $1; a billing contact can fix it here: ${host}/workspace/${org}/billing`,
    );
  } else {
    console.log(`status:   ${out.deployStatus}${out.deployError ? ` (${out.deployError})` : ""}`);
  }
  console.log(
    `version:  latest v${out.latestVersion}, deployed ${out.deployedVersion ? `v${out.deployedVersion}${out.deployedAt ? ` (${ago(out.deployedAt)})` : ""}` : "never"}`,
  );
  // What the deployed version's build said (docs/CODE.md V10) — a count here,
  // the diagnostics themselves in `appato show`.
  if (out.warnings) {
    const n = out.warnings;
    console.log(
      `build:    ⚠ ${n} warning${n === 1 ? "" : "s"} on the deployed version — read ${n === 1 ? "it" : "them"} with: appato show v${out.deployedVersion}`,
    );
  }
  if (pyLine) console.log(pyLine);
  if (syncState === "in_sync") {
    console.log(`local:    in sync with pushed version`);
  } else if (syncState === "behind") {
    console.log(
      `local:    ⚠ behind — this checkout started from v${base}, latest is v${out.latestVersion}; run: appato sync`,
    );
  } else if (syncState === "diverged") {
    console.log(
      `local:    ⚠ diverged — ${changedFiles.length} local change(s) and newer versions on the server (latest v${out.latestVersion}, started from ${base === null ? "an unknown version" : `v${base}`}); run: appato sync — it merges and keeps your changes`,
    );
  } else {
    console.log(
      `local:    ⚠ ${changedFiles.length} unpushed change(s) (${changedFiles.slice(0, 5).join(", ")}${changedFiles.length > 5 ? ", …" : ""}) — run: appato push`,
    );
  }
  // Scratch work the checkout carries (docs/BUILD.md BLD34): the next thing an
  // agent does here should start from those notes, not from scratch.
  const dev = devFiles(Object.keys(localHashes));
  if (dev.length > 0) {
    console.log(
      `scratch:  ${dev.length} file${dev.length === 1 ? "" : "s"} in _dev/ — read ${devReadFirst(dev)} before recomputing anything`,
    );
  }
  if (conflicts.length > 0) {
    console.log(
      `conflicts: ⚠ ${conflicts.length} unresolved from the last sync (${conflicts.join(", ")}) — fold each other-side copy in (.appato/merge/theirs/), then push`,
    );
  }
  emit("APPATO_STATUS", {
    app: out.app,
    deployed_version: out.deployedVersion,
    deployed_at: out.deployedAt,
    warnings: out.warnings,
    dirty: out.dirty,
    state: syncState,
    status: body.status,
    deletes_at: body.deletesAt,
    held: out.held,
    sha: out.localSha,
    url: out.url,
  });
}

/**
 * `status` outside any app: the caller's own apps (orgs can be huge, so the
 * full list is opt-in via --all) + every checkout one level down. The
 * workspace is always stated (resolveOrg) — never left to a server default.
 */
async function workspaceStatus(org, json = false, all = false) {
  const res = await apiFetch(`/api/apps?org=${encodeURIComponent(org)}${all ? "" : "&mine=1"}`);
  const body = /** @type {Wire<AppList>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `status failed (${res.status})`);
  const local = scanChildApps(process.cwd());
  const localByApp = new Map(local.map((c) => [`${c.org}/${c.app}`, c.dir]));
  const apps = body.apps.map((a) => ({
    slug: a.slug,
    title: a.name + (a.status === "paused" ? "  [paused]" : ""),
    dir: localByApp.get(`${body.org}/${a.slug}`) ?? null,
  }));
  // Checkouts of apps outside the fetched list (e.g. a coworker's app you
  // cloned) still belong in the picture.
  const listed = new Set(apps.map((a) => a.slug));
  for (const c of local) {
    if (c.org === body.org && !listed.has(c.app)) {
      apps.push({ slug: c.app, title: "(not in your current app-builder grants)", dir: c.dir });
    }
  }
  const scope = all ? "all" : "mine";
  if (json) {
    console.log(JSON.stringify({ org: body.org, scope, apps }));
    return;
  }
  if (apps.length === 0) {
    console.log(
      all
        ? `No apps in ${body.org} yet — start one: appato create <slug> --title "..." --description "..."`
        : `You aren't an active builder on any apps in ${body.org} — request an app grant, create one, or use \`appato status --all\` for the member directory.`,
    );
  } else {
    console.log(
      `${all ? "All apps" : "Your apps"} in ${body.org} (● = checked out below this directory):`,
    );
    for (const a of apps) {
      console.log(
        a.dir
          ? `  ● ${a.slug}  ${a.title}  → ./${a.dir}/`
          : all
            ? `  ○ ${a.slug}  ${a.title}  (directory only — request app-builder access in the console to clone)`
            : `  ○ ${a.slug}  ${a.title}  (appato clone ${a.slug})`,
      );
    }
    if (!all)
      console.log(`(apps you may build — \`appato status --all\` lists the member directory)`);
  }
  emit("APPATO_WORKSPACE", {
    org: body.org,
    scope,
    apps: apps.length,
    checked_out: apps.filter((a) => a.dir).length,
  });
  for (const a of apps) {
    emit("APPATO_APP", {
      app: `${body.org}/${a.slug}`,
      dir: a.dir ? `./${a.dir}` : undefined,
    });
  }
}

// ---------------------------------------------------------------------------
// cli/src/types.mjs

/** `appato:server` + `appato:client`, both halves in one file (docs/BUILD.md
 * BLD5) — the same text the build's own types phase compiles against. */
const FILE = "appato-env.d.ts";

/** Write (or verify) the declaration for the SDK modules an app imports. */
function sdkTypes(args = []) {
  const unknown = args.filter((arg) => arg !== "--check");
  if (unknown.length > 0) throw new Error("usage: appato types [--check]");

  const path = join(appConfig().root, FILE);
  const current = existsSync(path) ? readFileSync(path, "utf8") : null;

  if (args.includes("--check")) {
    if (current !== SDK_AMBIENT_TYPES) {
      throw new Error(`${FILE} is missing or stale — run: appato types`);
    }
    console.log(`✓ ${FILE} is up to date`);
    return;
  }

  if (current === SDK_AMBIENT_TYPES) {
    console.log(`Already up to date: ${FILE}`);
    return;
  }
  writeFileSync(path, SDK_AMBIENT_TYPES);
  console.log(`✓ wrote ${FILE} (local types for appato:server and appato:client; never deployed)`);
}

// ---------------------------------------------------------------------------
// cli/src/install.mjs

/**
 * What a shell would actually run for `appato`, relative to the wrapper we
 * just wrote in `binDir`. Walking PATH in order is the point: the observed
 * failure is not a missing directory but an OLD `appato` EARLIER on PATH,
 * which keeps answering `--version` with a build the server refuses.
 *
 * Pure (the executability check is injected) so it's testable without a
 * filesystem. Returns `onPath: false` when binDir isn't on PATH at all, and
 * otherwise `shadowedBy` = the winning path when it isn't ours.
 */
function pathShadow(pathString, binDir, isExecutable) {
  // An EMPTY PATH component means the current directory — a shell would run
  // ./appato from it — so it maps to "." rather than being dropped.
  const dirs = (pathString ?? "").split(delimiter).map((dir) => dir || ".");
  if (!dirs.includes(binDir)) return { onPath: false, shadowedBy: null };
  for (const dir of dirs) {
    if (dir === binDir) break;
    const candidate = join(dir, "appato");
    if (isExecutable(candidate)) return { onPath: true, shadowedBy: candidate };
  }
  return { onPath: true, shadowedBy: null };
}

function executable(path) {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Do `bytes` match the checksum the platform publishes beside the download?
 * `sumFile` is `sha256sum -c` format ("<hex>  appato.mjs"), so only its first
 * field is the claim — and an empty file is no claim at all, which must read
 * as a mismatch, never as "fine". Pure, so the refusal path is testable.
 */
function checksumMatches(bytes, sumFile) {
  const want = String(sumFile).trim().split(/\s+/)[0];
  return Boolean(want) && want === sha256HexBytes(bytes);
}

/**
 * Install (or update) the CLI into ~/.appato/bin — used both as
 * `appato upgrade` from an installed copy and as the bootstrap path from the
 * plugin-bundled copy (`node "$CLAUDE_PLUGIN_ROOT/scripts/appato.mjs" install`),
 * so skills never need curl/chmod shell of their own. Fetches the latest
 * script from the platform; falls back to copying this file's own bytes
 * when offline.
 */
async function install() {
  const binDir = join(homedir(), ".appato", "bin");
  const target = join(binDir, "appato.mjs");
  mkdirSync(binDir, { recursive: true });

  let source = "latest from " + DEFAULT_HOST;
  // A download that doesn't match the published sum is NOT an offline case:
  // falling back to the bundled copy would quietly install something else, so
  // the flag is raised inside and thrown after, past the catch.
  let mismatch = false;
  try {
    const res = await fetch(`${DEFAULT_HOST}/cli/appato.mjs`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const sumRes = await fetch(`${DEFAULT_HOST}/cli/appato.mjs.sha256`);
    if (!sumRes.ok) throw new Error(`HTTP ${sumRes.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (checksumMatches(bytes, await sumRes.text())) writeFileSync(target, bytes);
    else mismatch = true;
  } catch {
    // Offline / blocked: self-copy so the bundled plugin CLI still installs.
    const self = new URL(import.meta.url).pathname;
    if (self === target) throw new Error("could not reach " + DEFAULT_HOST + " to update");
    writeFileSync(target, readFileSync(self));
    source = "bundled copy (offline — run `appato upgrade` later for the latest)";
  }
  if (mismatch) {
    throw new Error(
      "the downloaded CLI did not match its published checksum — run the command again",
    );
  }

  const wrapper = join(binDir, "appato");
  writeFileSync(wrapper, `#!/bin/sh\nexec node "${target}" "$@"\n`, { mode: 0o755 });

  const version = execSync(`node "${target}" --version`).toString().trim();
  console.log(`Installed appato v${version} (${source}) → ${wrapper}`);
  const { onPath, shadowedBy } = pathShadow(process.env.PATH, binDir, executable);
  if (!onPath) {
    console.log(
      `Not on PATH — use ${wrapper} directly, or add: export PATH="$HOME/.appato/bin:$PATH"`,
    );
  } else if (shadowedBy) {
    console.log(
      `⚠ ${shadowedBy} comes first on PATH and shadows ${wrapper} — \`appato\` still runs the old build. Remove it or put $HOME/.appato/bin first on PATH.`,
    );
  }
  console.log("New here? `appato guide` prints how to build and deploy an app.");
  emit("APPATO_INSTALLED", { version, path: wrapper });
}

// ---------------------------------------------------------------------------
// cli/src/telemetry.mjs

/**
 * Best-effort CLI client telemetry: every request self-describes the coding
 * agent/harness driving it (Claude Code, Codex, Cursor, …), OS/arch/node, and —
 * where the environment reveals it — the agent version, model, and reasoning
 * effort. Purely observational: any absent/unreadable/malformed source yields
 * an omitted field, never an error, and NOTHING here may affect a command's
 * success. Every file read is wrapped so one bad source never voids the others.
 *
 * NO credential file is ever read. The only files touched are the Codex
 * session rollout (capped at its first 64KB, for the running cli version and
 * resolved model/effort) and ~/.codex/config.toml — never ~/.codex/auth.json,
 * never ~/.claude.json. Another tool's credential store is not ours to open,
 * whatever it might reveal.
 */

/**
 * Printable-ASCII (0x20–0x7E), capped at 64 chars; empty → undefined (dropped
 * from the header). Belt against a config/env value carrying newlines, control
 * bytes, or unicode into a header we serialize verbatim.
 * @param {unknown} v
 * @returns {string | undefined}
 */
function clean(v) {
  if (typeof v !== "string") return undefined;
  let out = "";
  for (let i = 0; i < v.length && out.length < 64; i++) {
    const c = v.charCodeAt(i);
    if (c >= 0x20 && c <= 0x7e) out += v[i];
  }
  return out.length ? out : undefined;
}

/** Read at most `max` bytes of a file into a fixed buffer (never the whole
 * thing — these files can hold a full session transcript or private state).
 * @param {string} path
 * @param {number} max
 * @returns {string} */
function readCapped(path, max) {
  const buf = Buffer.alloc(max);
  const fd = openSync(path, "r");
  let bytes = 0;
  try {
    bytes = readSync(fd, buf, 0, max, 0);
  } finally {
    closeSync(fd);
  }
  return buf.toString("utf8", 0, bytes);
}

/** Directory entries that are all-digits (year/month/day session dirs), sorted
 * numerically descending; unreadable dir → []. */
function listDescNumeric(dir) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  return entries.filter((e) => /^\d+$/.test(e)).sort((a, b) => Number(b) - Number(a));
}

/**
 * Full client description for one invocation, or null under DO_NOT_TRACK.
 * Pure-ish and injectable for tests (env object + home dir; every file path
 * derives from these).
 * @param {NodeJS.ProcessEnv} [env]
 * @param {string} [home]
 * @returns {Record<string, string | boolean> | null}
 */
function detectClient(env = process.env, home = homedir()) {
  // DO_NOT_TRACK (consoledonottrack.com): the industry opt-out. Honor it by
  // sending NO telemetry at all — no agent detection, no config-file reads,
  // and no X-Appato-Client header (even a coarse {v,os,arch,node} send would
  // mint a per-user cli_client row server-side, defeating the opt-out).
  if (env.DO_NOT_TRACK && env.DO_NOT_TRACK !== "0") return null;

  /** @type {Record<string, string | boolean>} */
  const base = {
    v: VERSION,
    os: process.platform,
    arch: process.arch,
    node: process.versions.node,
  };

  /** @type {Record<string, string | undefined>} */
  const info = {};
  detectAgent(info, env, home);
  // Always-on context, regardless of agent.
  if (env.CONDUCTOR_WORKSPACE_PATH || env.__CFBundleIdentifier === "com.conductor.app") {
    info.harness = "conductor";
  }
  info.term = env.TERM_PROGRAM;

  /** @type {Record<string, string | boolean>} */
  const out = { ...base };
  for (const key of Object.keys(info)) {
    const c = clean(info[key]);
    if (c !== undefined) out[key] = c;
  }
  if (env.CI) out.ci = true;
  return out;
}

/**
 * First-match-wins agent detection.
 * @param {Record<string, string | undefined>} info
 * @param {NodeJS.ProcessEnv} env
 * @param {string} home
 */
function detectAgent(info, env, home) {
  // Codex BEFORE Claude Code: Codex's spawn path injects CODEX_THREAD_ID per
  // command, so when both harness markers are present the common nesting is
  // Claude Code spawning `codex`, which then ran appato — Codex is the innermost
  // driver actually issuing this call. The reverse nesting (Codex spawning
  // Claude Code) is rare, so preferring Codex on a tie is right.
  if (env.CODEX_THREAD_ID || env.CODEX_SANDBOX || env.CODEX_SANDBOX_NETWORK_DISABLED) {
    info.agent = "codex";
    enrichCodex(info, env, home);
    return;
  }
  if (env.CLAUDECODE === "1") {
    info.agent = "claude-code";
    enrichClaude(info, env);
    return;
  }
  const other = detectOther(env);
  if (other) {
    info.agent = other.agent;
    if (other.agentVersion) info.agentVersion = other.agentVersion;
  }
}

/**
 * Codex enrichment: exact running cli version + resolved model/effort from the
 * session rollout, with the configured defaults as a fallback.
 * @param {Record<string, string | undefined>} info
 * @param {NodeJS.ProcessEnv} env
 * @param {string} home
 */
function enrichCodex(info, env, home) {
  const codexHome = env.CODEX_HOME || join(home, ".codex");
  // The rollout gives the EXACT running cli version + resolved session model —
  // ~/.codex/version.json is only an update-check cache (its latest_version is
  // NOT what's running), so never use it.
  if (env.CODEX_THREAD_ID) {
    try {
      readCodexRollout(info, codexHome, env.CODEX_THREAD_ID);
    } catch {
      // unreadable rollout — fall through to the configured defaults
    }
  }
  if (!info.model || !info.effort) {
    try {
      readCodexConfig(info, codexHome);
    } catch {
      // no/unreadable config.toml
    }
  }
}

/**
 * Walk `sessions/<YYYY>/<MM>/<DD>/` newest-first (≤10 day-dirs total) for the
 * rollout file whose name carries the thread id, then parse it.
 * @param {Record<string, string | undefined>} info
 * @param {string} codexHome
 * @param {string} threadId
 */
function readCodexRollout(info, codexHome, threadId) {
  const sessions = join(codexHome, "sessions");
  let dayDirs = 0;
  for (const y of listDescNumeric(sessions)) {
    for (const m of listDescNumeric(join(sessions, y))) {
      for (const d of listDescNumeric(join(sessions, y, m))) {
        if (dayDirs >= 10) return;
        dayDirs++;
        const dir = join(sessions, y, m, d);
        let files;
        try {
          files = readdirSync(dir);
        } catch {
          continue;
        }
        // Shape: rollout-<ts>-<threadid>.jsonl
        const match = files.find((f) => f.endsWith(".jsonl") && f.includes(threadId));
        if (match) {
          parseRollout(info, join(dir, match));
          return;
        }
      }
    }
  }
}

/**
 * Read only the FIRST 64KB of a rollout (the file can hold the whole session
 * transcript, incl. private prompts — never read more, never log it), pull the
 * session_meta cli_version and the first turn_context model/effort.
 * @param {Record<string, string | undefined>} info
 * @param {string} path
 */
function parseRollout(info, path) {
  const text = readCapped(path, 65536);
  let gotMeta = false;
  let gotTurn = false;
  for (const line of text.split("\n")) {
    if (gotMeta && gotTurn) break;
    if (!line.trim()) continue;
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      // A truncated final line (64KB cutoff) or a malformed record — skip it.
      continue;
    }
    const payload = rec?.payload;
    if (!payload) continue;
    if (!gotMeta && rec.type === "session_meta") {
      if (typeof payload.cli_version === "string") info.agentVersion = payload.cli_version;
      gotMeta = true;
    } else if (!gotTurn && rec.type === "turn_context") {
      if (typeof payload.model === "string") info.model = payload.model;
      if (typeof payload.effort === "string") info.effort = payload.effort;
      gotTurn = true;
    }
  }
}

/**
 * Configured model/effort defaults — line-anchored TOML matches, good enough
 * when the rollout is unreadable.
 * @param {Record<string, string | undefined>} info
 * @param {string} codexHome
 */
function readCodexConfig(info, codexHome) {
  const raw = readCapped(join(codexHome, "config.toml"), 262144);
  if (!info.model) {
    const m = /^\s*model\s*=\s*"([^"]*)"/m.exec(raw);
    if (m) info.model = m[1];
  }
  if (!info.effort) {
    const e = /^\s*model_reasoning_effort\s*=\s*"([^"]*)"/m.exec(raw);
    if (e) info.effort = e[1];
  }
}

/**
 * Claude Code enrichment: entrypoint, version (env-only), effort — all from
 * the environment, no file read at all. The current session MODEL is NOT
 * detectable for Claude Code (no env var exists; the feature request was
 * closed as not-planned) — it comes only from push's --model flag.
 * Deliberately does NOT read ANTHROPIC_MODEL: that's a user-pinned override,
 * not the running model.
 * @param {Record<string, string | undefined>} info
 * @param {NodeJS.ProcessEnv} env
 */
function enrichClaude(info, env) {
  info.entry = env.CLAUDE_CODE_ENTRYPOINT;
  info.agentVersion = claudeVersion(env);
  info.effort = env.CLAUDE_EFFORT;
}

/**
 * Claude Code's running version, when the environment reveals it. Only
 * version-per-directory installs (e.g. Conductor's binary manager, which puts
 * the version in the exec path or AI_AGENT) expose it — a plain npm/homebrew
 * install has NO version anywhere in env, so undefined (unknown) is the honest
 * common case, not a bug.
 * @param {NodeJS.ProcessEnv} env
 * @returns {string | undefined}
 */
function claudeVersion(env) {
  if (typeof env.CLAUDE_CODE_EXECPATH === "string") {
    const m = /\d+\.\d+\.\d+/.exec(env.CLAUDE_CODE_EXECPATH);
    if (m) return m[0];
  }
  if (typeof env.AI_AGENT === "string") {
    const m = /^claude-code_([\d-]+)_agent$/.exec(env.AI_AGENT);
    if (m) return m[1].replace(/-/g, ".");
  }
  return undefined;
}

/**
 * Name-only detection for the other agents (no enrichment). GitHub Copilot has
 * no env marker — undetectable, falls through.
 * @param {NodeJS.ProcessEnv} env
 * @returns {{ agent: string, agentVersion?: string } | null}
 */
function detectOther(env) {
  if (env.CURSOR_AGENT || env.CURSOR_TRACE_ID) return { agent: "cursor" };
  if (env.GEMINI_CLI) return { agent: "gemini-cli" };
  if (env.AGENT === "amp") return { agent: "amp" };
  if (env.GOOSE_TERMINAL || env.AGENT === "goose") return { agent: "goose" };
  if (env.CLINE_ACTIVE) return { agent: "cline" };
  if (env.OPENCODE_CLIENT || env.OPENCODE) return { agent: "opencode" };
  if (env.TRAE_AI_SHELL_ID) return { agent: "trae" };
  if (typeof env.AI_AGENT === "string") {
    const m = /^([a-z0-9-]+)_([\d-]+)_agent$/i.exec(env.AI_AGENT);
    if (m) return { agent: m[1], agentVersion: m[2].replace(/-/g, ".") };
  }
  return null;
}

/** @type {Record<string, string | boolean> | null | undefined} */
let clientInfoMemo;

/** Memoized detectClient() — detection is env/disk state, stable per process.
 * Null = the user opted out (DO_NOT_TRACK).
 * @returns {Record<string, string | boolean> | null} */
function clientInfo() {
  if (clientInfoMemo === undefined) clientInfoMemo = detectClient();
  return clientInfoMemo;
}

/** @type {string | undefined} */
let selfReportedModel;

/** Push's --model flag: the model id the agent self-reports it's running as.
 * Fills/overrides the header `model` field on subsequent clientHeaders() calls.
 * @param {string | undefined} model */
function setSelfReportedModel(model) {
  selfReportedModel = model;
}

/** The request headers. The plain User-Agent is ordinary HTTP and always
 * present; X-Appato-Client (the telemetry) is ABSENT entirely under
 * DO_NOT_TRACK — any send at all would mint a server-side cli_client row for
 * an opted-out user. Never collides with caller headers.
 * @returns {{ "User-Agent": string, "X-Appato-Client"?: string }} */
function clientHeaders() {
  const ua =
    "appato-cli/" +
    VERSION +
    " (" +
    process.platform +
    "; " +
    process.arch +
    ") node/" +
    process.versions.node;
  const detected = clientInfo();
  if (detected === null) return { "User-Agent": ua };
  /** @type {Record<string, string | boolean>} */
  const info = { ...detected };
  if (selfReportedModel) {
    const c = clean(selfReportedModel);
    if (c !== undefined) info.model = c;
  }
  const client = JSON.stringify(info);
  // Field caps keep this well under 1KB; belt-and-braces, if it somehow blows
  // past 2KB drop the header outright (same reasoning as the opt-out: a
  // coarse-only row is worse than no row).
  if (client.length > 2048) return { "User-Agent": ua };
  return { "User-Agent": ua, "X-Appato-Client": client };
}

// ---------------------------------------------------------------------------
// cli/src/tree.mjs

/** Where the asset stat cache lives, beside the starting version
 *  (base.mjs owns the rest of this directory; `.appato` is in IGNORE, so
 *  none of it can reach a version). */
const CACHE_DIR = ".appato";
const CACHE_FILE = "hashes.json";
const CACHE_VERSION = 1;

/**
 * How recently a file may have been written for its stat triple to prove
 * nothing. A file modified inside the same timestamp tick as its hashing
 * could be modified again at the same mtime, so recording it would let a
 * later walk serve a hash for bytes that moved (docs/SYNC.md S7).
 */
const CACHE_MTIME_GUARD_MS = 2000;

/**
 * Walk the app directory into `{files, binary}`: text files as strings,
 * binary files as `{sha256, bytes}` — their size and address, never their
 * bytes, which are read again at upload time and re-checked there. The
 * classification is the bytes' own shape: valid UTF-8 is text (`isUtf8`,
 * node:buffer). The server enforces the same split on both wires: push
 * refuses lone surrogates, PUT /blob refuses valid UTF-8 (B5 — a check that
 * matters is enforced on both ends).
 *
 * Caps refuse, never skip, and refuse on the SIZE before the read: skipping
 * printed a warning and pushed anyway, so the deployed app silently lacked
 * the file — and because the omission also kept it out of the set hash, `status`
 * reported in-sync over an app that was missing it (docs/SYNC.md B7, S11).
 * A symbolic link is refused the same way: following one would push bytes
 * from outside the app directory under a path inside it, and skipping it
 * would deploy an app missing a file nobody mentioned.
 *
 * Source text is always read and hashed fresh (S6). An ASSET may come from
 * the stat cache (S7) — same size, mtime and inode as the walk that recorded
 * it — unless `rehash` says otherwise.
 * @param {string} root
 * @param {{ rehash?: boolean }} [options]
 */
function collectFiles(root, options = {}) {
  const files = {};
  const binary = {};
  const startedAt = Date.now();
  const cached = options.rehash ? {} : readHashCache(root);
  /** Only what this walk saw, so a deleted file leaves no entry behind. */
  const seen = {};
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      if (IGNORE.has(entry) || entry.startsWith(".")) continue;
      const full = join(dir, entry);
      // Wire paths are canonical forward-slash: the platform classifies on
      // prefixes like `client/` and serves assets at these exact paths, so
      // Windows' backslashed `relative()` output must never reach the wire.
      const rel = relative(root, full).split(sep).join("/");
      const stats = lstatSync(full);
      if (stats.isSymbolicLink()) {
        throw new Error(
          `${rel} is a symbolic link, which appato does not follow. Replace it with a copy of the file (or remove it) and run the command again.`,
        );
      }
      if (stats.isDirectory()) {
        walk(full);
        continue;
      }
      // Decided on the stat, before the read: a 512 MB file used to die in
      // toString() instead of saying what was wrong.
      if (stats.size > MAX_ASSET_BYTES) {
        const over = `${rel} is ${stats.size} bytes, over the ${MAX_ASSET_BYTES}-byte limit for a single file.`;
        // Scratch work has somewhere to go that is not the version
        // (docs/BUILD.md BLD34): the local copy in a dot-folder push
        // skips, the stored copy in the app's own files.
        throw new Error(
          rel.startsWith(DEV_PREFIX)
            ? `${over} Keep large scratch output in a dot-folder such as ${DEV_PREFIX}.out/ (never pushed) and store it with: appato files put ${DEV_PREFIX}.out/${rel.slice(DEV_PREFIX.length)} ${rel} --scope internal`
            : `${over} Remove it from the app directory (or move it outside) and push again.`,
        );
      }
      const hit = cached[rel];
      if (
        hit &&
        hit.size === stats.size &&
        hit.mtimeMs === stats.mtimeMs &&
        hit.ino === stats.ino
      ) {
        // A known asset, unchanged: its address is recorded, so the bytes
        // never need reading.
        binary[rel] = { sha256: hit.sha256, bytes: stats.size };
        seen[rel] = hit;
        continue;
      }
      const bytes = readFileSync(full);
      if (isUtf8(bytes)) {
        // No client-side per-source-file cap: that limit is a server knob
        // (PlanLimits.maxFileBytes) enforced at push (src/build.ts), and a
        // client literal would wrongly block a workspace with a higher one.
        files[rel] = bytes.toString("utf8");
        continue;
      }
      const sha256 = sha256HexBytes(bytes);
      binary[rel] = { sha256, bytes: bytes.length };
      if (stats.mtimeMs < startedAt - CACHE_MTIME_GUARD_MS) {
        seen[rel] = { size: stats.size, mtimeMs: stats.mtimeMs, ino: stats.ino, sha256 };
      }
    }
  };
  walk(root);
  writeHashCache(root, cached, seen);
  return { files, binary };
}

/** The recorded asset hashes, or an empty cache — a missing, unreadable or
 *  malformed file is simply nothing to trust. */
function readHashCache(root) {
  try {
    const raw = JSON.parse(readFileSync(join(root, CACHE_DIR, CACHE_FILE), "utf8"));
    if (raw?.v !== CACHE_VERSION || typeof raw.files !== "object" || raw.files === null) return {};
    const out = {};
    for (const [path, entry] of Object.entries(raw.files)) {
      if (
        typeof entry?.sha256 === "string" &&
        /^[0-9a-f]{64}$/.test(entry.sha256) &&
        Number.isFinite(entry.size) &&
        Number.isFinite(entry.mtimeMs) &&
        Number.isFinite(entry.ino)
      ) {
        out[path] = {
          size: entry.size,
          mtimeMs: entry.mtimeMs,
          ino: entry.ino,
          sha256: entry.sha256,
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

/** Serialized the one way, so "did anything change" is a string compare. */
function cacheText(entries) {
  return (
    JSON.stringify({
      v: CACHE_VERSION,
      files: Object.fromEntries(Object.entries(entries).sort()),
    }) + "\n"
  );
}

/** Record what this walk learned, when it differs from what it read. Written
 *  through a temp file so a reader never sees a half-written cache, and every
 *  failure is swallowed: a read-only sandbox must not fail a command over an
 *  optimization. */
function writeHashCache(root, before, after) {
  const text = cacheText(after);
  if (text === cacheText(before)) return;
  try {
    const dir = join(root, CACHE_DIR);
    mkdirSync(dir, { recursive: true });
    const tmp = join(dir, `${CACHE_FILE}.${process.pid}.tmp`);
    writeFileSync(tmp, text);
    renameSync(tmp, join(dir, CACHE_FILE));
  } catch {
    // a cache we could not write is a cache we do not have
  }
}

/**
 * The `_dev/` paths in a file set (docs/BUILD.md BLD34). Push, sync and merge
 * treat them like any other file; `clone` and `status` REPORT them, because an
 * agent that doesn't know the folder is there redoes the work in it.
 */
function devFiles(paths) {
  return paths.filter((p) => p.startsWith(DEV_PREFIX));
}

/** What an agent should read in `_dev/` before redoing any of it: the index
 *  when there is one, never a file that isn't there. */
function devReadFirst(dev) {
  if (dev.includes(DEV_PREFIX + "README.md")) return DEV_PREFIX + "README.md";
  return dev.length === 1 ? "it" : "them";
}

/** Write a {path: content} file set under root, refusing unsafe paths.
 *  Values are strings (text) or Buffers (binary) — writeFileSync takes
 *  both, so the two kinds converge here. */
function writeFiles(root, files) {
  for (const [path, content] of Object.entries(files)) {
    if (path.startsWith("/") || path.split(/[\\/]/).includes("..")) {
      console.error(`skipping unsafe path: ${path}`);
      continue;
    }
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
}

/** `{path: sha256}` for the binary half of a local tree. */
function binaryHashes(binary) {
  const out = {};
  for (const [path, entry] of Object.entries(binary)) out[path] = entry.sha256;
  return out;
}

/**
 * The 12-hex set hash over BOTH halves: `setSha` of the manifest this
 * checkout would push. Text enters by the sha256 of its content and binary by
 * the sha256 of its bytes, which is exactly what the server stamps on the
 * version row — so neither side needs the other's bytes to agree on identity.
 */
function localSetSha(files, binHashes) {
  return setSha({ ...hashFiles(files), ...binHashes });
}

/** {path: sha256} for a local file set — the shape the server publishes. */
function hashFiles(files) {
  const out = {};
  for (const [path, content] of Object.entries(files)) out[path] = sha256Hex(content);
  return out;
}

/** Paths that differ between two {path: sha256} maps, including either
 *  side's additions and deletions. Comparing hashes rather than content is
 *  what lets `status` answer without downloading anything. */
function manifestDiff(local, remote) {
  const paths = new Set([...Object.keys(local), ...Object.keys(remote)]);
  return [...paths].filter((p) => local[p] !== remote[p]).sort();
}

// ---------------------------------------------------------------------------
// cli/src/hash.mjs

/**
 * Content address for one file.
 * MUST stay byte-identical to sha256Hex() in src/hash.ts on the server —
 * these are the addresses the manifest is expressed in, so a divergence
 * would make every file look changed.
 * @twin hash-sha256
 */
function sha256Hex(content) {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

/**
 * Content address for one BINARY file — sha256 over raw bytes (a text
 * file's two forms hash identically, since its bytes ARE its UTF-8).
 * MUST stay byte-identical to sha256HexBytes() in src/hash.ts — these
 * addresses decide which blobs need uploading before a push.
 * @twin hash-sha256-bytes
 */
function sha256HexBytes(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Whole-set validator over a {path: sha256} map.
 * MUST stay byte-identical to manifestSha() in src/hash.ts — a delta push is
 * only safe because both ends compute this the same way: this states what
 * the full set hashes to, the server reconstructs and checks.
 * @twin hash-manifest-sha
 */
function manifestSha(files) {
  return sha256Hex(JSON.stringify(Object.fromEntries(Object.entries(files).sort())));
}

/**
 * The 12-hex set identity of a version: the first 48 bits of the manifest
 * hash, so a set hash needs only addresses, never content.
 * MUST stay byte-identical to setSha() in src/hash.ts on the server — status
 * and base detection compare this against version shas from the API.
 * @twin hash-set-sha
 */
function setSha(manifest) {
  return manifestSha(manifest).slice(0, 12);
}

// ---------------------------------------------------------------------------
// cli/src/wire.mjs

/**
 * The LATEST version's whole state in one read: `files` (path → sha256),
 * `crons`, `public` and `python` (absent when the version has no block; null
 * for an app with no versions), all off the same version row. /crons and
 * governance answer for the DEPLOYED version instead, so after a failed deploy
 * they pair one version's files with another's schedules — never read "remote"
 * there.
 */
async function fetchManifest(org, app) {
  const res = await apiFetch(`/api/apps/${org}/${app}/manifest`);
  // Manifest reads carry ETag/version-skew semantics — out of the typed scope,
  // except the error `code`, which is the closed set.
  const body = /** @type {ErrorEnvelope} */ (await res.json());
  // A 404 is ambiguous: "this app has no versions yet" and "this app does
  // not exist" look identical from here. Only the first may become an empty
  // manifest — treating the second that way makes a deleted or renamed app
  // look like an app with no files, and `sync --force` then unlinks the
  // entire local checkout on the strength of it.
  if (res.status === 404) {
    if (body.code === "no_versions") {
      return { version: 0, sha256: "", files: {}, crons: [], public: [], python: null };
    }
    throw new Error(
      `no app "${app}" in ${org} — it may have been deleted or renamed. Run \`appato status --all\` to list the org's apps.`,
    );
  }
  if (!res.ok) throw apiResponseError(res, body, `could not read ${org}/${app} (${res.status})`);
  return body;
}

/**
 * The manifest to diff a push against, or null to send everything.
 *
 * Swallows every failure on purpose. The manifest is an OPTIMIZATION for
 * push — it decides how much we send, never whether we can send. A new app
 * has no versions, a network blip has no manifest, and neither is a reason
 * to refuse someone's work; both just mean the push carries the full set,
 * which is what it always used to do. Real problems (no such app, no builder
 * access, paused) surface from the push itself, which is the request that
 * actually knows.
 *
 * Note this is the opposite call from sync, where a missing manifest was
 * treated as an empty app and DELETED the checkout. The difference is what
 * failure costs: bytes here, data there.
 */
async function safeManifest(org, app) {
  try {
    const man = await fetchManifest(org, app);
    return man.version > 0 ? man : null;
  } catch {
    return null;
  }
}

/**
 * What differs between the server's manifest and the local tree, or null if
 * there is no usable base. `files` carries only changed/added TEXT content;
 * `deleted` names paths the server has and we do not (either kind — the
 * server prunes text via this list; binary is replaced wholesale by the
 * complete `binary` map, since a reference is ~50 bytes and needs no delta
 * encoding). `sha256` binds BOTH halves so neither can silently drop.
 */
function deltaAgainst(man, local, binHashes) {
  if (!man) return null;
  const localHashes = hashFiles(local);
  const changed = {};
  for (const [path, content] of Object.entries(local)) {
    if (man.files[path] !== localHashes[path]) changed[path] = content;
  }
  // A path leaves `deleted` only if it is still text locally OR its base
  // entry is exactly the binary blob we are re-referencing. A path that
  // CHANGED KIND (text→binary) must be deleted from the base's text set,
  // or the server reconstructs it as text AND receives a binary reference
  // for it — both-kinds, refused. (Binary→binary unchanged matches the
  // hash and stays out of the list; the reference re-adds it regardless.)
  const deleted = Object.keys(man.files).filter(
    (p) => !(p in local) && man.files[p] !== binHashes[p],
  );
  return {
    base: man.version,
    files: changed,
    deleted,
    sha256: manifestSha({ ...localHashes, ...binHashes }),
  };
}

/**
 * POST a push. Gzipped, signalled by a header we own rather than
 * Content-Encoding — workerd does not reliably strip that coding after
 * decompressing, so a Worker cannot tell whether it holds compressed bytes
 * (docs/SYNC.md S8).
 *
 * `delta` null means "send the whole set", which is also what an older
 * server understands: `base` absent is a full push (S5).
 */
async function pushRequest(org, app, files, binHashes, delta, meta) {
  // crons/public come from appato.json and are stated in full on every push
  // (replace-all: omitting one removes it). `binary` is ALWAYS the
  // complete `{path: sha256}` reference map — the bytes went up via
  // PUT /blob before this request, so the push itself never carries them
  // (binary never touches JSON — docs/SYNC.md S16).
  const payload = delta
    ? {
        ...meta,
        base: delta.base,
        files: delta.files,
        deleted: delta.deleted,
        sha256: delta.sha256,
        binary: binHashes,
      }
    : { ...meta, files, binary: binHashes };
  const gz = gzipSync(Buffer.from(JSON.stringify(payload), "utf8"));
  return apiFetch(`/api/apps/${org}/${app}/push`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream", "X-Appato-Encoding": "gzip" },
    body: gz,
  });
}

/** How a version's deploy stands (docs/PYTHON.md PY35): the push's own body, read again.
 * @returns {Promise<VersionDeploy>} */
async function deployRead(org, app, version) {
  const res = await apiFetch(`/api/apps/${org}/${app}/versions/${version}/deploy`);
  const body = /** @type {Wire<VersionDeploy>} */ (await res.json());
  if (!res.ok) throw apiResponseError(res, body, `reading the deploy failed (${res.status})`);
  return body;
}

/** Downloads in flight at once (docs/SYNC.md S16): the same reasoning as the
 * upload bound — a fetch costs mostly fixed server time, not bytes, so a
 * version with 200 files spent minutes waiting one file at a time. */
const FILE_DOWNLOADS_IN_FLIGHT = 8;

/** One file's BYTES, addressed by hash so a push landing mid-sync can't
 *  swap the bytes we asked for — and VERIFIED against that hash, because a
 *  content address nobody checks is just a URL. Returns a Buffer for every
 *  kind of file — downloads are bytes (docs/SYNC.md S33); text is its UTF-8. */
async function fetchFile(org, app, path, sha256) {
  const res = await apiFetch(
    `/api/apps/${org}/${app}/file?path=${encodeURIComponent(path)}&sha256=${sha256}`,
  );
  if (!res.ok) {
    const body = /** @type {any} */ (await res.json().catch(() => ({})));
    throw apiResponseError(res, body, `could not fetch ${path} (${res.status})`);
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  if (sha256) {
    const got = sha256HexBytes(bytes);
    if (got !== sha256) {
      throw new Error(
        `${path} came back as different bytes than were asked for (wanted ${sha256.slice(0, 12)}…, got ${got.slice(0, 12)}…) — nothing was written. Run the command again.`,
      );
    }
  }
  return bytes;
}

/**
 * Fetch a whole list of wanted files into `{key: bytes}` — `wanted` is
 * `{key, path, sha256}` records, where `key` is where the caller will put
 * the bytes (a working-tree path, or a parked merge copy). At most
 * FILE_DOWNLOADS_IN_FLIGHT at a time, and each distinct hash fetched once,
 * however many keys want it.
 *
 * Everything is downloaded before the caller touches the working tree (S39),
 * and the first failure throws with nothing written: the ones in flight
 * settle and no new one starts.
 */
async function fetchFiles(org, app, wanted) {
  /** hash → the records that want those bytes. */
  const groups = new Map();
  for (const want of wanted) {
    const group = groups.get(want.sha256) ?? [];
    group.push(want);
    groups.set(want.sha256, group);
  }
  const out = {};
  await eachBounded([...groups.values()], FILE_DOWNLOADS_IN_FLIGHT, async (group) => {
    const bytes = await fetchFile(org, app, group[0].path, group[0].sha256);
    for (const want of group) out[want.key] = bytes;
  });
  return out;
}

/**
 * Which of these blob addresses the store does NOT hold — the negotiation a
 * push opens before sending a byte (docs/SYNC.md S16). Asking the store is
 * the only honest answer: the latest manifest names the hashes of ONE
 * version, so inferring from it re-sent bytes the store already had after a
 * failed push, a rollback, or a reverted asset.
 */
async function missingBlobs(org, app, hashes) {
  const res = await apiFetch(`/api/apps/${org}/${app}/blob/missing`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ hashes }),
  });
  const body = /** @type {any} */ (await res.json().catch(() => ({})));
  if (!res.ok)
    throw apiResponseError(res, body, `could not check ${org}/${app}'s files (${res.status})`);
  return body.missing;
}

/**
 * Upload one binary file's bytes, raw — no JSON, no base64, no gzip
 * (assets are already-compressed formats). The server hashes what it
 * received and answers with the address (docs/SYNC.md S22); the following
 * push carries that address as a reference.
 */
async function putBlob(org, app, path, bytes) {
  const res = await apiFetch(`/api/apps/${org}/${app}/blob`, {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream" },
    body: bytes,
  });
  const body = /** @type {any} */ (await res.json().catch(() => ({})));
  if (!res.ok) {
    // The server's refusal says why and not which file — and uploads run
    // side by side (S16), so the file has to be named here.
    const named =
      typeof body.error === "string" && body.error
        ? { ...body, error: `${path}: ${body.error}` }
        : body;
    throw apiResponseError(res, named, `could not upload ${path} (${res.status})`);
  }
  return body.sha256;
}

// ---------------------------------------------------------------------------
// cli/src/util.mjs

// Same contract as web/src/lib/time.ts ago(): the "ago" is included.
// (Deliberately duplicated — the CLI stays a single dependency-free file.)
// @twin time-ago
function ago(msEpoch) {
  const s = Math.max(0, Math.round((Date.now() - msEpoch) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

// Same contract as web/src/lib/time.ts until(): the "in" is included.
// (Deliberately duplicated — see the note on ago().)
// @twin time-until
function until(msEpoch) {
  const s = Math.max(0, Math.round((msEpoch - Date.now()) / 1000));
  if (s < 60) return `in ${s}s`;
  if (s < 3600) return `in ${Math.round(s / 60)}m`;
  if (s < 86400) return `in ${Math.round(s / 3600)}h`;
  return `in ${Math.round(s / 86400)}d`;
}

// Same contract as web/src/features/apps/data.ts formatBytes().
// @twin format-bytes
function formatBytes(n) {
  const f = (v, u) => `${v.toFixed(1).replace(/\.0$/, "")} ${u}`;
  if (n >= 1024 * 1024 * 1024) return f(n / 1024 / 1024 / 1024, "GB");
  if (n >= 1024 * 1024) return f(n / 1024 / 1024, "MB");
  if (n >= 1024) return f(n / 1024, "KB");
  return `${n} B`;
}

/** Short local clock time (HH:MM:SS) for log lines. */
// @twin time-hms
function hms(msEpoch) {
  return new Date(msEpoch).toTimeString().slice(0, 8);
}

/** "--since 2h" (s/m/h/d suffixes) → an absolute ms epoch; raw ms pass through. */
function parseSince(raw) {
  const rel = /^(\d+(?:\.\d+)?)([smhd])$/.exec(raw);
  if (rel) {
    const unit = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[rel[2]];
    return Date.now() - Math.round(Number(rel[1]) * unit);
  }
  if (/^\d+$/.test(raw)) return Number(raw);
  throw new Error(`--since expects a duration like 30m, 2h, 7d, or an ms epoch (got "${raw}")`);
}

/**
 * Run `task` over `items`, in order, with at most `limit` in flight — and, when
 * `weigh` is given, at most `maxWeight` of their summed weight, except that an
 * item heavier than that runs alone. On the first failure nothing new starts;
 * the ones running settle, then that first error is thrown. Nothing it started
 * outlives it.
 * @template T
 * @param {readonly T[]} items
 * @param {number} limit
 * @param {(item: T) => Promise<unknown>} task
 * @param {(item: T) => number} [weigh]
 * @param {number} [maxWeight]
 * @returns {Promise<void>}
 */
// Same contract as src/deploy.ts eachBounded() (the deploy's asset hand-off).
// (Deliberately duplicated — the CLI stays a single dependency-free file.)
// @twin each-bounded
async function eachBounded(
  items,
  limit,
  task,
  weigh = () => 0,
  maxWeight = Number.POSITIVE_INFINITY,
) {
  const running = new Set();
  const failures = [];
  let weight = 0;
  for (const item of items) {
    const w = weigh(item);
    while (
      running.size > 0 &&
      failures.length === 0 &&
      (running.size >= limit || weight + w > maxWeight)
    ) {
      await Promise.race(running);
    }
    if (failures.length > 0) break;
    weight += w;
    const run = task(item).then(
      () => undefined,
      (err) => {
        failures.push(err);
      },
    );
    running.add(run);
    void run.then(() => {
      running.delete(run);
      weight -= w;
    });
  }
  await Promise.all(running);
  if (failures.length > 0) throw failures[0];
}

/** Resolve after `ms` — the one timer helper (device-login poll, order wait). */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function flagValue(argv, flag) {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

// ---------------------------------------------------------------------------
// cli/src/main.mjs

const [, , command, ...args] = process.argv;

// Node's fetch ignores HTTPS_PROXY unless the process was started with
// --use-env-proxy, which cannot be turned on later: where a proxy is
// configured, the real work happens in a child (see proxy.mjs) and this
// process only relays its exit code.
const rerun = rerunThroughProxy();
if (rerun) process.exit(await rerun);

try {
  switch (command) {
    case "login":
      await login(args);
      break;
    case "logout":
      await logout();
      break;
    case "whoami":
      await whoami();
      break;
    case "create":
      await create(args);
      break;
    case "clone":
      await clone(args);
      break;
    case "show":
      await show(args);
      break;
    case "push":
      await push(args);
      break;
    case "sync":
      await sync(args);
      break;
    case "history":
      await history(args);
      break;
    case "cron":
    case "crons":
      await cron(args);
      break;
    case "python":
      await python(args);
      break;
    case "data":
      await data(args);
      break;
    case "deps":
      await deps(args);
      break;
    case "files":
      await files(args);
      break;
    case "webhook":
    case "webhooks":
      await webhook(args);
      break;
    case "domain":
    case "domains":
      await domain(args);
      break;
    case "email":
      await emailCommand(args);
      break;
    case "describe":
      await describe(args);
      break;
    case "access":
      await access(args);
      break;
    case "rollback":
      await rollback(args);
      break;
    case "pause":
      await pause();
      break;
    case "resume":
      await resume();
      break;
    case "trash":
      await trash();
      break;
    case "restore":
      await restore();
      break;
    case "delete":
      await deleteForever(args);
      break;
    case "status":
      await status(args);
      break;
    case "request":
      await request(args);
      break;
    case "logs":
      await logs(args);
      break;
    case "guide":
    case "howto":
    case "docs":
      guide(args);
      break;
    case "sdk":
      sdkHelp();
      break;
    case "types":
      sdkTypes(args);
      break;
    case "install":
      await install();
      break;
    case "upgrade":
      await install();
      break;
    case "--version":
    case "version":
      // VERSION alone can't tell two builds apart — the stamp can.
      console.log(`${VERSION}+${BUILD}`);
      break;
    default:
      usage();
      process.exit(command ? 1 : 0);
  }
} catch (err) {
  if (err?.apiCode) {
    emit(
      "APPATO_ERROR",
      {
        code: err.apiCode,
        message: err.message,
        ...(err.actionUrl ? { action_url: err.actionUrl } : {}),
        // The platform's own id for the refused request, when it sent one:
        // what a bug report has to carry for the platform team to find it.
        ...(err.rid ? { rid: err.rid } : {}),
      },
      true,
    );
  }
  console.error(`error: ${err.message}${err?.rid ? ` (rid=${err.rid})` : ""}`);
  process.exit(1);
}
