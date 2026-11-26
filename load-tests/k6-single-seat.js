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

