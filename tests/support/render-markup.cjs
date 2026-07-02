"use strict";

// The markup a route renders, produced in the suite rather than described in a finding.
//
// The pay step's claims are claims about markup: a label that names the control it belongs to, a
// sentence a refused field points at, one heading on a page, and no control at all once a hold has
// ended. A claim like that, read once by a human against a running server, stops being true the moment
// somebody edits a class — so it is checked here against what the renderer actually produces. React's
// own streaming renderer is what Next renders a page with, which makes these the bytes a browser
// receives inside the document shell; what is absent is the shell itself and the flight data streamed
// beside it, and neither is something a claim about a field or a heading has any use for.
//
// The request scope is the one request-scope.cjs builds, because a page reads cookies and `cookies()`
// throws outside a request. That module is required first here and requires Next's runtime baseline
// first itself, and the order is load-bearing rather than tidy: the baseline installs the
// AsyncLocalStorage global that Next's server modules read when they are *loaded*, so a require that
// pulled `next/headers` in earlier would leave every render below failing an invariant instead of
// producing markup.

const { renderToReadableStream } = require("react-dom/server");

const { inActionScope } = require("./request-scope.cjs");

// The stream yields bytes, and a case reads text.
async function readAll(stream) {
  const decoder = new TextDecoder();
  let markup = "";

  for await (const chunk of stream) {
    markup +=
      typeof chunk === "string"
        ? chunk
        : decoder.decode(chunk, { stream: true });
  }

  return markup + decoder.decode();
}

// One render of one element, inside a request for `path` carrying `cookieHeader`.
//
// `render` is a function rather than an element so that the element is constructed inside the scope:
// a page reads its cookies when it is called, and building it outside the scope would build it with no
// request in front of it.
async function renderedMarkup(options) {
  const { path, cookieHeader, render } = options;

  const { result } = await inActionScope({ path, cookieHeader }, async () => {
    let faulted = null;

    const stream = await renderToReadableStream(render(), {
      // React recovers from a component that throws by rendering what it can and reporting the error
      // here, which in a suite would look like markup that is simply missing a part — the one failure
      // a markup case must not mistake for a passing one.
      onError(error) {
        faulted = error;
      },
    });

    // The whole tree rather than the first chunk: a page that suspends streams the rest later, and a
    // case reading only what had arrived would assert on half a page and call it the page.
    await stream.allReady;

    if (faulted !== null) {
      throw faulted;
    }

    return readAll(stream);
  });

  return result;
}

// Every opening tag of one element, as the renderer wrote it. The lookahead is what keeps `<input` from
// also matching a hypothetical `<inputgroup`, and a closing tag never matches because its name is
// preceded by a slash rather than followed by one of these.
function tagsOf(markup, name) {
  return markup.match(new RegExp(`<${name}(?=[\\s/>])[^>]*>`, "g")) ?? [];
}

// One attribute's value out of one opening tag, or null when the tag does not carry it. Quoted because
// every value this renderer writes is quoted, so a case asks for an attribute and not for a syntax; and
// matched without regard to case because HTML attribute names are case-insensitive while the renderer's
// are not always — React's server output spells the autocomplete prop `autoComplete`, which a browser
// reads as `autocomplete` and a case has to be able to ask for by either name.
function attributeOf(tag, name) {
  const match = tag.match(new RegExp(`\\b${name}="([^"]*)"`, "i"));

  return match === null ? null : match[1];
}

// What an element wraps, for a case that has to read a sentence out of the element carrying it rather
// than out of the page as a whole: an `aria-describedby` is a promise about one element, and a label's
// text is the name a screen reader gives the field it belongs to.
function insideOf(markup, name, attribute, value) {
  const pattern = new RegExp(
    `<${name}[^>]*\\b${attribute}="${value}"[^>]*>([\\s\\S]*?)</${name}>`,
  );
  const match = markup.match(pattern);

  return match === null ? null : match[1];
}

module.exports = { attributeOf, insideOf, renderedMarkup, tagsOf };
