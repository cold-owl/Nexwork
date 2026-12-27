import assert from 'node:assert/strict';
import test from 'node:test';
import {
  safeHref,
  sanitizeExternalUrl,
  sanitizeMediaEmbedUrl,
} from './safeExternalUrl.ts';

test('sanitizeExternalUrl blocks dangerous schemes, smuggling, credentials, and protocol-relative redirects', () => {
  const rejected = [
    '',
    '   ',
    'javascript:alert(1)',
    'JAVASCRIPT:alert(1)',
    'java%0ascript:alert(1)',
    'java\tscript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'blob:https://draftwork.app/abc',
    'ftp://example.com/file',
    '//evil.example/path',
    '/\\evil.example/path',
    'https://user:pass@example.com/secret',
    'https://admin@example.com/',
    '/projects/demo',
    'https://example.com/line\nbreak',
    'not-a-url',
  ];
  for (const input of rejected) {
    assert.equal(sanitizeExternalUrl(input), null, `Expected "${input}" to be rejected`);
    assert.equal(safeHref(input), undefined);
  }
});

test('sanitizeExternalUrl allows valid http/https URLs and optionally safe relative app paths', () => {
  assert.equal(sanitizeExternalUrl('https://github.com/org/repo'), 'https://github.com/org/repo');
  assert.equal(sanitizeExternalUrl('http://example.com/docs?q=1'), 'http://example.com/docs?q=1');
  assert.equal(safeHref('https://example.com'), 'https://example.com/');

  assert.equal(sanitizeExternalUrl('/academy/tracks', { allowRelative: true }), '/academy/tracks');
  assert.equal(sanitizeExternalUrl('/academy?track=js#top', { allowRelative: true }), '/academy?track=js#top');
  assert.equal(sanitizeExternalUrl('//evil.example/x', { allowRelative: true }), null);
  assert.equal(sanitizeExternalUrl('/\\evil.example/x', { allowRelative: true }), null);
});

test('sanitizeMediaEmbedUrl enforces HTTPS and exact YouTube privacy-enhanced allowlist', () => {
  assert.equal(
    sanitizeMediaEmbedUrl('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1'),
    'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
  );
  assert.equal(
    sanitizeMediaEmbedUrl('https://youtube-nocookie.com/embed/abcDEF_12345'),
    'https://www.youtube-nocookie.com/embed/abcDEF_12345',
  );

  const rejectedEmbeds = [
    'http://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    'https://www.youtube.com/embed/dQw4w9WgXcQ',
    'https://evil.example/embed/dQw4w9WgXcQ',
    'https://www.youtube-nocookie.com:8443/embed/dQw4w9WgXcQ',
    'https://www.youtube-nocookie.com/watch?v=dQw4w9WgXcQ',
    'https://user:pass@www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    'javascript:alert(1)',
  ];
  for (const input of rejectedEmbeds) {
    assert.equal(sanitizeMediaEmbedUrl(input), null, `Expected embed "${input}" to be rejected`);
  }
});
