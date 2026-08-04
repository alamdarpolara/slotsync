import Link from "next/link";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatDate, formatDuration, formatPrice } from "@/lib/format";
import { bookHref } from "@/lib/links";
import type { RenderedHold } from "@/services/hold";
import { utcToLocal } from "@/services/time";

