import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { test } from 'node:test';

import { escapeMarkdown, fingerprint, renderIssue, run, signAscToken } from './app-store-reviews.mjs';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });

const ENV = {
  APP_STORE_CONNECT_KEY_ID: 'KEY123',
  APP_STORE_CONNECT_ISSUER_ID: '"issuer-1"',
  APP_STORE_CONNECT_KEY_P8: Buffer.from(privateKey.export({ type: 'pkcs8', format: 'pem' })).toString('base64'),
  GITHUB_REPOSITORY: 'owner/repo',
  GITHUB_TOKEN: 'github-token',
  REVIEW_ASSIGNEE: 'owner',
};

function decodeToken(token) {
  const [header, claims, signature] = token.split('.');
  return {
    header: JSON.parse(Buffer.from(header, 'base64url')),
    claims: JSON.parse(Buffer.from(claims, 'base64url')),
    valid: verify(
      'sha256',
      Buffer.from(`${header}.${claims}`),
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'base64url'),
    ),
  };
}

function appleReview(id, fields = {}) {
  const { answered = false, ...attributes } = fields;
  return {
    type: 'customerReviews',
    id,
    attributes: {
      rating: 5,
      title: 'Great',
      body: 'Works well',
      reviewerNickname: 'someone',
      createdDate: '2026-12-01T10:00:00-08:00',
      territory: 'USA',
      ...attributes,
    },
    relationships: { response: { data: answered ? { type: 'customerReviewResponses', id: `r-${id}` } : null } },
  };
}

function normalized(id, { version, ...fields } = {}) {
  const { attributes } = appleReview(id, fields);
  return {
    id,
    rating: attributes.rating,
    title: attributes.title,
    body: attributes.body,
    nickname: attributes.reviewerNickname,
    territory: attributes.territory,
    createdAt: Date.parse(attributes.createdDate),
    version,
  };
}

const json = (status, body) => new Response(JSON.stringify(body), { status });

const REVIEWS_PATH = '/v1/apps/6762605078/customerReviews';

function fakeApis({ pages, issues = [], versions = [] }) {
  const world = { issues: issues.map((issue, index) => ({ number: index + 1, ...issue })), writes: [], appleCalls: [] };

  const apple = (url, init) => {
    world.appleCalls.push(url.pathname);
    const token = decodeToken(init.headers.Authorization.replace('Bearer ', ''));
    if (!token.valid || token.claims.iss !== 'issuer-1') return json(401, { errors: [{ code: 'NOT_AUTHORIZED' }] });
    if (url.pathname.endsWith('/appStoreVersions')) {
      return json(200, { data: versions.map(({ reviews, ...attributes }) => ({ id: attributes.versionString, attributes })) });
    }
    const version = versions.find(({ versionString }) => url.pathname.includes(`/appStoreVersions/${versionString}/`));
    if (version) return json(200, { data: version.reviews.map((id) => ({ id })) });
    const page = pages[Number(url.searchParams.get('cursor') ?? 0)];
    return typeof page === 'function' ? page(world) : json(200, page);
  };

  const github = (url, init) => {
    const path = url.pathname.replace('/repos/owner/repo', '');
    const body = init.body && JSON.parse(init.body);
    if (init.method === 'GET') {
      const page = Number(url.searchParams.get('page'));
      return json(200, world.issues.slice((page - 1) * 100, page * 100));
    }
    world.writes.push({ method: init.method, path, body });
    if (path === '/labels') return json(422, { message: 'Validation Failed' });
    if (path === '/issues') {
      const issue = { number: world.issues.length + 1, ...body };
      world.issues.push(issue);
      return json(201, issue);
    }
    return json(init.method === 'POST' ? 201 : 200, {});
  };

  world.fetchImpl = async (address, init) => {
    const url = new URL(address);
    return url.hostname === 'api.github.com' ? github(url, init) : apple(url, init);
  };
  return world;
}

async function poll(world, env = ENV) {
  const lines = [];
  await run({ env, fetchImpl: world.fetchImpl, pause: async () => {}, log: (line) => lines.push(line) });
  return lines;
}

function tracked(id, fields) {
  const { title, body } = renderIssue(normalized(id, fields));
  return { title, body };
}

test('the App Store Connect token is an ES256 JWT that lives five minutes', () => {
  const token = decodeToken(signAscToken({ keyId: 'KEY123', issuerId: 'issuer-1', privateKey, now: 1_000_000 }));

  assert.equal(token.valid, true);
  assert.deepEqual(token.header, { alg: 'ES256', kid: 'KEY123', typ: 'JWT' });
  assert.deepEqual(token.claims, { iss: 'issuer-1', iat: 1000, exp: 1300, aud: 'appstoreconnect-v1' });
});

