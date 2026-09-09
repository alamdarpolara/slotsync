"use strict";

// The pay step: the markup a hold page renders, what a refused submission comes back as, and what the
// page is careful not to say out loud.
//
// Three kinds of claim live here. The markup ones are read from what React's streaming renderer
// actually produces rather than from a description of it, because a label that stops naming its control
// or a message that stops being pointed at is a regression no type and no query would catch. The
// refusal ones are driven through the real action: a submission is posted, the cookie it leaves behind
// is replayed into a second request the way a browser replays it, and the page is rendered from that —
// so what is asserted is the loop and not two halves of it that happen to agree in a fixture. And the
// silence one is a capture of every line the page writes while rendering a hold that carries a name, an
// address and a number.
//
// No case here calls a provider over a network. A refused submission is answered before an order is
// claimed, and the checkout cases below assert what the page hands a browser rather than what a
// provider does with it — but they do need a payment row, and the row's key id has to be the one this
// file says it is, which is why the scripted provider is required below.

