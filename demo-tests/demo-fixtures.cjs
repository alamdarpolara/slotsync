"use strict";

/**
 * Comprehensive screenshot-ready demo dataset importer for SlotSync.
 *
 * Populates every table, status, edge case, chart series, and GitHub calendar
 * color state relative to the current date in the studio timezone, leaving the
 * database ready for manual inspection and README screenshots.
 */

const { sql } = require("drizzle-orm");

require("../tests/support/load-typescript.cjs").install();

const { getDb } = require("@/db");
const { ensureSchemaMigrated } = require("@/db/auto-migrate");
const {
  bookings,
  businessSettings,
  dateExceptions,
  payments,
  rateLimitBuckets,
  reminders,
  services,
  webhookEvents,
  weeklyHours,
} = require("@/db/schema");
const { addDays, weekdayOf } = require("@/lib/dates");
const { shiftByMinutes } = require("@/lib/ranges");
const { localToUtc, todayIn } = require("@/services/time");

const STUDIO_TIMEZONE = "Asia/Kolkata";
const CURRENCY = "INR";
const PROVIDER = "razorpay";

function localInstant(dateIso, wallClock24) {
  const resolved = localToUtc(STUDIO_TIMEZONE, dateIso, wallClock24);
  if (resolved.status === "missing") {
    throw new Error(
      `Unexpected missing local wall-clock instant: ${dateIso} ${wallClock24}`,
    );
  }
  return resolved.instant;
}

async function clearExistingData(db) {
  await db.execute(sql`
    TRUNCATE TABLE
      ${webhookEvents},
      ${reminders},
      ${payments},
      ${bookings},
      ${dateExceptions},
      ${weeklyHours},
      ${services},
      ${rateLimitBuckets},
      ${businessSettings}
    RESTART IDENTITY CASCADE
  `);
}

