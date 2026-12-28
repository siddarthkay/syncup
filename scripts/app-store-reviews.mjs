#!/usr/bin/env node
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const APP_ID = '6762605078';
const ASC_API = 'https://api.appstoreconnect.apple.com';
const GITHUB_API = 'https://api.github.com';
const LABEL = 'app-store-review';
const MAX_WRITES_PER_RUN = 25;
const RETRY_DELAYS_MS = [2000, 8000];

// Anchored to the start of the body, where review text cannot reach.
const MARKER = /^<!-- app-store-review:([\w.-]+):([0-9a-f]{16}) -->/;

// Make's `-include .env.fastlane` keeps the quotes around a value.
function envValue(env, name) {
  return (env[name] ?? '').trim().replace(/^(["'])(.*)\1$/s, '$2');
}

function loadPrivateKey(env) {
  const path = envValue(env, 'APP_STORE_CONNECT_KEY_P8_PATH');
  const encoded = envValue(env, 'APP_STORE_CONNECT_KEY_P8');
  if (!path && !encoded) {
    throw new Error('Set APP_STORE_CONNECT_KEY_P8 (the .p8 file, base64) or APP_STORE_CONNECT_KEY_P8_PATH');
  }
  const pem = path
    ? readFileSync(path.replace(/^~(?=\/)/, homedir()), 'utf8')
    : Buffer.from(encoded, 'base64').toString('utf8');
  try {
    return createPrivateKey(pem);
  } catch {
    throw new Error('The App Store Connect key is not a .p8 private key');
  }
}

const isOn = (value) => !['', '0', 'false'].includes(value);

function readConfig(env) {
  const config = {
    keyId: envValue(env, 'APP_STORE_CONNECT_KEY_ID'),
    issuerId: envValue(env, 'APP_STORE_CONNECT_ISSUER_ID'),
    repo: envValue(env, 'GITHUB_REPOSITORY'),
    githubToken: envValue(env, 'GITHUB_TOKEN'),
    assignee: envValue(env, 'REVIEW_ASSIGNEE'),
    dryRun: isOn(envValue(env, 'DRY_RUN')),
    refresh: isOn(envValue(env, 'REFRESH')),
  };
  const missing = [
    !config.keyId && 'APP_STORE_CONNECT_KEY_ID',
    !config.issuerId && 'APP_STORE_CONNECT_ISSUER_ID',
    !config.dryRun && !config.repo && 'GITHUB_REPOSITORY',
    !config.dryRun && !config.githubToken && 'GITHUB_TOKEN',
  ].filter(Boolean);
  if (missing.length > 0) {
    throw new Error(`Missing environment variables: ${missing.join(', ')}`);
  }
  return { ...config, privateKey: loadPrivateKey(env) };
}

const base64url = (text) => Buffer.from(text).toString('base64url');

export function signAscToken({ keyId, issuerId, privateKey, now = Date.now() }) {
  const issuedAt = Math.floor(now / 1000);
  const header = { alg: 'ES256', kid: keyId, typ: 'JWT' };
  const claims = { iss: issuerId, iat: issuedAt, exp: issuedAt + 300, aud: 'appstoreconnect-v1' };
  const signingInput = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`;
  const signature = sign('sha256', Buffer.from(signingInput), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `${signingInput}.${signature.toString('base64url')}`;
}

async function call(http, method, url, { headers, body, accept = [200] }) {
  const response = await http.fetch(url, {
    method,
    headers: { ...headers, ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!accept.includes(response.status)) {
    const detail = (await response.text()).slice(0, 500);
    const failure = new Error(`${method} ${url} answered ${response.status}: ${detail}`);
    failure.permanent = response.status < 500 && response.status !== 429;
    throw failure;
  }
  return response.json();
}

async function getWithRetry(http, url, headers) {
  for (const delay of RETRY_DELAYS_MS) {
    try {
      return await call(http, 'GET', url, { headers });
    } catch (failure) {
      if (failure.permanent) throw failure;
      await http.pause(delay);
    }
  }
  return call(http, 'GET', url, { headers });
}

const oneLine = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

function toReview({ id, attributes, relationships }) {
  if (!/^[\w.-]+$/.test(id)) {
    throw new Error(`Unexpected review id: ${JSON.stringify(id)}`);
  }
  return {
    id,
    rating: Math.min(5, Math.max(0, Math.trunc(Number(attributes.rating)) || 0)),
    title: oneLine(attributes.title),
    body: String(attributes.body ?? '').trim(),
    nickname: oneLine(attributes.reviewerNickname),
    territory: oneLine(attributes.territory),
    createdAt: Date.parse(attributes.createdDate) || 0,
    answered: Boolean(relationships?.response?.data),
  };
}

async function ascList(http, token, path, query) {
  const items = [];
  let url = `${ASC_API}${path}?${new URLSearchParams({ ...query, limit: '200' })}`;
  while (url) {
    // The token is sent wherever this link points.
    if (!url.startsWith(`${ASC_API}/`)) {
      throw new Error(`Unexpected page link from App Store Connect: ${url}`);
    }
    const page = await getWithRetry(http, url, { Authorization: `Bearer ${token}` });
    items.push(...page.data);
    url = page.links?.next;
  }
  return items;
}

async function fetchReviews(http, token) {
  const items = await ascList(http, token, `/v1/apps/${APP_ID}/customerReviews`, {
    sort: '-createdDate',
    include: 'response',
    'fields[customerReviews]': 'rating,title,body,reviewerNickname,createdDate,territory,response',
    'fields[customerReviewResponses]': 'state',
  });
  return items.map(toReview);
}

// A review does not say which version it is about, so each version is asked
// for its reviews, newest first, until every wanted review is placed.
async function fetchVersions(http, token, reviewIds) {
  const wanted = new Set(reviewIds);
  const found = new Map();
  if (wanted.size === 0) return found;
  const appVersions = await ascList(http, token, `/v1/apps/${APP_ID}/appStoreVersions`, {
    'fields[appStoreVersions]': 'versionString,createdDate',
  });
  const age = (version) => Date.parse(version.attributes.createdDate) || 0;
  for (const { id, attributes } of appVersions.toSorted((a, b) => age(b) - age(a))) {
    if (wanted.size === 0) break;
    const path = `/v1/appStoreVersions/${encodeURIComponent(id)}/customerReviews`;
    for (const review of await ascList(http, token, path, { 'fields[customerReviews]': 'rating' })) {
      if (wanted.delete(review.id)) found.set(review.id, oneLine(attributes.versionString));
    }
  }
  return found;
}

function githubClient(http, repo, token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'app-store-reviews',
    ...(token && { Authorization: `Bearer ${token}` }),
  };
  const url = (path) => `${GITHUB_API}/repos/${repo}${path}`;
  return {
    get: (path) => getWithRetry(http, url(path), headers),
    // GitHub asks for a second between requests that create content.
    async send(method, path, body, accept = [200, 201]) {
      const result = await call(http, method, url(path), { headers, body, accept });
      await http.pause(1000);
      return result;
    },
  };
}

async function fetchTrackedIssues(github) {
  const tracked = new Map();
  for (let page = 1; ; page += 1) {
    const issues = await github.get(`/issues?labels=${LABEL}&state=all&per_page=100&page=${page}`);
    for (const issue of issues) {
      const marker = MARKER.exec(issue.body ?? '');
      if (marker) tracked.set(marker[1], { ...issue, fingerprint: marker[2] });
    }
    if (issues.length < 100) return tracked;
  }
}

// Changing what is hashed makes every tracked review look edited once.
export function fingerprint(review) {
  const content = JSON.stringify([review.rating, review.title, review.body]);
  return createHash('sha256').update(content).digest('hex').slice(0, 16);
}

// The zero-width space keeps @name from notifying a GitHub user and #123
// from linking another issue.
export function escapeMarkdown(text) {
  return text
    .replace(/[^\P{Cc}\n\t]/gu, '')
    .replace(/[!-/:-@[-`{-~]/g, '\\$&')
    .replace(/[@#]/g, '$&\u200b');
}

export function renderIssue(review) {
  const stars = '★'.repeat(review.rating) + '☆'.repeat(5 - review.rating);
  const facts = [
    stars,
    escapeMarkdown(review.territory),
    new Date(review.createdAt).toISOString().slice(0, 10),
    review.version && `version ${escapeMarkdown(review.version)}`,
    review.nickname && `by ${escapeMarkdown(review.nickname)}`,
  ].filter(Boolean);
  const quoted = [review.title && `**${escapeMarkdown(review.title)}**`, escapeMarkdown(review.body)]
    .filter(Boolean)
    .join('\n\n')
    .split('\n')
    .map((line) => `> ${line.trim()}`.trimEnd())
    .join('\n');
  const store = review.version ? `App Store ${review.version}` : 'App Store';
  const heading = `${stars} ${review.title || 'Untitled review'} (${store}, ${review.territory})`;
  const quote = `${facts.join(' · ')}\n\n${quoted}`;
  return {
    title: [...heading].slice(0, 200).join(''),
    quote,
    body: [
      `<!-- app-store-review:${review.id}:${fingerprint(review)} -->`,
      quote,
      `[Reply in App Store Connect](https://appstoreconnect.apple.com/apps/${APP_ID}/distribution/ratings/ios) · ` +
        `[Reviews on the App Store](https://apps.apple.com/app/id${APP_ID}?see-all=reviews)`,
    ].join('\n\n'),
  };
}

export function planWrites(reviews, tracked, refresh) {
  const writes = [];
  for (const review of [...reviews].sort((a, b) => a.createdAt - b.createdAt)) {
    const issue = tracked.get(review.id);
    const edited = Boolean(issue) && issue.fingerprint !== fingerprint(review);
    const wanted = issue ? edited || refresh : !review.answered;
    if (wanted) writes.push({ review, issue, edited });
  }
  return writes;
}

function changesSomething({ review, issue, edited }) {
  if (!issue || edited) return true;
  const { title, body } = renderIssue(review);
  return title !== issue.title || body !== issue.body;
}

async function openIssue(github, review, assignee) {
  const { title, body } = renderIssue(review);
  const issue = await github.send('POST', '/issues', {
    title,
    body,
    labels: [LABEL],
    assignees: assignee ? [assignee] : [],
  });
  return `opened #${issue.number}: ${title}`;
}

// Comment first: it sends the email, and the next run repeats it if the
// body update fails.
async function updateIssue(github, { review, issue, edited }) {
  const { title, quote, body } = renderIssue(review);
  if (edited) {
    await github.send('POST', `/issues/${issue.number}/comments`, {
      body: `The customer edited this review. It now reads:\n\n${quote}`,
    });
  }
  await github.send('PATCH', `/issues/${issue.number}`, { title, body });
  return `${edited ? 'commented on' : 'refreshed'} #${issue.number}: ${title}`;
}

function describe({ review, issue, edited }) {
  const { title } = renderIssue(review);
  if (!issue) return `would open: ${title}`;
  return `would ${edited ? 'comment on' : 'refresh'} #${issue.number}: ${title}`;
}

const printLine = (line) => process.stdout.write(`${line}\n`);

export async function run({ env = process.env, fetchImpl = fetch, pause = sleep, log = printLine } = {}) {
  const config = readConfig(env);
  const http = { fetch: fetchImpl, pause };
  const github = githubClient(http, config.repo, config.githubToken);

  const token = signAscToken(config);
  const reviews = await fetchReviews(http, token);
  const tracked = config.repo ? await fetchTrackedIssues(github) : new Map();
  const planned = planWrites(reviews, tracked, config.refresh);
  const versions = await fetchVersions(http, token, planned.map((write) => write.review.id));
  const writes = planned
    .map((write) => ({ ...write, review: { ...write.review, version: versions.get(write.review.id) } }))
    .filter(changesSomething);
  const due = writes.slice(0, MAX_WRITES_PER_RUN);

  if (!config.dryRun && due.some((write) => !write.issue)) {
    const label = { name: LABEL, color: '0a84ff', description: 'A customer review on the App Store' };
    await github.send('POST', '/labels', label, [201, 422]);
  }
  for (const write of due) {
    if (config.dryRun) log(describe(write));
    else if (write.issue) log(await updateIssue(github, write));
    else log(await openIssue(github, write.review, config.assignee));
  }

  const left = writes.length - due.length;
  const counts = [
    `${reviews.length} reviews on the App Store`,
    `${tracked.size} with an issue`,
    `${due.length} ${config.dryRun ? 'to handle' : 'handled'}`,
    left > 0 && `${left} left for the next run`,
  ];
  log(`${counts.filter(Boolean).join(', ')}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  await run();
}
