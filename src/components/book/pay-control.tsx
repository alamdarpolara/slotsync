"use client";

import { useCallback, useEffect, useState } from "react";

import { RAZORPAY_CHECKOUT_SCRIPT_URL } from "@/config/payments";
import { Button } from "@/components/ui/button";
import {
  checkoutControlFor,
  type CheckoutFailure,
  type CheckoutScriptState,
} from "@/lib/checkout-script";
import { paymentReturnHref } from "@/lib/links";
import type { Checkout } from "@/services/hold";

import { PAY_CONTROL } from "./state-copy";

