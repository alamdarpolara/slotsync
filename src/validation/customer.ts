import * as z from "zod";

// The three customer details a confirmed booking cannot lack.
//
// `bookings.customer_name`, `customer_email` and `customer_phone` have existed since migration
// `0000` as nullable text, and `bookings_confirmed_has_customer` has required all three once
// `status = 'confirmed'` since Feature 7 — a guarantee nothing could satisfy until now, because
// nothing wrote them. This module is what makes that check reachable: three fields, all required,
// and nothing optional beside them. A hold still carries NULL rather than a placeholder, because a
// row reading `customer@example.com` is a lie in production data.
//
// Two rules here are about storage rather than about politeness. The email is lowercased, because
// `bookings_customer_email_idx` is meant to be a customer history and three spellings of one address
// are three customers to an index. The phone is normalised to E.164, because a number stored in the
// shape somebody typed it in cannot be dialled by anything that reads it later. Neither is a
// presentation choice, and neither is undone on the way out.
//
// Nothing here is ever sent to a payment provider, and nothing here is ever logged: `describeIssues`
// prints a path and a code and never a value, and every message below describes the requirement
// rather than quoting what was typed, so a refusal cannot carry a phone number into a log.

