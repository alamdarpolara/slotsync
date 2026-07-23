import { Check, Clock } from "lucide-react";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { formatDuration, formatPrice } from "@/lib/format";
import { bookHref } from "@/lib/links";
import { cn } from "@/lib/utils";
import type { OfferedService } from "@/services/booking";

import { PRICE_UNAVAILABLE, unavailableServicesLine } from "./state-copy";

