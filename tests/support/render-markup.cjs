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

