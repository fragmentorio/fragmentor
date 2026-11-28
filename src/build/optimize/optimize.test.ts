import { before, test } from "node:test";
import assert from "node:assert/strict";
import type { Parser } from "../compile/render.js";
import { optimize } from "./index.js";

/* linkedom only loads as ESM, so it's imported dynamically from this CommonJS package */
let parse: Parser;
before(async () => {
  const { parseHTML } = await import("linkedom");
  parse = (html) => parseHTML(html).document;
});
/* A page's HTML after optimizing it, next to any other files it needs */
const run = async (html: string, others: Record<string, Buffer> = {}) => {
  const { files } = await optimize({ "/index.html": html, ...others }, { parse });
  return files;
};
/* A PNG of the given width, to encode */
const png = async (width: number) => {
  const sharp = (await import("sharp")).default;
  return sharp({ create: { width, height: 10, channels: 3, background: "#fff" } }).png().toBuffer();
};

test("optimize: the first image loads with high priority and the others lazily", async () => {
  const files = await run(`<img src="/a.png"><img src="/b.png"><img src="/c.png">`);
  assert.equal(files["/index.html"], `<img fetchpriority="high" src="/a.png"><img decoding="async" loading="lazy" src="/b.png"><img decoding="async" loading="lazy" src="/c.png">`);
});

test("optimize: an image keeps the loading hints it has", async () => {
  const files = await run(`<img src="/a.png" loading="eager"><img src="/b.png" loading="eager" decoding="sync">`);
  assert.equal(files["/index.html"], `<img src="/a.png" loading="eager"><img src="/b.png" loading="eager" decoding="sync">`);
});

test("optimize: the same tag is tuned by its place on each page", async () => {
  const { files } = await optimize({ "/a.html": `<img src="/x.png">`, "/b.html": `<img src="/y.png"><img src="/x.png">` }, { parse });
  assert.equal(files["/a.html"], `<img fetchpriority="high" src="/x.png">`);
  assert.equal(files["/b.html"], `<img fetchpriority="high" src="/y.png"><img decoding="async" loading="lazy" src="/x.png">`);
});

test("optimize: images in comments, scripts and styles are left alone", async () => {
  const html = `<!-- <img src="/a.png"> --><script>const html = '<img src="/b.png">';</script><style>/* <img src="/c.png"> */</style><textarea><img src="/d.png"></textarea><img src="/e.png">`;
  const files = await run(html);
  assert.equal(files["/index.html"], html.replace(`<img src="/e.png">`, `<img fetchpriority="high" src="/e.png">`));
});

test("optimize: images in a template aren't the page's first", async () => {
  const files = await run(`<template><img src="/a.png"></template><img src="/b.png">`);
  assert.equal(files["/index.html"], `<template><img src="/a.png"></template><img fetchpriority="high" src="/b.png">`);
});

test("optimize: a page without images is returned as it was written", async () => {
  const html = `<p class=a>one<br/>two</p>\n<IMAGE src="/a.png">`;
  assert.equal((await run(html))["/index.html"], html);
});

test("optimize: a quoted > in an attribute doesn't end the tag", async () => {
  const files = await run(`<img alt="a > b" src="/a.png"><img alt='1 > 0' src="/b.png">`);
  assert.equal(files["/index.html"], `<img fetchpriority="high" alt="a > b" src="/a.png"><img decoding="async" loading="lazy" alt="1 > 0" src="/b.png">`);
});

test("optimize: a local image gets webp variants and a srcset", async () => {
  const files = await run(`<img src="/a.png">`, { "/a.png": await png(1000) });
  const html = String(files["/index.html"]);
  assert.match(html, /^<img sizes="100vw" srcset="\/_images\/(\w+)-640\.webp 640w, \/_images\/\1-1000\.webp 1000w" fetchpriority="high" src="\/_images\/\1-1000\.webp">$/);
  assert.deepEqual(Object.keys(files).filter((path) => path.startsWith("/_images/")).length, 2);
});

test("optimize: an image inside a picture keeps its sources", async () => {
  const files = await run(`<picture><source srcset="/a.webp"><img src="/a.png"></picture><img src="/b.png" srcset="/b2.png 2x">`, { "/a.png": await png(1000), "/b.png": await png(1000) });
  assert.equal(files["/index.html"], `<picture><source srcset="/a.webp"><img fetchpriority="high" src="/a.png"></picture><img decoding="async" loading="lazy" src="/b.png" srcset="/b2.png 2x">`);
});
