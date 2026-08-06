"use strict";

// The hold page's read: what it decides, what it costs, and what it refuses to say.
//
// The first half needs no database, because decideHoldState is pure — one row shape and one instant
// in, one state out. What is checked is the order of the answers, the boundary the sweep shares, and
// that two rows a visitor cannot tell apart are not told apart.
//
// The second half is readHoldPage against the live database: an address that is not an identifier
// costing nothing at all, an identifier nobody ever held costing one statement, the page a running hold
// renders, a hold that ended rendering the same page whether or not the sweep has been past, a business
// with no clock to describe it in, a price with no exponent to divide by, and the fact that none of it
// writes — a visitor reloading a hold cannot change what they are looking at.

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
