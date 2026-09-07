"use strict";

// The three customer details, the one region rule, and the two maskers. No database and no harness:
// this is a pure module, and the claims are about what a string becomes and what is refused.
//
// Five things are settled here:
//
//   1. each field trims, and the email folds case, so what is stored is the value an index can use as
//      a customer history rather than the value somebody typed;
//   2. a bare national number is read in the region the business's TIMEZONE implies — the same ten
//      digits becoming +91… under one zone and +1… under another is the case that proves the region is
//      read and not hardcoded;
//   3. a zone the table does not know refuses the bare form and asks for the international one, rather
//      than guessing a dialling code, and the international form works under every zone including those;
//   4. every refusal names the field and describes the requirement, and not one of them carries the
//      digits or the address that was typed;