async function seedComprehensiveDemoData(options = {}) {
  await ensureSchemaMigrated();
  const db = getDb();
  const now = options.now ?? new Date();
  const today = todayIn(STUDIO_TIMEZONE, now);

  await clearExistingData(db);

  // 1. Business Settings (Required + Optional settings populated)
  await db.insert(businessSettings).values({
    singleton: true,
    businessName: "Lumina Studio & Wellness",
    businessTagline: "Private physiotherapy, recovery & executive wellness",
    contactEmail: "concierge@luminastudio.example",
    contactPhone: "+919825012345",
    studioLocationText: "Suite 402, Navrangpura, Ahmedabad",
    bookingBannerText:
      "Extended Wednesday evening recovery sessions (until 8:00 PM) are now open.",
    studioClosed: false,
    studioClosureMessage: "",
    timezone: STUDIO_TIMEZONE,
    paymentRegion: "india",
    defaultClockFormat: "12h",
    slotIntervalMinutes: 30,
    holdMinutes: 15,
    minBookingNoticeMinutes: 30,
    maxBookingHorizonDays: 60,
    showBookingInsights: true,
    showVisitorTimezoneToggle: true,
    emailRemindersEnabled: true,
    whatsappRemindersEnabled: true,
    cancellationPolicyText:
      "Free rescheduling or full refund up to 24 hours before your scheduled session.",
  });

  // 2. Weekly Hours: Mon–Fri full days, Sat half-day, Sunday closed ("No booking period")
  await db.insert(weeklyHours).values([
    { weekday: 1, opens: "09:00", closes: "18:30" },
    { weekday: 2, opens: "09:00", closes: "18:30" },
    { weekday: 3, opens: "10:00", closes: "20:00" },
    { weekday: 4, opens: "09:00", closes: "18:30" },
    { weekday: 5, opens: "09:00", closes: "18:30" },
    { weekday: 6, opens: "10:00", closes: "16:00" },
  ]);

  // 3. Services Catalogue: 4 active bookable, 1 retired historical, 1 unused (deletable)
  const insertedServices = await db
    .insert(services)
    .values([
      {
        name: "Executive Recovery Session",
        description:
          "Targeted 60-minute musculoskeletal assessment and deep mobility release.",
        durationMinutes: 60,
        bufferMinutes: 15,
        price: 250000,
        currency: CURRENCY,
        active: true,
      },
      {
        name: "Deep Tissue Therapy",
        description:
          "Full-hour myofascial decompression for chronic tension and athletic recovery.",
        durationMinutes: 60,
        bufferMinutes: 0,
        price: 320000,
        currency: CURRENCY,
        active: true,
      },
      {
        name: "Express Posture Alignment",
        description: "Focused 30-minute cervical and lumbar alignment tune-up.",
        durationMinutes: 30,
        bufferMinutes: 0,
        price: 150000,
        currency: CURRENCY,
        active: true,
      },
      {
        name: "Signature 90m Restoration",
        description:
          "Comprehensive 90-minute neuromuscular recovery and guided breathwork.",
        durationMinutes: 90,
        bufferMinutes: 15,
        price: 480000,
        currency: CURRENCY,
        active: true,
      },
      {
        name: "Seasonal Hydro-Recovery",
        description:
          "Archived seasonal wellness package retained for historical ledger records.",
        durationMinutes: 60,
        bufferMinutes: 0,
        price: 280000,
        currency: CURRENCY,
        active: false,
      },
      {
        name: "Initial Discovery Consult",
        description:
          "First-time movement screening (0 bookings yet — demonstrates safe delete).",
        durationMinutes: 30,
        bufferMinutes: 0,
        price: 90000,
        currency: CURRENCY,
        active: true,
      },
    ])
    .returning();

  const [
    svcExecutive,
    svcDeepTissue,
    svcExpress,
    svcSignature,
    svcRetired,
    svcUnused,
  ] = insertedServices;

  // Identify upcoming non-Sunday dates in the next 14 days so every calendar
  // status case lands deterministically on an operating day regardless of what
  // day of the week the user runs the command.
  const upcomingNonSundays = [];
  for (let offset = 1; offset <= 13; offset += 1) {
    const candidate = addDays(today, offset);
    if (weekdayOf(candidate) !== 0) {
      upcomingNonSundays.push(candidate);
    }
  }

  const bookedDayA = upcomingNonSundays[0]; // Green ("booked")
  const fullyTakenDay = upcomingNonSundays[1]; // Amber ("taken_or_locked" - 100% full)
  const lockedHoldDay = upcomingNonSundays[2]; // Amber ("taken_or_locked" - active pending hold)
  const holidayClosedDay = upcomingNonSundays[3]; // Neutral ("no_period" - closed holiday exception)
  const cancelledOnlyDay = upcomingNonSundays[4]; // Neutral ("cancelled" - only cancelled bookings)
  const splitHoursBookedDay = upcomingNonSundays[5]; // Green ("booked" + split exception blocks)
  const bookedDayB = upcomingNonSundays[6]; // Green ("booked")
  const openUnbookedDay = upcomingNonSundays[7]; // Neutral ("open" - 0 bookings)

  // 4. Date Exceptions:
  // - fullyTakenDay: compact 10:00–13:00 window completely filled by 3 back-to-back 60m sessions
  // - holidayClosedDay: full-day studio closure (startsAt: null, endsAt: null)
  // - splitHoursBookedDay: custom split morning (09:00–12:00) + afternoon (14:00–18:00) blocks
  await db.insert(dateExceptions).values([
    {
      date: fullyTakenDay,
      startsAt: localInstant(fullyTakenDay, "10:00"),
      endsAt: localInstant(fullyTakenDay, "13:00"),
    },
    {
      date: holidayClosedDay,
      startsAt: null,
      endsAt: null,
    },
    {
      date: splitHoursBookedDay,
      startsAt: localInstant(splitHoursBookedDay, "09:00"),
      endsAt: localInstant(splitHoursBookedDay, "12:00"),
    },
    {
      date: splitHoursBookedDay,
      startsAt: localInstant(splitHoursBookedDay, "14:00"),
      endsAt: localInstant(splitHoursBookedDay, "18:00"),
    },
  ]);

  let orderSeq = 1000;
  const nextOrderId = () => `order_demo_${++orderSeq}`;
  const nextPaymentId = () => `pay_demo_${orderSeq}`;

  async function createConfirmedPaidBooking({
    service,
    date,
    startTime,
    customerName,
    customerEmail,
    customerPhone,
    notes = null,
    reminderState = "sent_both",
  }) {
    const startsAt = localInstant(date, startTime);
    const endsAt = shiftByMinutes(startsAt, service.durationMinutes);
    const [booking] = await db
      .insert(bookings)
      .values({
        serviceId: service.id,
        startsAt,
        endsAt,
        customerName,
        customerEmail,
        customerPhone,
        status: "confirmed",
        holdExpiresAt: null,
        internalNotes: notes,
      })
      .returning();

    const orderId = nextOrderId();
    const paymentRefId = nextPaymentId();

    await db.insert(payments).values({
      bookingId: booking.id,
      provider: PROVIDER,
      providerOrderId: orderId,
      providerPaymentId: paymentRefId,
      providerRefundId: null,
      amount: service.price,
      currency: service.currency,
      status: "captured",
      refundRequired: false,
      refundAttempt: 1,
    });

    await db.insert(webhookEvents).values({
      provider: PROVIDER,
      providerEventId: `evt_confirmed_${orderSeq}`,
      eventType: "payment.captured",
      outcome: "confirmed",
      refusal: null,
      bookingId: booking.id,
      processedAt: shiftByMinutes(startsAt, -1440),
    });

    const scheduledAt = shiftByMinutes(startsAt, -1440);
    if (reminderState === "sent_both") {
      const sentAt = shiftByMinutes(startsAt, -1435);
      await db.insert(reminders).values([
        {
          bookingId: booking.id,
          type: "email",
          scheduledAt,
          sentAt,
          attempts: 1,
          providerMessageId: `msg_email_demo_${orderSeq}`,
        },
        {
          bookingId: booking.id,
          type: "whatsapp",
          scheduledAt,
          sentAt,
          attempts: 1,
          providerMessageId: `msg_wa_demo_${orderSeq}`,
        },
      ]);
    } else if (reminderState === "scheduled_both") {
      await db.insert(reminders).values([
        {
          bookingId: booking.id,
          type: "email",
          scheduledAt,
          attempts: 0,
        },
        {
          bookingId: booking.id,
          type: "whatsapp",
          scheduledAt,
          attempts: 0,
        },
      ]);
    } else if (reminderState === "whatsapp_failed") {
      await db.insert(reminders).values([
        {
          bookingId: booking.id,
          type: "email",
          scheduledAt,
          sentAt: shiftByMinutes(now, -25),
          attempts: 1,
          providerMessageId: `msg_email_demo_${orderSeq}`,
        },
        {
          bookingId: booking.id,
          type: "whatsapp",
          scheduledAt,
          attempts: 3,
          failedAt: shiftByMinutes(now, -20),
          failureCode: "whatsapp_recipient_unreachable",
        },
      ]);
    }

    return booking;
  }

  // 5. Historical Bookings across the past 12 days (populates revenue area chart,
  //    service mix bar chart, conversion funnel, and peak-hour heatmap)
  const historicalSpecs = [
    {
      daysAgo: 12,
      time: "10:00",
      service: svcExecutive,
      name: "Aarav Patel",
      email: "aarav.patel@example.com",
      phone: "+919810010001",
    },
    {
      daysAgo: 11,
      time: "14:30",
      service: svcDeepTissue,
      name: "Diya Sharma",
      email: "diya.sharma@example.com",
      phone: "+919810010002",
    },
    {
      daysAgo: 10,
      time: "09:30",
      service: svcSignature,
      name: "Kabir Mehta",
      email: "kabir.mehta@example.com",
      phone: "+919810010003",
    },
    {
      daysAgo: 9,
      time: "16:30",
      service: svcRetired,
      name: "Neha Joshi",
      email: "neha.joshi@example.com",
      phone: "+919810010004",
      notes: "Completed seasonal hydro-recovery package before retirement.",
    },
    {
      daysAgo: 8,
      time: "11:00",
      service: svcExecutive,
      name: "Vikram Desai",
      email: "vikram.desai@example.com",
      phone: "+919810010005",
    },
    {
      daysAgo: 7,
      time: "17:00",
      service: svcDeepTissue,
      name: "Ananya Iyer",
      email: "ananya.iyer@example.com",
      phone: "+919810010006",
    },
    {
      daysAgo: 6,
      time: "10:30",
      service: svcExpress,
      name: "Rohan Kulkarni",
      email: "rohan.kulkarni@example.com",
      phone: "+919810010007",
    },
    {
      daysAgo: 5,
      time: "15:00",
      service: svcSignature,
      name: "Meera Nair",
      email: "meera.nair@example.com",
      phone: "+919810010008",
    },
    {
      daysAgo: 4,
      time: "11:00",
      service: svcExecutive,
      name: "Siddharth Rao",
      email: "siddharth.rao@example.com",
      phone: "+919810010009",
    },
    {
      daysAgo: 3,
      time: "16:00",
      service: svcDeepTissue,
      name: "Kavya Menon",
      email: "kavya.menon@example.com",
      phone: "+919810010010",
    },
    {
      daysAgo: 2,
      time: "10:00",
      service: svcSignature,
      name: "Arjun Verma",
      email: "arjun.verma@example.com",
      phone: "+919810010011",
    },
    {
      daysAgo: 2,
      time: "14:00",
      service: svcExpress,
      name: "Pooja Trivedi",
      email: "pooja.trivedi@example.com",
      phone: "+919810010012",
    },
    {
      daysAgo: 1,
      time: "11:00",
      service: svcExecutive,
      name: "Devansh Shah",
      email: "devansh.shah@example.com",
      phone: "+919810010013",
    },
    {
      daysAgo: 1,
      time: "16:30",
      service: svcDeepTissue,
      name: "Ishita Parekh",
      email: "ishita.parekh@example.com",
      phone: "+919810010014",
    },
  ];

  for (const spec of historicalSpecs) {
    await createConfirmedPaidBooking({
      service: spec.service,
      date: addDays(today, -spec.daysAgo),
      startTime: spec.time,
      customerName: spec.name,
      customerEmail: spec.email,
      customerPhone: spec.phone,
      notes: spec.notes ?? null,
      reminderState: "sent_both",
    });
  }

  // 6. Today's Confirmed Appointments (populates "Today's agenda" strip on /dashboard)
  const todayConfirmedPrimary = await createConfirmedPaidBooking({
    service: svcExecutive,
    date: today,
    startTime: "10:00",
    customerName: "Priya Krishnan",
    customerEmail: "priya.krishnan@example.com",
    customerPhone: "+919820020001",
    notes:
      "Right shoulder mobility follow-up. Prefers warm compress before manual release.",
    reminderState: "sent_both",
  });

  await createConfirmedPaidBooking({
    service: svcDeepTissue,
    date: today,
    startTime: "15:00",
    customerName: "Nikhil Bhatia",
    customerEmail: "nikhil.bhatia@example.com",
    customerPhone: "+919820020002",
    notes: "Half-marathon recovery session.",
    reminderState: "sent_both",
  });

  // 7. Upcoming Booked Days -> Green on GitHub Calendar + Failed WhatsApp Reminder demo
  const failedReminderBooking = await createConfirmedPaidBooking({
    service: svcExecutive,
    date: bookedDayA,
    startTime: "11:00",
    customerName: "Tanvi Chawla",
    customerEmail: "tanvi.chawla@example.com",
    customerPhone: "+919820020003",
    notes:
      "WhatsApp delivery failed on first pass — demonstrates one-click reminder retry.",
    reminderState: "whatsapp_failed",
  });

  await createConfirmedPaidBooking({
    service: svcExpress,
    date: bookedDayA,
    startTime: "15:30",
    customerName: "Harshvardhan Gill",
    customerEmail: "harsh.gill@example.com",
    customerPhone: "+919820020004",
    reminderState: "scheduled_both",
  });

  await createConfirmedPaidBooking({
    service: svcExecutive,
    date: splitHoursBookedDay,
    startTime: "10:00",
    customerName: "Riya Kapadia",
    customerEmail: "riya.kapadia@example.com",
    customerPhone: "+919820020005",
    notes: "Booked inside custom morning exception block.",
    reminderState: "scheduled_both",
  });

  await createConfirmedPaidBooking({
    service: svcSignature,
    date: bookedDayB,
    startTime: "14:00",
    customerName: "Manav Solanki",
    customerEmail: "manav.solanki@example.com",
    customerPhone: "+919820020006",
    reminderState: "scheduled_both",
  });

  // 8. Fully Taken Day (fullyTakenDay: 10:00–13:00 filled completely by 3 x 60m bookings)
  //    -> Shows distinct Amber ("Already taken") color on GitHub Calendar!
  for (const [idx, slotStart] of ["10:00", "11:00", "12:00"].entries()) {
    await createConfirmedPaidBooking({
      service: svcDeepTissue,
      date: fullyTakenDay,
      startTime: slotStart,
      customerName: `Corporate Wellness Guest ${idx + 1}`,
      customerEmail: `guest${idx + 1}.wellness@example.com`,
      customerPhone: `+91983003000${idx + 1}`,
      notes: "Full-day corporate team block — 0 slots remaining on this date.",
      reminderState: "scheduled_both",
    });
  }

  // 9. Currently Locked Day (lockedHoldDay) -> Live pending hold with 2-hour expiry
  //    so user can inspect & screenshot /book/hold/<id> AND see Amber ("Currently locked") tile!
  const holdStartsAt = localInstant(lockedHoldDay, "11:00");
  const holdEndsAt = shiftByMinutes(holdStartsAt, svcExecutive.durationMinutes);
  const liveHoldExpiresAt = shiftByMinutes(now, 120);
  const [liveHoldBooking] = await db
    .insert(bookings)
    .values({
      serviceId: svcExecutive.id,
      startsAt: holdStartsAt,
      endsAt: holdEndsAt,
      customerName: "Sanya Malhotra",
      customerEmail: "sanya.malhotra@example.com",
      customerPhone: "+919840040001",
      status: "pending",
      holdExpiresAt: liveHoldExpiresAt,
      holdToken: "demo_live_hold_token_01",
      internalNotes: "Active customer checkout hold in progress.",
    })
    .returning();

  await db.insert(payments).values({
    bookingId: liveHoldBooking.id,
    provider: PROVIDER,
    providerOrderId: nextOrderId(),
    providerPaymentId: null,
    providerRefundId: null,
    amount: svcExecutive.price,
    currency: svcExecutive.currency,
    status: "created",
    refundRequired: false,
    refundAttempt: 1,
  });

  // 10. Cancelled-Only Day (cancelledOnlyDay) -> 2 cancelled bookings, 0 active bookings
  //     -> Shows Neutral ("Cancelled") color on GitHub Calendar (NOT green!)
  //     Case 10A: Cancelled booking with SETTLED provider refund ("Refunded")
  const settledCancelStart = localInstant(cancelledOnlyDay, "10:30");
  const [settledCancelledBooking] = await db
    .insert(bookings)
    .values({
      serviceId: svcExecutive.id,
      startsAt: settledCancelStart,
      endsAt: shiftByMinutes(settledCancelStart, svcExecutive.durationMinutes),
      customerName: "Karan Johari",
      customerEmail: "karan.johari@example.com",
      customerPhone: "+919850050001",
      status: "cancelled",
      holdExpiresAt: null,
      internalNotes:
        "Customer requested cancellation 48h prior; refund settled.",
    })
    .returning();

  await db.insert(payments).values({
    bookingId: settledCancelledBooking.id,
    provider: PROVIDER,
    providerOrderId: nextOrderId(),
    providerPaymentId: nextPaymentId(),
    providerRefundId: "rfnd_demo_settled_9001",
    amount: svcExecutive.price,
    currency: svcExecutive.currency,
    status: "refunded",
    refundRequired: false,
    refundAttempt: 1,
  });

  //     Case 10B: Cancelled booking with FAILED refund needing operator retry!
  //     -> Lights up "Refunds needing retry: 1", "Refund required" badge, and "Retry refund" button!
  const retryRefundStart = localInstant(cancelledOnlyDay, "14:30");
  const [actionableRefundBooking] = await db
    .insert(bookings)
    .values({
      serviceId: svcSignature.id,
      startsAt: retryRefundStart,
      endsAt: shiftByMinutes(retryRefundStart, svcSignature.durationMinutes),
      customerName: "Aditi Deshmukh",
      customerEmail: "aditi.deshmukh@example.com",
      customerPhone: "+919850050002",
      status: "cancelled",
      holdExpiresAt: null,
      internalNotes:
        "Cancelled on client request; initial provider refund timed out — ready for one-click retry.",
    })
    .returning();

  await db.insert(payments).values({
    bookingId: actionableRefundBooking.id,
    provider: PROVIDER,
    providerOrderId: nextOrderId(),
    providerPaymentId: nextPaymentId(),
    providerRefundId: null,
    amount: svcSignature.price,
    currency: svcSignature.currency,
    status: "captured",
    refundRequired: true,
    refundAttempt: 2,
  });

  // 11. Cancelled booking in past window with PENDING refund settlement ("Pending refunds: 1")
  const pendingRefundStart = localInstant(addDays(today, -3), "12:30");
  const [pendingRefundBooking] = await db
    .insert(bookings)
    .values({
      serviceId: svcDeepTissue.id,
      startsAt: pendingRefundStart,
      endsAt: shiftByMinutes(pendingRefundStart, svcDeepTissue.durationMinutes),
      customerName: "Zoya Merchant",
      customerEmail: "zoya.merchant@example.com",
      customerPhone: "+919850050003",
      status: "cancelled",
      holdExpiresAt: null,
      internalNotes: "Refund accepted by gateway; awaiting settlement webhook.",
    })
    .returning();

  await db.insert(payments).values({
    bookingId: pendingRefundBooking.id,
    provider: PROVIDER,
    providerOrderId: nextOrderId(),
    providerPaymentId: nextPaymentId(),
    providerRefundId: "rfnd_demo_pending_9002",
    amount: svcDeepTissue.price,
    currency: svcDeepTissue.currency,
    status: "captured",
    refundRequired: true,
    refundAttempt: 1,
  });

  // 12. Expired holds:
  //     12A: Expired hold with abandoned/stuck checkout order >30m ("Stuck orders (>30m): 1")
  const stuckHoldStart = localInstant(addDays(today, -1), "14:00");
  const ninetyMinsAgo = shiftByMinutes(now, -90);
  const fortyMinsAgo = shiftByMinutes(now, -40);
  const [stuckExpiredBooking] = await db
    .insert(bookings)
    .values({
      serviceId: svcExecutive.id,
      startsAt: stuckHoldStart,
      endsAt: shiftByMinutes(stuckHoldStart, svcExecutive.durationMinutes),
      customerName: "Rahul Chatterjee",
      customerEmail: "rahul.chatterjee@example.com",
      customerPhone: "+919860060001",
      status: "expired",
      holdExpiresAt: null,
      createdAt: ninetyMinsAgo,
      updatedAt: fortyMinsAgo,
    })
    .returning();

  await db.insert(payments).values({
    bookingId: stuckExpiredBooking.id,
    provider: PROVIDER,
    providerOrderId: nextOrderId(),
    providerPaymentId: null,
    providerRefundId: null,
    amount: svcExecutive.price,
    currency: svcExecutive.currency,
    status: "created",
    refundRequired: false,
    refundAttempt: 1,
    attentionFlaggedAt: fortyMinsAgo,
    attentionReason: "checkout_abandoned_after_30m",
    createdAt: ninetyMinsAgo,
    updatedAt: fortyMinsAgo,
  });

  //     12B: Unpaid expired hold (0 payment rows — demonstrates "Purge unpaid expired holds" & delete)
  const unpaidExpiredStart = localInstant(addDays(today, -2), "17:30");
  const [unpaidExpiredBooking] = await db
    .insert(bookings)
    .values({
      serviceId: svcExpress.id,
      startsAt: unpaidExpiredStart,
      endsAt: shiftByMinutes(unpaidExpiredStart, svcExpress.durationMinutes),
      status: "expired",
      holdExpiresAt: null,
    })
    .returning();

  // 13. Refused + Ignored Webhook Telemetry rows
  await db.insert(webhookEvents).values([
    {
      provider: PROVIDER,
      providerEventId: "evt_demo_refused_mismatch",
      eventType: "payment.captured",
      outcome: "refused",
      refusal: "amount_mismatch",
      bookingId: stuckExpiredBooking.id,
      processedAt: fortyMinsAgo,
    },
    {
      provider: PROVIDER,
      providerEventId: "evt_demo_ignored_external",
      eventType: "order.paid",
      outcome: "ignored",
      refusal: null,
      bookingId: null,
      processedAt: fortyMinsAgo,
    },
  ]);

  return {
    today,
    studioTimezone: STUDIO_TIMEZONE,
    services: {
      executive: svcExecutive,
      deepTissue: svcDeepTissue,
      express: svcExpress,
      signature: svcSignature,
      retired: svcRetired,
      unused: svcUnused,
    },
    calendarDays: {
      bookedDayA,
      fullyTakenDay,
      lockedHoldDay,
      holidayClosedDay,
      cancelledOnlyDay,
      splitHoursBookedDay,
      bookedDayB,
      openUnbookedDay,
    },
    records: {
      todayConfirmedPrimary,
      failedReminderBooking,
      liveHoldBooking,
      settledCancelledBooking,
      actionableRefundBooking,
      pendingRefundBooking,
      stuckExpiredBooking,
      unpaidExpiredBooking,
    },
  };
}

module.exports = {
  STUDIO_TIMEZONE,
  seedComprehensiveDemoData,
};
