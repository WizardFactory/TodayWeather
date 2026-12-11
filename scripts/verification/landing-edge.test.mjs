import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';

const routeSource = readFileSync(new URL('../../infra/landing/route-request.js', import.meta.url), 'utf8');
const handler = runInNewContext(`${routeSource}\nhandler`);

function buildQuery(query) {
  const querystring = Object.create(null);
  if (!query) return querystring;
  for (const pair of query.split('&')) {
    const eq = pair.indexOf('=');
    const key = eq === -1 ? pair : pair.slice(0, eq);
    const value = eq === -1 ? '' : pair.slice(eq + 1);
    if (!querystring[key]) {
      querystring[key] = {value};
    } else {
      if (!querystring[key].multiValue) {
        querystring[key].multiValue = [{value: querystring[key].value}];
      }
      querystring[key].multiValue.push({value});
    }
  }
  return querystring;
}

function invoke(uri, {method = 'GET', query = ''} = {}) {
  return handler({request: {uri, method, querystring: buildQuery(query), headers: {}}});
}

test('allowlisted landing sub-pages rewrite to their index.html on GET and HEAD', () => {
  for (const method of ['GET', 'HEAD']) {
    for (const [uri, expected] of [
      ['/ko/compare/', '/ko/compare/index.html'],
      ['/ko/widget/', '/ko/widget/index.html'],
    ]) {
      const result = invoke(uri, {method});
      assert.equal(result.statusCode, undefined, `${method} ${uri} should forward to origin`);
      assert.equal(result.uri, expected, `${method} ${uri}`);
    }
  }
});

test('allowlisted sub-pages without a trailing slash redirect 301 and preserve query strings', () => {
  for (const [uri, query, expectedLocation] of [
    ['/ko/compare', '', '/ko/compare/'],
    [
      '/ko/compare',
      'utm_source=google&utm_medium=cpc&utm_campaign=yesterday_search_2026_12&utm_content=compare',
      '/ko/compare/?utm_source=google&utm_medium=cpc&utm_campaign=yesterday_search_2026_12&utm_content=compare',
    ],
    [
      '/ko/widget',
      'utm_source=google&utm_medium=cpc&utm_campaign=yesterday_dg_2026_12&utm_content=widget',
      '/ko/widget/?utm_source=google&utm_medium=cpc&utm_campaign=yesterday_dg_2026_12&utm_content=widget',
    ],
    ['/ko/compare', 'tag=a&tag=b&flag', '/ko/compare/?tag=a&tag=b&flag'],
  ]) {
    const result = invoke(uri, {query});
    assert.equal(result.statusCode, 301, uri);
    assert.equal(result.headers.location.value, expectedLocation);
    assert.equal(result.headers['cache-control'].value, 'public, max-age=3600');
  }
});

test('root, static assets, and protected paths pass through untouched', () => {
  for (const uri of [
    '/',
    '/index.html',
    '/app-ads.txt',
    '/ads.txt',
    '/mobile/privacy.html',
    '/mobile/terms.html',
    '/mobile/support.html',
    '/robots.txt',
    '/sitemap.xml',
    '/favicon.ico',
    '/apple-touch-icon.png',
    '/og/ko-d785e0ab.png',
    '/landing-assets/8430535c9236/landing.css',
  ]) {
    const result = invoke(uri);
    assert.equal(result.statusCode, undefined, uri);
    assert.equal(result.uri, uri, uri);
  }
});

test('unknown paths are never rewritten to index.html', () => {
  for (const uri of ['/ko/', '/ko/no-such-page/', '/ko/no-such-page', '/ko/compare/extra/', '/unknown/']) {
    const result = invoke(uri);
    assert.equal(result.statusCode, undefined, `${uri} passes through for S3 403/404`);
    assert.equal(result.uri, uri, `${uri} must not be rewritten`);
  }
});

test('unsupported methods return 405 and malformed paths return 400', () => {
  const post = invoke('/ko/compare/', {method: 'POST'});
  assert.equal(post.statusCode, 405);
  assert.equal(post.headers.allow.value, 'GET, HEAD');

  for (const bad of ['/%E0%A4%A', '/ko/../etc/passwd', '/ko/compare%5C', '/ko/compare%00']) {
    const result = invoke(bad);
    assert.equal(result.statusCode, 400, bad);
  }
});
