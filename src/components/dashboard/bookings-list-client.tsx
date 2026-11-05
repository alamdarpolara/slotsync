"use client";

import { Check, Copy, LayoutGrid, List, Rows3, Search, X } from "lucide-react";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDate, formatDuration } from "@/lib/format";
import { dashboardBookingDetailHref } from "@/lib/links";
import type { OwnerBookingListItem } from "@/services/bookings";

const emptySubscribe = () => () => {};

