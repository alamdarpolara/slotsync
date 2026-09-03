// One refused pay submission, carried from the action that refused it to the page that re-renders it.
//
// Why a cookie and not the link. The hold page has to come back with two things: which field was
// refused and why, and what the customer had typed in it. The first is a word out of a fixed
// vocabulary and travels fine in a query parameter. The second is a name, an email address and a phone
// number, and a URL is the one place in a browser that other software reads: it goes into the history,
// into a shared or bookmarked link, into a referrer header, and into every access log between the
// customer and this server. So the typed values take the only channel that belongs to the customer — a
// cookie in their own jar, httpOnly so no script on the page can read it out, scoped to the one hold's
// path so it is sent with no other request, and expired within five minutes.
//
// Written by an action and read by a page, and never the other way round. That is not a preference:
// `cookies()` is mutable only while the request phase is "action", so a page that cleared the cookie
// after reading it would throw. The consequence is that reading cannot consume it — the next action
// clears it at the top, before it knows what it is going to decide — and the expiry covers a customer
// who never submits again.