test('review text cannot mention, cross-reference or format', () => {
  const escaped = escapeMarkdown('@octocat see #12 <img src=x> [a](b) **bold**\u0007');

  assert.doesNotMatch(escaped, /@octocat|#12|\u0007/);
  assert.doesNotMatch(escaped, /(?<!\\)[<[*]/);
});

test('each new review becomes an assigned, labelled issue, oldest first', async () => {
  const world = fakeApis({
    pages: [
      {
        data: [
          appleReview('new-late', { title: 'Later', rating: 2, createdDate: '2026-12-20T10:00:00Z' }),
          appleReview('new-early', { title: 'Earlier', createdDate: '2026-12-10T10:00:00Z' }),
          appleReview('seen'),
          appleReview('answered-before-tracking', { answered: true }),
        ],
      },
    ],
    issues: [tracked('seen')],
  });

  await poll(world);

  const opened = world.writes.filter((write) => write.path === '/issues');
  assert.deepEqual(
    opened.map((write) => write.body.title),
    ['★★★★★ Earlier (App Store, USA)', '★★☆☆☆ Later (App Store, USA)'],
  );
  assert.deepEqual(opened[0].body.labels, ['app-store-review']);
  assert.deepEqual(opened[0].body.assignees, ['owner']);
  assert.match(opened[0].body.body, /^<!-- app-store-review:new-early:[0-9a-f]{16} -->/);

  await poll(world);
  assert.equal(world.writes.filter((write) => write.path === '/issues').length, 2);
});

test('an issue names the version the review is about', async () => {
  const world = fakeApis({
    pages: [{ data: [appleReview('new')] }],
    versions: [
      { versionString: '1.1.10', createdDate: '2026-06-01T00:00:00Z', reviews: ['old'] },
      { versionString: '1.1.18', createdDate: '2026-11-01T00:00:00Z', reviews: [] },
      { versionString: '1.1.16', createdDate: '2026-09-01T00:00:00Z', reviews: ['new'] },
    ],
  });

  await poll(world);

  const [opened] = world.writes.filter((write) => write.path === '/issues');
  assert.equal(opened.body.title, '★★★★★ Great (App Store 1.1.16, USA)');
  assert.match(opened.body.body, /version 1\\\.1\\\.16/);
  assert.ok(!world.appleCalls.includes('/v1/appStoreVersions/1.1.10/customerReviews'));

  const before = world.appleCalls.length;
  await poll(world);
  assert.equal(world.appleCalls.length, before + 1);
});

test('a refresh rewrites out-of-date issues without a comment', async () => {
  const world = fakeApis({
    pages: [{ data: [appleReview('stale'), appleReview('current')] }],
    versions: [{ versionString: '1.1.16', createdDate: '2026-09-01T00:00:00Z', reviews: ['stale', 'current'] }],
    issues: [tracked('stale'), tracked('current', { version: '1.1.16' })],
  });

  await poll(world);
  assert.deepEqual(world.writes, []);

  await poll(world, { ...ENV, REFRESH: 'true' });
  assert.deepEqual(
    world.writes.map((write) => `${write.method} ${write.path}`),
    ['PATCH /issues/1'],
  );
  assert.match(world.writes[0].body.title, /App Store 1\.1\.16/);
  assert.match(world.writes[0].body.body, /distribution\/ratings\/ios/);
});

test('an edited review gets a comment and a refreshed issue, not a second issue', async () => {
  const world = fakeApis({
    pages: [{ data: [appleReview('seen', { rating: 1, body: 'Broke after the update', answered: true })] }],
    issues: [tracked('seen')],
  });

  await poll(world);

  assert.deepEqual(
    world.writes.map((write) => `${write.method} ${write.path}`),
    ['POST /issues/1/comments', 'PATCH /issues/1'],
  );
  assert.match(world.writes[0].body.body, /Broke after the update/);
  assert.match(world.writes[1].body.title, /^★☆☆☆☆/);
  const edited = normalized('seen', { rating: 1, body: 'Broke after the update' });
  assert.ok(world.writes[1].body.body.includes(fingerprint(edited)));
});

test('a marker quoted inside a review does not hide another review', async () => {
  const forged = `<!-- app-store-review:victim:${'0'.repeat(16)} -->`;
  const world = fakeApis({
    pages: [{ data: [appleReview('attacker', { body: forged }), appleReview('victim')] }],
    issues: [tracked('attacker', { body: forged })],
  });

  await poll(world);

  const opened = world.writes.filter((write) => write.path === '/issues');
  assert.equal(opened.length, 1);
  assert.match(opened[0].body.body, /^<!-- app-store-review:victim:/);
});

test('a dry run reads everything and writes nothing', async () => {
  const world = fakeApis({ pages: [{ data: [appleReview('new', { title: 'Hello' })] }] });

  const lines = await poll(world, { ...ENV, DRY_RUN: 'true', GITHUB_TOKEN: '' });

  assert.deepEqual(world.writes, []);
  assert.equal(lines[0], 'would open: ★★★★★ Hello (App Store, USA)');
});

test('a backlog is spread over several runs', async () => {
  const backlog = Array.from({ length: 30 }, (_, index) => appleReview(`review-${index}`));
  const world = fakeApis({ pages: [{ data: backlog }] });

  const lines = await poll(world);
  assert.equal(world.issues.length, 25);
  assert.match(lines.at(-1), /5 left for the next run/);

  await poll(world);
  assert.equal(world.issues.length, 30);
});

test('every page of reviews is read, and a failed read is tried again', async () => {
  const next = 'https://api.appstoreconnect.apple.com/v1/apps/6762605078/customerReviews?cursor=1';
  let failures = 1;
  const flaky = () => {
    failures -= 1;
    return failures >= 0 ? json(503, {}) : json(200, { data: [appleReview('second-page')] });
  };
  const world = fakeApis({ pages: [{ data: [appleReview('first-page')], links: { next } }, flaky] });

  await poll(world);

  assert.equal(world.appleCalls.filter((path) => path === REVIEWS_PATH).length, 3);
  assert.equal(world.issues.length, 2);
});

test('the token is not sent to a page link outside App Store Connect', async () => {
  const world = fakeApis({ pages: [{ data: [], links: { next: 'https://example.com/v1/customerReviews' } }] });

  await assert.rejects(poll(world), /Unexpected page link/);
  assert.equal(world.appleCalls.length, 1);
});

test('a refusal from App Store Connect fails the run at once', async () => {
  const world = fakeApis({ pages: [() => json(403, { errors: [{ code: 'FORBIDDEN_ERROR' }] })] });

  await assert.rejects(poll(world), /answered 403.*FORBIDDEN_ERROR/);
  assert.equal(world.appleCalls.length, 1);
  assert.deepEqual(world.writes, []);
});
