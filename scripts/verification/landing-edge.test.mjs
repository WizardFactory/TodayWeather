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
    '/landing-release.json',
    '/404.html',
    '/site-assets/0123456789ab/site.css',
    '/naver0123456789abcdef.html',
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

// The generated pages (#3457): /{language}/{section}/ with one optional name.
const languages = ['ko', 'en', 'ja', 'de', 'fr', 'pt', 'es'];
const sections = ['weather', 'guide', 'help', 'about', 'updates'];
const longest = 'a'.repeat(64);

function redirect(uri, options) {
  const result = invoke(uri, options);
  assert.equal(result.statusCode, 301, uri);
  assert.equal(result.headers['cache-control'].value, 'public, max-age=3600', uri);
  return result.headers.location.value;
}

test('every language and section rewrites with a slash and redirects without one', () => {
  for (const language of languages) {
    for (const section of sections) {
      for (const slug of ['', '/seoul', '/uv-index', '/a', '/0', `/${longest}`]) {
        const path = `/${language}/${section}${slug}`;
        for (const method of ['GET', 'HEAD']) {
          const result = invoke(`${path}/`, {method});
          assert.equal(result.statusCode, undefined, `${method} ${path}/`);
          assert.equal(result.uri, `${path}/index.html`);
          assert.equal(redirect(path, {method}), `${path}/`);
        }
      }
    }
  }
});

test('a redirect to a generated page keeps the query and a rewrite does not touch it', () => {
  for (const query of ['utm_source=google&utm_medium=cpc', 'flag', 'tag=a&tag=b&flag', 'q=a%26b%3Dc&r=%ED%95%9C', 'next=%2Fko%2F']) {
    assert.equal(redirect('/en/weather/new-york', {query}), `/en/weather/new-york/?${query}`);
    assert.deepEqual({...invoke('/en/weather/new-york/', {query}).querystring}, {...buildQuery(query)});
  }
});

test('a path is matched as decoded once, like the marketing sub-pages', () => {
  for (const method of ['GET', 'HEAD']) {
    assert.equal(invoke('/en/weather%2Fseoul/', {method}).uri, '/en/weather/seoul/index.html');
    assert.equal(invoke('/en/weather%2Fno-such-city/', {method}).uri, '/en/weather/no-such-city/index.html');
    assert.equal(redirect('/en/weather/%73eoul', {method, query: 'a=1&b'}), '/en/weather/seoul/?a=1&b');
    assert.equal(redirect('/ko%2Fcompare', {method}), '/ko/compare/');
  }
  for (const uri of ['/en/weather%252Fseoul/', '/en/weather/%2573eoul', '/en/weather/s%C3%A3o-paulo/', '/en/weather/%20/']) {
    const result = invoke(uri);
    assert.equal(result.statusCode, undefined, uri);
    assert.equal(result.uri, uri, 'An unmatched request keeps its original address');
  }
});

test('addresses that only resemble a generated page pass through unchanged', () => {
  for (const uri of [
    '/en', '/en/', '/ko', '/ko/', '/weather', '/weather/', '/zh/weather/', '/EN/weather/', '/en/Weather/', '/en/news/',
    `/en/weather/${longest}a/`, `/en/weather/${longest}a`, '/en/weather/Seoul/', '/en/weather/new_york/', '/en/weather/a.b/',
    '/en/weather/seoul/hourly/', '/en/weather/seoul/hourly', '/en/weather//', '//en/weather/', '/en//weather/', '/en/weather/seoul//',
    '/en/weather/index.html', '/en/weather/seoul/index.html', '/x/en/weather/', '/en/weather/seoul/%0A', '/en/weather%0A',
    '/en/weathers/', '/en/helpdesk', '/site-assets/', '/mobile/', '/ko/compare/x',
  ]) {
    for (const method of ['GET', 'HEAD']) {
      const result = invoke(uri, {method});
      assert.equal(result.statusCode, undefined, uri);
      assert.equal(result.uri, uri);
    }
  }
});

test('the method and path refusals come before the generated pages', () => {
  for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH']) {
    assert.equal(invoke('/en/weather/seoul/', {method}).statusCode, 405, method);
    assert.equal(invoke('/en/weather/seoul', {method}).statusCode, 405, method);
  }
  for (const uri of ['/en/weather/%E0%A4%A/', '/en/weather/../help/', '/en/weather/%2E%2E/', '/en/weather/seoul%5C', '/en/weather/seoul%00/']) {
    assert.equal(invoke(uri).statusCode, 400, uri);
  }
});

// CloudFront Functions refuses code over 10 KB. The margin leaves room for a last fix.
const sizeProblem = (source) => (Buffer.byteLength(source) < 10_000 ? undefined : `${Buffer.byteLength(source)} bytes`);

test('the function stays under the size limit of CloudFront Functions', () => {
  assert.equal(sizeProblem(routeSource), undefined);
  const oversized = `${routeSource}//${'가'.repeat(3_000)}`;
  assert.ok(oversized.length < 10_000, 'The limit counts bytes, not characters');
  assert.match(sizeProblem(oversized), /^1\d{4} bytes$/);
});
