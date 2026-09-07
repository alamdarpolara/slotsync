"use strict";

// The public pay action, against a real database and a scripted network: what a posted form is turned
// into, and where the customer is sent for every answer the order can give.
//
// Three things make this suite different from the hold action's. The action reaches for cookies, so every
// call runs inside a request scope built the way Next builds one for a Server Action rather than being
// called bare — bare, `cookies()` throws and a case would be proving what happens outside a request. The
// action calls a provider it is given no way to inject, so the seam is the platform's own `fetch`, and
// the answers come from the same scripts the provider suites use. And one refusal — a deployment with no
// credentials at all — cannot exist in a process whose support modules assign fake ones, so it is spawned
// as a process of its own.
//
// No case reaches a provider. The one that could is the child process, which counts its calls and fails
// if the count is not zero.

