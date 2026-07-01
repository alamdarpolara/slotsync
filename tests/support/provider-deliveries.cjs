"use strict";

// The six categories of webhook delivery the contract asks every implementation for, and the fixture
// that builds them. Shared because two implementations need it — `FakeProvider`, and the provider built
// on a scripted transport — and a second copy would be a second way for the two to drift apart.
//
// A fixture is handed the thing that has to verify its own deliveries, which is what makes it work for
// any scheme: the fixture knows the six categories, and the signer knows how to sign one.

const {
  FAKE_EVENT_TYPES,
  FAKE_WEBHOOK_SECRET,
} = require("@/services/payments/fake");

const ORDER_ID = "order_contract_one";
const PAYMENT_ID = "pay_contract_one";
