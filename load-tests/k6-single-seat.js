import { check, sleep } from "k6";
import exec from "k6/execution";
import http from "k6/http";
import { Counter, Trend } from "k6/metrics";

const VUS = Number(__ENV.VUS || 1000);
const BASE_URL = __ENV.BASE_URL;
const BOOK_PATH = __ENV.BOOK_PATH;
const ACTION_ID = __ENV.ACTION_ID;
const SERVICE_ID = __ENV.SERVICE_ID;
const TARGET_DATE = __ENV.TARGET_DATE;
const STARTS_AT = __ENV.STARTS_AT;
const WARMUP_MS = Number(__ENV.WARMUP_MS || (VUS >= 5000 ? 6000 : 2000));

const BOUNDARY = "----SlotSyncK6SingleSeatBoundary7f3a9d";

const seatWonTotal = new Counter("seat_won_total");
const seatRejectedJustTakenTotal = new Counter(
  "seat_rejected_just_taken_total",
);
const unexpectedResponseTotal = new Counter("unexpected_response_total");
const bookingAttemptDurationMs = new Trend("booking_attempt_duration_ms", true);

export const options = {
  scenarios: {
    single_seat_stampede: {
      executor: "per-vu-iterations",
      vus: VUS,
      iterations: 1,
      maxDuration: "6m",
    },
  },
  thresholds: {
    seat_won_total: ["count==1"],
    seat_rejected_just_taken_total: [`count==${VUS - 1}`],
    unexpected_response_total: ["count==0"],
    "http_req_failed{phase:booking_attempt}": ["rate==0"],
  },
};

function buildMultipartBody(fields) {
  let body = "";
  const keys = Object.keys(fields);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    body += `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${fields[key]}\r\n`;
  }
  body += `--${BOUNDARY}--\r\n`;
  return body;
}

function ipForVu(vuId) {
  const b1 = Math.floor(vuId / 65025) % 250;
  const b2 = Math.floor(vuId / 255) % 255;
  const b3 = (vuId % 254) + 1;
  return `10.${b1}.${b2}.${b3}`;
}

export function setup() {
  return {
    startAtMs: Date.now() + WARMUP_MS,
  };
}

export default function (data) {
  const vuId = exec.vu.idInTest;
  const clientIp = ipForVu(vuId);
  const holdToken = crypto.randomUUID();

  // Stagger TCP keep-alive socket creation lightly during warmup so all VUs
  // hold an open HTTP/1.1 socket before firing simultaneously at startAtMs.
  const staggerSec =
    (((vuId - 1) % 200) / 200) * Math.max(0.4, (WARMUP_MS - 600) / 1000);
  if (staggerSec > 0) {
    sleep(staggerSec);
  }

  http.get(`${BASE_URL}/api/health`, {
    tags: { phase: "warmup" },
    timeout: "30s",
  });

  const remainingSec = (data.startAtMs - Date.now()) / 1000;
  if (remainingSec > 0) {
    sleep(remainingSec);
  }

  const payload = buildMultipartBody({
    [ACTION_ID]: "",
    serviceId: SERVICE_ID,
    date: TARGET_DATE,
    startsAt: STARTS_AT,
    holdToken,
  });

  const res = http.post(`${BASE_URL}${BOOK_PATH}`, payload, {
    redirects: 0,
    timeout: "300s",
    tags: { phase: "booking_attempt" },
    headers: {
      "Content-Type": `multipart/form-data; boundary=${BOUNDARY}`,
      Origin: BASE_URL,
      "X-Forwarded-For": clientIp,
    },
  });

  bookingAttemptDurationMs.add(res.timings.duration);

  const location = res.headers.Location || res.headers.location || "";
  const wonSeat = res.status === 303 && location.startsWith("/book/hold/");
  const rejectedCleanly =
    res.status === 303 && location.includes("notice=just_taken");

  if (wonSeat) {
    seatWonTotal.add(1);
  } else if (rejectedCleanly) {
    seatRejectedJustTakenTotal.add(1);
  } else {
    unexpectedResponseTotal.add(1);
  }

  check(res, {
    "HTTP 303 Server Action redirect": (r) => r.status === 303,
    "outcome is either 1 winner (/book/hold/*) or clean refusal (notice=just_taken)":
      () => wonSeat || rejectedCleanly,
  });
}
